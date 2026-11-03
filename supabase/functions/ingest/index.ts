// hoopsedge ingest: the only door model output takes into the database.
//
// Callers prove themselves with the x-hoopsedge-token header, either
//   * a GitHub Actions OIDC token minted by .github/workflows/daily.yml on
//     main of Boat1x/hoopsedge (audience "hoopsedge-ingest"), or
//   * an ingest token whose SHA-256 is registered in private.ingest_tokens.
// The function itself holds the service role (Supabase injects it), so no
// database secret lives in GitHub or on anyone's laptop.
//
// Actions: slate | sim_pack | pending | settle
//
// "slate" also writes the run ledger (see migration run_ledger): the run's row
// and its recommendations go in with the picks, and the run's candidate file
// (every leg it priced, gzipped CSV) goes to the private `ledger` bucket under
// its SHA-256, which the run's row records. A run is published whole or not at
// all: without its price time, seed and stored candidate file, nothing is
// written, so the record never has a run it can't account for.

import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.10.0";

const GITHUB_ISSUER = "https://token.actions.githubusercontent.com";
const AUDIENCE = "hoopsedge-ingest";
const REPOSITORY_ID = "1443130039"; // Boat1x/hoopsedge (immutable, survives renames)
const WORKFLOW_REF = "boat1x/hoopsedge/.github/workflows/daily.yml@refs/heads/main";
const PACK_RETENTION_DAYS = 7; // sim packs only matter until tip-off
const MAX_CANDIDATE_BYTES = 8_000_000;

const jwks = createRemoteJWKSet(new URL(`${GITHUB_ISSUER}/.well-known/jwks`));
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Bytes(b: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", b);
  return Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, "0")).join("");
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function caller(token: string | null): Promise<string | null> {
  if (!token) return null;
  if (token.split(".").length === 3) {
    try {
      const { payload } = await jwtVerify(token, jwks, { issuer: GITHUB_ISSUER, audience: AUDIENCE });
      const ok = String(payload.repository_id) === REPOSITORY_ID &&
        payload.ref === "refs/heads/main" &&
        String(payload.workflow_ref ?? "").toLowerCase() === WORKFLOW_REF;
      return ok ? `github run ${payload.run_id}` : null;
    } catch {
      return null;
    }
  }
  if (token.length < 32) return null;
  const { data, error } = await db.rpc("check_ingest_token", { p_hash: await sha256Hex(token) });
  return error || !data ? null : `token ${data}`;
}

const isDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const who = await caller(req.headers.get("x-hoopsedge-token"));
  if (!who) return json({ error: "not authorized" }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "body must be JSON" }, 400);
  }

  switch (body.action) {
    case "refresh_base": {
      if (!isDate(body.slate_date) || typeof body.prediction_run_id !== "string") return json({ error: "Date and prediction identity required" }, 400);
      const { data, error } = await db.rpc("refresh_analysis_base", { p_date: body.slate_date, p_prediction: body.prediction_run_id });
      return error ? json({ error: error.message }, 409) : json(data);
    }
    case "slate": {
      const payload = body.payload as Record<string, unknown> | undefined;
      const slate = payload?.slate as Record<string, unknown> | undefined;
      if (!payload || !slate || !isDate(slate.slate_date)) return json({ error: "payload.slate.slate_date is required" }, 400);
      const meta = slate.meta as Record<string, unknown> | undefined;
      const receipt = meta?.forward_receipt as Record<string, unknown> | undefined;
      if (!receipt || typeof receipt.capture_id !== "string" || !/^[a-f0-9]{64}$/.test(receipt.capture_id)
        || typeof receipt.manifest_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(receipt.manifest_sha256)
        || typeof receipt.stored_at !== "string" || !Number.isFinite(Date.parse(receipt.stored_at))) {
        return json({ error: "Immutable forward decision receipt required; nothing was published" }, 400);
      }
      // the caller supplies only what it knows (price time, seed, count); the rest is set here
      const given = (payload.ledger ?? {}) as Record<string, unknown>;
      const pricesAt = typeof given.prices_at === "string" && !Number.isNaN(Date.parse(given.prices_at)) ? given.prices_at : null;
      if (!pricesAt || !Number.isInteger(given.seed) || !Number.isInteger(given.n_candidates)) {
        return json({ error: "ledger.prices_at (an ISO time), ledger.seed and ledger.n_candidates are required; nothing was published" }, 400);
      }
      if (typeof body.candidates_b64 !== "string" || body.candidates_b64.length === 0) {
        return json({ error: "candidates_b64 (the run's candidate file) is required; nothing was published" }, 400);
      }
      const bytes = fromBase64(body.candidates_b64);
      if (bytes.length > MAX_CANDIDATE_BYTES) return json({ error: "candidate file too large" }, 413);
      const sha = await sha256Bytes(bytes);
      const path = `runs/${slate.slate_date}/${sha}.csv.gz`;
      const up = await db.storage.from("ledger").upload(path, bytes, { contentType: "application/gzip", upsert: false });
      // the same file uploaded twice is the same evidence: only "already exists" counts as stored
      // (a "does not exist", e.g. a missing bucket, must not). Unstored, the run isn't published.
      if (up.error && !/already exists|duplicate/i.test(up.error.message)) {
        console.error(`candidate file not stored: ${up.error.message}`);
        return json({ error: `candidate file not stored (${up.error.message}); nothing was published` }, 502);
      }
      const ledger = {
        prices_at: pricesAt,
        seed: given.seed,
        n_candidates: given.n_candidates,
        published_by: who,
        candidates_path: path,
        candidates_sha256: sha,
      };
      const { data, error } = await db.rpc("publish_recorded_analysis", { p_payload: { ...payload, ledger } });
      if (error) return json({ error: error.message, details: error.details, hint: error.hint }, 400);
      console.log(`slate published by ${who}`, data);
      return json({ ok: true, by: who, ...(data as object) });
    }
    case "sim_pack": {
      return json({ error: "Standalone simulation uploads are closed. Publish the recorded slate and its packs atomically." }, 410);
    }
    case "pending": {
      if (!isDate(body.before)) return json({ error: "before (YYYY-MM-DD) is required" }, 400);
      const { data, error } = await db.rpc("pipeline_pending", { p_before: body.before });
      if (error) return json({ error: error.message }, 400);
      return json(data);
    }
    case "settle": {
      const p_payload = { picks: body.picks ?? [], parlays: body.parlays ?? [], bets: body.bets ?? [] };
      const { data, error } = await db.rpc("pipeline_settle", { p_payload });
      if (error) return json({ error: error.message }, 400);
      console.log(`settled by ${who}`, data);
      return json({ ok: true, ...(data as object) });
    }
    default:
      return json({ error: `unknown action ${String(body.action)}` }, 400);
  }
});

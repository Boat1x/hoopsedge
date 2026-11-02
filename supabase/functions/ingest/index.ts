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

import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.10.0";

const GITHUB_ISSUER = "https://token.actions.githubusercontent.com";
const AUDIENCE = "hoopsedge-ingest";
const REPOSITORY_ID = "1443130039"; // Boat1x/hoopsedge (immutable, survives renames)
const WORKFLOW_REF = "boat1x/hoopsedge/.github/workflows/daily.yml@refs/heads/main";
const PACK_RETENTION_DAYS = 7; // sim packs only matter until tip-off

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
    case "slate": {
      const { data, error } = await db.rpc("ingest_slate", { p_payload: body.payload });
      if (error) return json({ error: error.message, details: error.details, hint: error.hint }, 400);
      console.log(`slate published by ${who}`, data);
      return json({ ok: true, by: who, ...(data as object) });
    }
    case "sim_pack": {
      const { slate_date, game_id, n_sims, pack_b64 } = body;
      if (!isDate(slate_date) || typeof game_id !== "string" || typeof pack_b64 !== "string" ||
        typeof n_sims !== "number") {
        return json({ error: "slate_date, game_id, n_sims and pack_b64 are required" }, 400);
      }
      const { data, error } = await db.rpc("ingest_sim_pack", {
        p_date: slate_date,
        p_game: game_id,
        p_n: n_sims,
        p_pack_b64: pack_b64,
      });
      if (error) return json({ error: error.message }, 400);
      const cutoff = new Date(Date.now() - PACK_RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10);
      const purge = await db.from("sim_packs").delete().lt("slate_date", cutoff);
      if (purge.error) console.warn("sim pack retention failed", purge.error.message);
      return json({ ok: true, bytes: data });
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

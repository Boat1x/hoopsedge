import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";

// The ingest Edge Function (supabase/functions/ingest, Deno) run under Node with
// Supabase and jose stubbed (tests/stubs, wired in vitest.config.ts). The rule:
// a run is published whole or not at all, with the server's own hash and
// publisher, never fields the caller sends for the ledger.

type Handler = (req: Request) => Promise<Response>;
interface Stub {
  calls: Record<string, unknown>[];
  upload?: { data: unknown; error: { message: string } | null };
}
const g = globalThis as unknown as { Deno: unknown; __ingestStub: Stub };
let handler: Handler;

beforeAll(async () => {
  g.Deno = {
    env: { get: (k: string) => ({ SUPABASE_URL: "http://stub", SUPABASE_SERVICE_ROLE_KEY: "stub" })[k] },
    serve: (h: Handler) => {
      handler = h;
    },
  };
  // a computed path, so tsc leaves the Deno file (and its npm: imports) alone
  const path = join(__dirname, "..", "..", "supabase", "functions", "ingest", "index.ts");
  await import(/* @vite-ignore */ path);
});

const TOKEN = "t".repeat(40);
const cand = gzipSync(Buffer.from("prices_at,selected\n")).toString("base64");
const slate = { slate_date: "2026-11-02", meta: {forward_receipt:{capture_id:"a".repeat(64),manifest_sha256:"b".repeat(64),stored_at:"2026-11-02T21:00:00Z"}} };
const good = { prices_at: "2026-11-02T20:58:36.854505+00:00", seed: 7, n_candidates: 0 };

async function call(body: unknown, upload?: Stub["upload"]) {
  g.__ingestStub = { calls: [], upload };
  const r = await handler(
    new Request("http://x", { method: "POST", headers: { "x-hoopsedge-token": TOKEN }, body: JSON.stringify(body) }),
  );
  return { status: r.status, body: (await r.json()) as Record<string, string>, calls: g.__ingestStub.calls };
}
const published = (c: { calls: Record<string, unknown>[] }) => c.calls.some((x) => x.rpc === "publish_recorded_analysis");

describe("ingest publishes a run whole or not at all", () => {
  it("refuses standalone packs that could replace an archived prediction", async () => {
    const c = await call({action:"sim_pack",slate_date:"2026-11-02",game_id:"g",n_sims:100,pack_b64:"AA=="});
    expect(c.status).toBe(410);
    expect(c.calls.some(x=>x.rpc === "ingest_sim_pack")).toBe(false);
  });
  it("rejects an unrecorded decision before storage or publication", async () => {
    const c = await call({action:"slate",payload:{slate:{slate_date:"2026-11-02"},ledger:good},candidates_b64:cand});
    expect(c.status).toBe(400);
    expect(c.body.error).toContain("Immutable forward decision receipt");
    expect(published(c)).toBe(false);
    expect(c.calls.some(x=>"upload" in x)).toBe(false);
  });
  it("refuses a run without its price time or seed, and writes nothing", async () => {
    for (const ledger of [{ ...good, prices_at: undefined }, { ...good, prices_at: "yesterday-ish" }, { ...good, seed: undefined }, undefined]) {
      const c = await call({ action: "slate", payload: { slate, ledger }, candidates_b64: cand });
      expect(c.status).toBe(400);
      expect(published(c)).toBe(false);
      expect(c.calls.some((x) => "upload" in x)).toBe(false);
    }
  });

  it("refuses a run without its candidate file", async () => {
    const c = await call({ action: "slate", payload: { slate, ledger: good } });
    expect(c.status).toBe(400);
    expect(published(c)).toBe(false);
  });

  it("publishes nothing when the file can't be stored", async () => {
    const c = await call({ action: "slate", payload: { slate, ledger: good }, candidates_b64: cand }, { data: null, error: { message: "Bucket not found" } });
    expect(c.status).toBe(502);
    expect(published(c)).toBe(false);
    expect(c.body.error).toMatch(/nothing was published/);
  });

  it("counts a file already stored (the same bytes again) as stored", async () => {
    const c = await call(
      { action: "slate", payload: { slate, ledger: good }, candidates_b64: cand },
      { data: null, error: { message: "The resource already exists" } },
    );
    expect(c.status).toBe(200);
    expect(published(c)).toBe(true);
  });

  it("records the server's hash and publisher, not the caller's", async () => {
    const c = await call({
      action: "slate",
      payload: { slate, ledger: { ...good, published_by: "me", candidates_sha256: "f".repeat(64) } },
      candidates_b64: cand,
    });
    expect(c.status).toBe(200);
    const rpc = c.calls.find((x) => x.rpc === "publish_recorded_analysis") as { args: { p_payload: { ledger: Record<string, unknown> } } };
    const led = rpc.args.p_payload.ledger;
    expect(led.published_by).toBe("token test-token");
    expect(led.candidates_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(led.candidates_sha256).not.toBe("f".repeat(64));
    expect(led).toMatchObject({ prices_at: good.prices_at, seed: 7, candidates_path: `runs/2026-11-02/${led.candidates_sha256}.csv.gz` });
  });
});

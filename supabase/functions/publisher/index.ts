import { createClient } from "npm:@supabase/supabase-js@2.118.0";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
async function hash(algorithm: string, bytes: Uint8Array) {
  return Array.from(new Uint8Array(await crypto.subtle.digest(algorithm, bytes)), b => b.toString(16).padStart(2, "0")).join("");
}
Deno.serve(async req => {
  if (req.method !== "POST") return json({ error: "POST required" }, 405);
  const token = req.headers.get("x-hoopsedge-token") ?? "";
  if (token.length < 32 || token.length > 256) return json({ error: "Unauthorized" }, 401);
  const auth = await db.rpc("check_ingest_token", { p_hash: await hash("SHA-256", new TextEncoder().encode(token)) });
  if (auth.error || !auth.data?.startsWith("mac-publisher:")) return json({ error: "Unauthorized" }, 401);
  try {
    if (Number(req.headers.get("content-length") ?? 0) > 1_700_000) return json({ error: "Too large" }, 413);
    const text = await req.text();
    if (text.length > 1_700_000) return json({ error: "Too large" }, 413);
    const body = JSON.parse(text);
    if (body.action === "health") return json({ ok: true, server_time: new Date().toISOString(), odds_configured: !!(Deno.env.get("THE_ODDS_API_KEY") || Deno.env.get("ODDS_API_KEY")) });
    if (["read", "write", "list"].includes(body.action)) {
      let sha = null;
      if (body.action === "write") {
        if (typeof body.content !== "string" || body.content.length > 1_600_000) return json({ error: "Invalid content" }, 400);
        const bytes = Uint8Array.from(atob(body.content), c => c.charCodeAt(0));
        const prefix = new TextEncoder().encode(`blob ${bytes.length}\0`);
        const combined = new Uint8Array(prefix.length + bytes.length); combined.set(prefix); combined.set(bytes, prefix.length);
        sha = await hash("SHA-1", combined);
      }
      const { data, error } = await db.rpc("publisher_store", { p_action: body.action, p_path: body.path,
        p_content: body.content ?? null, p_sha: sha, p_revision: body.revision ?? null });
      if (error) return json({ error: "Store operation rejected" }, 400);
      if (data?.conflict) return json(data, 409);
      return json({ data });
    }
    if (body.action === "archive_upload") {
      if (!/^[a-f0-9]{64}\.tar\.gz$/.test(body.name)) return json({ error: "Content hash required" }, 400);
      const path = `publisher/raw/${body.name}`;
      const { data, error } = await db.storage.from("ledger").createSignedUploadUrl(path, { upsert: false });
      return error ? json({ error: "Archive upload unavailable" }, 502) : json({ ...data, path });
    }
    if (body.action === "report") {
      if (!["performance", "publisher"].includes(body.kind) || !["nba", "nhl", "ufc"].includes(body.sport)) return json({ error: "Invalid report" }, 400);
      const id = await hash("SHA-256", new TextEncoder().encode(JSON.stringify([body.kind, body.sport, body.report])));
      const { error } = await db.from("quant_reports").upsert({ id, kind: body.kind, sport: body.sport, report: body.report }, { onConflict: "id", ignoreDuplicates: true });
      return error ? json({ error: "Report failed" }, 502) : json({ id });
    }
    return json({ error: "Unknown action" }, 400);
  } catch { return json({ error: "Invalid publisher request" }, 400); }
});

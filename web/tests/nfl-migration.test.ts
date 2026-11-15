import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("extends NFL capture provenance without weakening old sports or client write permissions", async () => {
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema private; grant usage on schema private to service_role;");
    for (const name of ["20261111005023_quant_publisher_store.sql", "20261111015000_cross_sport_captures.sql", "20261115161757_nfl_market_captures.sql"])
      await db.exec(readFileSync(`../supabase/migrations/${name}`, "utf8"));
    let serial = 0;
    const insert = (sport: string, report: unknown) => db.query("insert into public.quant_reports(id,kind,sport,report) values($1,'capture',$2,$3)", [(++serial).toString(16).padStart(64, "0"), sport, JSON.stringify(report)]);
    const common = { offers: [], sourceEvents: [], source: "the-odds-api", sourceSha256: "b".repeat(64) };
    const nfl = { ...common, schema: "slide-nfl-market-capture-v1", sport: "NFL", exclusions: {}, scheduledFor: "2026-11-15T15:41:00Z", receivedAt: "2026-11-15T15:42:00Z", computedAt: "2026-11-15T15:42:01Z" };
    await insert("nfl", nfl);
    await insert("nhl", { ...common, schema: "slide-market-capture-v1", sport: "NHL", estimates: [] });
    await insert("ufc", { ...common, schema: "slide-market-capture-v1", sport: "UFC", estimates: [] });
    await expect(insert("nfl", { ...nfl, receivedAt: null })).rejects.toThrow("quant_capture_shape");
    await expect(insert("nfl", { ...nfl, sport: "NHL" })).rejects.toThrow("quant_capture_shape");
    await expect(insert("nfl", { ...nfl, schema: "slide-market-capture-v1", estimates: [] })).rejects.toThrow("quant_capture_shape");
    await expect(insert("ufc", nfl)).rejects.toThrow("quant_capture_shape");
    await db.exec("set role authenticated");
    expect((await db.query("select * from public.quant_reports")).rows).toHaveLength(3);
    await expect(insert("nfl", nfl)).rejects.toThrow("permission denied");
    await expect(db.exec("delete from public.quant_reports where sport='nfl'")).rejects.toThrow("permission denied");
  } finally { await db.close(); }
});

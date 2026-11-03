import "server-only";
import { createHash } from "node:crypto";
import { cache } from "react";
import { DEMO } from "@/lib/env";
import { createDemoNhlSlate } from "./demo";
import { easternDate, loadNhlSlate, NHL_API_ORIGIN, NhlFeedPausedError, type NhlFeedReader, type NhlFeedResponse } from "./provider";

// A bounded warm-process cache keeps original receipt timestamps with response bytes.
// Cold Vercel instances may refetch; no cross-instance persistence is claimed.
const responses = new Map<string, { value: NhlFeedResponse; expiresAt: number }>();
const inFlight = new Map<string, Promise<NhlFeedResponse>>();
const MAX_CACHE_ENTRIES = 256;
let pausedUntil = 0;

const readFeed: NhlFeedReader = async (path, kind) => {
  if (!/^\/v1\/(schedule\/\d{4}-\d{2}-\d{2}|club-schedule-season\/[A-Z]{2,3}\/\d{8}|roster\/[A-Z]{2,3}\/current|gamecenter\/\d{10}\/boxscore)$/.test(path)) {
    throw new Error("Unsupported NHL feed path.");
  }
  const now = Date.now();
  const previous = responses.get(path);
  if (previous && previous.expiresAt > now) return previous.value;
  const pending = inFlight.get(path);
  if (pending) return pending;
  if (now < pausedUntil) throw new NhlFeedPausedError();
  const task = (async () => {
    const url = `${NHL_API_ORIGIN}${path}`;
    const response = await fetch(url, { cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(7_000), redirect: "error" });
    if (response.status === 429 || response.status === 403) {
      const retry = response.headers.get("retry-after");
      const seconds = retry && /^\d+$/.test(retry) ? Number(retry) : NaN;
      const retryAt = Number.isFinite(seconds) ? Date.now() + seconds * 1000 : retry ? Date.parse(retry) : NaN;
      pausedUntil = Math.max(pausedUntil, Date.now() + 60_000, Number.isFinite(retryAt) ? retryAt : 0);
      throw new NhlFeedPausedError();
    }
    if (!response.ok) throw new Error(`NHL feed returned HTTP ${response.status}.`);
    if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Unexpected NHL feed content type.");
    const announced = Number(response.headers.get("content-length") ?? "0");
    if (announced > 4_000_000) throw new Error("NHL response exceeds the size limit.");
    const body = await response.text();
    if (Buffer.byteLength(body, "utf8") > 4_000_000) throw new Error("NHL response exceeds the size limit.");
    const value: NhlFeedResponse = {
      data: JSON.parse(body),
      source: { url, fetchedAt: new Date().toISOString(), sha256: createHash("sha256").update(body).digest("hex") },
    };
    if (responses.size >= MAX_CACHE_ENTRIES) responses.delete(responses.keys().next().value!);
    responses.set(path, { value, expiresAt: Date.now() + (kind === "final" ? 3_600_000 : 180_000) });
    return value;
  })();
  inFlight.set(path, task);
  try { return await task; }
  finally { inFlight.delete(path); }
};

export const getNhlSlate = cache(async () => {
  const now = new Date();
  // Reuses the app's local-only demo guard; synthetic records never appear on Vercel.
  if (DEMO) return createDemoNhlSlate(now);
  return loadNhlSlate({ date: easternDate(now), asOf: now.toISOString(), read: readFeed });
});

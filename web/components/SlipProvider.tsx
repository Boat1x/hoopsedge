"use client";
import { useSlateDate } from "./SlateDate";
import { validDate } from "@/lib/slateDate";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { pricingClosed } from "@/lib/board";
import { american } from "@/lib/format";
import { sameLeg, type Leg } from "@/lib/legs";
import { eligibleOffer } from "@/lib/market";
import { parseOdds } from "@/lib/odds";
import { decodePack, type SimPack } from "@/lib/simpack";
import { legFromPick, matchPick, refreshLegQuote, thingKey, type SlipLeg, type Teams } from "@/lib/slip";
import { clockSkew, emptyRun, forRun, packFitsRun, withError, withLoaded, type RunData } from "@/lib/slipData";
import type { BookLinks, Pick } from "@/lib/types";
import type { TicketMode } from "@/lib/ticketAnalysis";

const STORE = "hoopsedge:slip:v2";
export const MAX_LEGS = 10;

export interface SlipSettings {
  date: string;
  bookLinks: Record<string, BookLinks>;
  weights: Record<string, number>;
  minEdge: number;
  bankroll: number;
  kellyMult: number;
  groups: { id: string; name: string }[];
  /** when the slate's book prices were captured (ISO); everything the slip loads is tied to it */
  pricesAt: string | null;
  quoteSnapshotId?: string | null;
  invalidated?: Record<string, string>;
  /** the run stamp every sim pack must carry: the slate's prices_at (null only in the demo) */
  packRun: string | null;
  /** each game's tip time (ISO); a game that has tipped can't be priced */
  starts: Record<string, string | null>;
  /** the model run behind the prices: version and box-score cutoff */
  modelVersion: string | null;
  dataThrough: string | null;
  /** the server's clock when the page rendered (ms), to correct a device clock that's off */
  serverNow: number;
}

interface SlipState extends SlipSettings {
  legs: SlipLeg[];
  retained: boolean;
  viewedDate: string;
  startNew: () => void;
  open: boolean;
  setOpen: (o: boolean) => void;
  legPickerOpen: boolean;
  setLegPickerOpen: (o: boolean) => void;
  mode: TicketMode;
  setMode: (mode: TicketMode) => void;
  /** add a leg, or take it off when the same one is tapped again; another line or side of the same thing replaces it */
  toggle: (leg: Leg, teams: Teams, pick?: Pick | null) => void;
  /** Add or replace an exact current offer; never toggle it off or place a wager. */
  addQuote: (pick: Pick, teams: Teams) => boolean;
  remove: (i: number) => void;
  update: (i: number, patch: Partial<SlipLeg>) => void;
  clear: () => void;
  /** put these legs in the slip instead; refused (false) if any leg's game can no longer be priced */
  replace: (legs: SlipLeg[]) => boolean;
  has: (leg: Leg) => boolean;
  packs: Map<string, SimPack>;
  picks: Map<string, Pick[]>;
  errors: Map<string, string>;
  /** pricing has closed for the game: it tips within two minutes, has tipped, or has no tip time */
  started: (gameId: string) => boolean;
  now: number;
}

const Ctx = createContext<SlipState | null>(null);

export function useSlip(): SlipState {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSlip outside SlipProvider");
  return s;
}

/** For components that may render outside the signed-in app (no slip there). */
export function useMaybeSlip(): SlipState | null {
  return useContext(Ctx);
}

/** The route's own reason when it gives one (a game whose pricing has closed, say), else the status. */
async function loadError(r: Response, what: string): Promise<string> {
  if (r.status === 404 && what === "simulations") return "No simulations for this game yet.";
  try {
    const j = (await r.json()) as { error?: string };
    if (r.status === 409 && j.error) return j.error;
  } catch {
    /* not JSON */
  }
  return `Couldn't load ${what} for this game (${r.status}).`;
}

function load(date: string): { date: string; legs: SlipLeg[] } {
  try {
    const s = JSON.parse(window.localStorage.getItem(STORE) ?? "null");
    if (s && validDate(s.date) && Array.isArray(s.legs)) return { date: s.date, legs: s.legs.filter((l: SlipLeg) => l.market !== "spread").slice(0, MAX_LEGS) };
  } catch { /* unavailable storage */ }
  return { date, legs: [] };
}

export function SlipProvider({ settings: initial, children }: { settings: SlipSettings; children: React.ReactNode }) {
  const context = useSlateDate();
  const selected = context?.date ?? initial.date;
  const [settings, setSettings] = useState(initial);
  const [slipDate, setSlipDate] = useState(initial.date);
  const retained = slipDate !== selected;
  const blockedDate = retained || settings.date !== selected;
  useEffect(() => {
    if (initial.date === selected) { setSettings(initial); return; }
    const abort = new AbortController();
    fetch(`/api/slip-settings?d=${selected}`, { signal: abort.signal, cache: "no-store" })
      .then(r => { if (!r.ok) throw new Error("Settings unavailable"); return r.json(); })
      .then(s => { if (s.date === selected) setSettings(s); }).catch(() => { /* stays fail-closed */ });
    return () => abort.abort();
  }, [initial, selected]);
  const [legs, setLegs] = useState<SlipLeg[]>([]);
  const [open, setOpen] = useState(false);
  const [legPickerOpen, setLegPickerOpen] = useState(false);
  const [mode, setMode] = useState<TicketMode>("explore");
  // Simulations, prices and errors belong to the run they were loaded for. When a newer run
  // appears (a server action re-renders the layout with a new prices_at), everything loaded
  // under the old one is dropped and reloaded, and fetches still running for it are ignored.
  const snapshot = settings.quoteSnapshotId ?? settings.pricesAt;
  const cacheRun = `nba:${settings.date}:${snapshot ?? "none"}`;
  const [data, setData] = useState<RunData>(() => emptyRun(cacheRun));
  const cur = useMemo(() => forRun(data, cacheRun), [data, cacheRun]);
  const { packs, picks, errors } = cur;
  useEffect(() => {
    if (data.run !== cacheRun) setData(emptyRun(cacheRun));
  }, [data.run, cacheRun]);
  // the slate date whose saved slip has been read back; nothing is saved before that, so a
  // first render's empty slip never overwrites the saved one (React runs effects twice in dev)
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  const inflight = useRef(new Set<string>());
  // the server's clock, not the device's: a phone set a few minutes slow mustn't price a game that has tipped
  const skew = useRef(0);
  // the first render uses the server's render time, so it matches the server's HTML; the
  // effect below switches to the live (corrected) clock right after
  const [now, setNow] = useState(() => settings.serverNow);

  // a clock, so a game that tips while the page is open gets blocked without a reload
  useEffect(() => {
    skew.current = clockSkew(settings.serverNow, Date.now());
    setNow(Date.now() + skew.current);
    const t = window.setInterval(() => setNow(Date.now() + skew.current), 10_000);
    return () => window.clearInterval(t);
  }, [settings.serverNow]);
  // pricing closes two minutes before tip, like the pipeline's, which covers the clock's
  // ten-second tick and a clock that's slightly off; a game with no tip time is never priced
  const started = useCallback((gameId: string) => blockedDate || pricingClosed(settings.starts[gameId], now), [settings.starts, now, blockedDate]);

  // Restore once. Navigation/rollover must never erase or re-date an existing ticket.
  useEffect(() => {
    const saved = load(initial.date); setLegs(saved.legs); setSlipDate(saved.date); setRestoredFor("loaded");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (restoredFor && !legs.length) setSlipDate(selected); }, [restoredFor, legs.length, selected]);
  useEffect(() => {
    if (!restoredFor) return;
    try { window.localStorage.setItem(STORE, JSON.stringify({ date: slipDate, legs })); } catch { /* private storage */ }
  }, [legs, slipDate, restoredFor]);

  // every game in the slip needs its simulations and the slate's prices, from this run
  useEffect(() => {
    if (blockedDate || data.run !== cacheRun) return; // the reset above runs first
    const at = cacheRun;
    const v = encodeURIComponent(snapshot ?? "");
    for (const gid of new Set(legs.map((l) => l.game_id))) {
      const key = `${at}|${gid}`;
      if (packs.has(gid) || errors.has(gid) || inflight.current.has(key)) continue;
      inflight.current.add(key);
      Promise.all([
        fetch(`/api/simpack/${settings.date}/${gid}?v=${v}`).then(async (r) => {
          if (!r.ok) throw new Error(await loadError(r, "simulations"));
          const pack = await decodePack(await r.arrayBuffer());
          // simulations from another run than the prices (a re-run mid-publish) would price the wrong rosters
          if (!packFitsRun(pack.run, settings.packRun)) {
            throw new Error("Its simulations are from a different run than its prices. Reload in a minute.");
          }
          return pack;
        }),
        // the run's price time in the URL: a cached answer from an earlier run is never reused
        fetch(`/api/picks/${settings.date}?g=${gid}&v=${v}`).then(async (r) => {
          // without the slate's prices the ticket can't be valued: an error, not an empty list
          if (!r.ok) throw new Error(await loadError(r, "tonight's prices"));
          const served = r.headers.get("x-quote-snapshot-id");
          if (served && snapshot && served !== snapshot) {
            throw new Error("New prices were published after this page loaded. Reload to price with them.");
          }
          return (await r.json()) as Pick[];
        }),
      ])
        .then(([pack, rows]) => setData((d) => withLoaded(d, at, gid, pack, rows)))
        .catch((e: Error) => setData((d) => withError(d, at, gid, e.message)))
        .finally(() => inflight.current.delete(key));
    }
  }, [legs, packs, errors, data.run, settings.date, snapshot, cacheRun, settings.packRun, blockedDate]);

  // Legs follow the current run's prices. A leg added before its game's prices arrived takes
  // them; a leg whose price came from the slate takes a newer run's price and says it moved;
  // a price typed by hand (no book) is left alone.
  useEffect(() => {
    if (blockedDate) return;
    setLegs((cur) => {
      let changed = false;
      const next = cur.map((l) => {
        if (l.researchOnly && !l.book) return l;
        const rows = picks.get(l.game_id);
        if (!rows) return l; // not loaded yet
        const p = matchPick(rows, l);
        if (!l.priceText && l.pickId == null) {
          if (!p) return l;
          changed = true;
          return { ...legFromPick(p, l.teams), moved: null };
        }
        if (!l.book) return l;
        if (!p) {
          // that price is gone from this run: keep it as the user's own, with no book behind it
          changed = true;
          return refreshLegQuote(l, undefined);
        }
        const now = american(p.price);
        if (p.book !== l.book || now !== l.priceText.trim() || p.quoted_at !== l.quoted_at || p.source_run !== l.source_run || p.book_key !== l.book_key) {
          changed = true;
          return refreshLegQuote(l, p);
        }
        return l;
      });
      return changed ? next : cur;
    });
  }, [picks, blockedDate]);

  const toggle = useCallback((leg: Leg, teams: Teams, pick?: Pick | null) => {
    if (blockedDate) return;
    if (leg.market === "spread") return; // not offered
    setLegs((cur) => {
      const k = thingKey(leg);
      const existing = cur.find((l) => thingKey(l) === k);
      // a leg can always come off; nothing goes on once its game's pricing has closed
      const p = pick === null ? undefined : pick ?? matchPick(picks.get(leg.game_id), leg);
      const next: SlipLeg = p ? legFromPick(p, teams) : {
        ...leg,
        teams,
        price: null,
        priceText: "",
        pickId: null,
        book: null,
        researchOnly: pick === null,
      };
      if (existing && sameLeg(existing, leg) && existing.book === next.book) return cur.filter((l) => l !== existing);
      if (started(leg.game_id) || settings.invalidated?.[leg.game_id]) return cur;
      if (existing) return cur.map((l) => (l === existing ? next : l));
      if (cur.length >= MAX_LEGS) return cur;
      return [...cur, next];
    });
  }, [picks, started, settings.invalidated, blockedDate]);

  const addQuote = useCallback((pick: Pick, teams: Teams): boolean => {
    if (blockedDate || pick.slate_date !== selected) return false;
    const offer = pick.extra?.offers.find((o) => o.book_key === pick.book_key && o.book === pick.book
      && o.price === pick.price && o.quoted_at === pick.quoted_at);
    const at = Date.now() + skew.current;
    if (settings.invalidated?.[pick.game_id] || (pick.estimate_status && pick.estimate_status !== "compatible") || pick.market === "spread" || pricingClosed(settings.starts[pick.game_id], at) || !offer || !eligibleOffer(offer, at)
      || !pick.source_run || pick.source_run !== settings.packRun || (pick.quote_snapshot_id && pick.quote_snapshot_id !== snapshot)) return false;
    const next = legFromPick(pick, teams);
    const key = thingKey(next);
    if (!legs.some((l) => thingKey(l) === key) && legs.length >= MAX_LEGS) return false;
    setLegs((cur) => {
      if (cur.some((l) => thingKey(l) === key)) return cur.map((l) => thingKey(l) === key ? next : l);
      return cur.length < MAX_LEGS ? [...cur, next] : cur;
    });
    return true;
  }, [legs, settings.packRun, settings.starts, settings.invalidated, snapshot, blockedDate, selected]);

  const update = useCallback((i: number, patch: Partial<SlipLeg>) => {
    if (blockedDate) return;
    setLegs((cur) =>
      cur.map((l, j) => {
        if (j !== i) return l;
        const merged = { ...l, ...patch, moved: null };
        if ("line" in patch || "selection" in patch) {
          // the book's price belonged to the old line or side
          const p = l.researchOnly ? undefined : matchPick(picks.get(l.game_id), merged);
          merged.price = p?.price ?? null;
          merged.priceText = p ? american(p.price) : "";
          merged.pickId = p?.id ?? null;
          merged.book = p?.book ?? null;
          merged.book_key = p?.book_key ?? null;
          merged.quoted_at = p?.quoted_at ?? null;
          merged.source_run = p?.source_run ?? null;
        } else if ("priceText" in patch) {
          // a typed price may be from any book: keep the book only if it still matches its price
          const p = matchPick(picks.get(l.game_id), merged);
          merged.book = p && american(p.price) === merged.priceText.trim() ? p.book : null;
          merged.book_key = merged.book ? p?.book_key ?? null : null;
          merged.quoted_at = merged.book ? p?.quoted_at ?? null : null;
          merged.source_run = merged.book ? p?.source_run ?? null : null;
          merged.price = parseOdds(merged.priceText);
        }
        return merged;
      }),
    );
  }, [picks, blockedDate]);

  const value = useMemo<SlipState>(
    () => ({
      ...settings,
      date: slipDate,
      retained, viewedDate: selected,
      startNew: () => { setLegs([]); setSlipDate(selected); },
      ...(blockedDate ? { pricesAt: null, quoteSnapshotId: null, packRun: null, modelVersion: null, dataThrough: null } : {}),
      legs,
      open,
      setOpen,
      legPickerOpen, setLegPickerOpen,
      mode, setMode,
      toggle,
      addQuote,
      remove: (i) => setLegs((cur) => cur.filter((_, j) => j !== i)),
      update,
      clear: () => setLegs([]),
      replace: (next) => {
        // a parlay with a game whose pricing has closed isn't loaded at all (dropping that leg
        // would quietly make it a different ticket)
        if (blockedDate || next.length > MAX_LEGS || next.some((l) => started(l.game_id) || settings.invalidated?.[l.game_id] || l.market === "spread")) return false;
        setLegs(next);
        return true;
      },
      has: (leg) => legs.some((l) => sameLeg(l, leg)),
      packs,
      picks,
      errors,
      started,
      now,
    }),
    [settings, slipDate, retained, selected, blockedDate, legs, open, legPickerOpen, mode, toggle, addQuote, update, packs, picks, errors, started, now],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

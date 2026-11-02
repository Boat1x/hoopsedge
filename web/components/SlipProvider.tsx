"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { american } from "@/lib/format";
import { sameLeg, type Leg } from "@/lib/legs";
import { decodePack, type SimPack } from "@/lib/simpack";
import { matchPick, thingKey, type SlipLeg, type Teams } from "@/lib/slip";
import type { BookLinks, Pick } from "@/lib/types";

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
  /** when the slate's book prices were captured (ISO) */
  pricesAt: string | null;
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
  open: boolean;
  setOpen: (o: boolean) => void;
  /** add a leg, or take it off when the same one is tapped again; another line or side of the same thing replaces it */
  toggle: (leg: Leg, teams: Teams, pick?: Pick | null) => void;
  remove: (i: number) => void;
  update: (i: number, patch: Partial<SlipLeg>) => void;
  clear: () => void;
  replace: (legs: SlipLeg[]) => void;
  has: (leg: Leg) => boolean;
  packs: Map<string, SimPack>;
  picks: Map<string, Pick[]>;
  errors: Map<string, string>;
  /** the game has tipped (checked against a clock that ticks every 20 seconds) */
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

function load(date: string): SlipLeg[] {
  try {
    const raw = window.localStorage.getItem(STORE);
    if (!raw) return [];
    const s = JSON.parse(raw) as { date?: string; legs?: SlipLeg[] };
    // spreads aren't offered: a slip saved before they were dropped loses them
    return s.date === date && Array.isArray(s.legs) ? s.legs.filter((l) => l.market !== "spread").slice(0, MAX_LEGS) : [];
  } catch {
    return [];
  }
}

export function SlipProvider({ settings, children }: { settings: SlipSettings; children: React.ReactNode }) {
  const [legs, setLegs] = useState<SlipLeg[]>([]);
  const [open, setOpen] = useState(false);
  const [packs, setPacks] = useState<Map<string, SimPack>>(new Map());
  const [picks, setPicks] = useState<Map<string, Pick[]>>(new Map());
  const [errors, setErrors] = useState<Map<string, string>>(new Map());
  const loaded = useRef(false);
  const inflight = useRef(new Set<string>());
  // the server's clock, not the device's: a phone set a few minutes slow mustn't price a game that has tipped
  const skew = useRef(0);
  const [now, setNow] = useState(() => Date.now());

  // a clock, so a game that tips while the page is open gets blocked without a reload
  useEffect(() => {
    const off = settings.serverNow - Date.now();
    skew.current = Math.abs(off) > 30_000 ? off : 0; // small gaps are just the page's load time
    setNow(Date.now() + skew.current);
    const t = window.setInterval(() => setNow(Date.now() + skew.current), 20_000);
    return () => window.clearInterval(t);
  }, [settings.serverNow]);
  const started = useCallback(
    (gameId: string) => {
      const s = settings.starts[gameId];
      // no tip time on the slate: treat it like a started game (the pipeline never prices one either)
      return !s || new Date(s).getTime() <= now;
    },
    [settings.starts, now],
  );

  // restore this slate's slip (a slip from an older slate can't be priced, so it starts empty)
  useEffect(() => {
    setLegs(load(settings.date));
    loaded.current = true;
  }, [settings.date]);

  useEffect(() => {
    if (!loaded.current) return;
    try {
      window.localStorage.setItem(STORE, JSON.stringify({ date: settings.date, legs }));
    } catch {
      /* private window: the slip just won't survive a reload */
    }
  }, [legs, settings.date]);

  // every game in the slip needs its simulations and the slate's prices
  useEffect(() => {
    for (const gid of new Set(legs.map((l) => l.game_id))) {
      if (packs.has(gid) || errors.has(gid) || inflight.current.has(gid)) continue;
      inflight.current.add(gid);
      Promise.all([
        fetch(`/api/simpack/${settings.date}/${gid}?v=${encodeURIComponent(settings.pricesAt ?? "")}`).then(async (r) => {
          if (!r.ok) throw new Error(r.status === 404 ? "No simulations for this game yet." : `Couldn't load simulations (${r.status}).`);
          const pack = await decodePack(await r.arrayBuffer());
          // simulations from another run than the prices (a re-run mid-publish) would price the wrong rosters
          if (pack.run && settings.pricesAt && pack.run !== settings.pricesAt) {
            throw new Error("Its simulations are from a different run than its prices. Reload in a minute.");
          }
          return pack;
        }),
        // the run's price time in the URL: a cached answer from an earlier run is never reused
        fetch(`/api/picks/${settings.date}?g=${gid}&v=${encodeURIComponent(settings.pricesAt ?? "")}`).then(async (r) => {
          // without the slate's prices the ticket can't be valued: an error, not an empty list
          if (!r.ok) throw new Error(`Couldn't load tonight's prices for this game (${r.status}).`);
          return (await r.json()) as Pick[];
        }),
      ])
        .then(([pack, rows]) => {
          setPacks((m) => new Map(m).set(gid, pack));
          setPicks((m) => new Map(m).set(gid, rows));
        })
        .catch((e: Error) => setErrors((m) => new Map(m).set(gid, e.message)))
        .finally(() => inflight.current.delete(gid));
    }
  }, [legs, packs, errors, settings.date, settings.pricesAt]);

  // Legs follow the current run's prices. A leg added before its game's prices arrived takes
  // them; a leg whose price came from the slate takes a newer run's price and says it moved;
  // a price typed by hand (no book) is left alone.
  useEffect(() => {
    setLegs((cur) => {
      let changed = false;
      const next = cur.map((l) => {
        const rows = picks.get(l.game_id);
        if (!rows) return l; // not loaded yet
        const p = matchPick(rows, l);
        if (!l.priceText && l.pickId == null) {
          if (!p) return l;
          changed = true;
          return { ...l, price: p.price, priceText: american(p.price), pickId: p.id, book: p.book, moved: null };
        }
        if (!l.book) return l;
        if (!p) {
          // that price is gone from this run: keep it as the user's own, with no book behind it
          changed = true;
          return { ...l, book: null, pickId: null, moved: { from: l.priceText, to: null, book: l.book } };
        }
        const now = american(p.price);
        if (p.book !== l.book || now !== l.priceText.trim()) {
          changed = true;
          return { ...l, price: p.price, priceText: now, pickId: p.id, book: p.book, moved: { from: l.priceText, to: now, book: l.book } };
        }
        return l;
      });
      return changed ? next : cur;
    });
  }, [picks]);

  const toggle = useCallback((leg: Leg, teams: Teams, pick?: Pick | null) => {
    if (leg.market === "spread") return; // not offered
    setLegs((cur) => {
      const k = thingKey(leg);
      const existing = cur.find((l) => thingKey(l) === k);
      const p = pick ?? matchPick(picks.get(leg.game_id), leg);
      const next: SlipLeg = {
        ...leg,
        teams,
        price: p?.price ?? null,
        priceText: p ? american(p.price) : "",
        pickId: p?.id ?? null,
        book: p?.book ?? null,
      };
      if (existing && sameLeg(existing, leg)) return cur.filter((l) => l !== existing);
      if (existing) return cur.map((l) => (l === existing ? next : l));
      if (cur.length >= MAX_LEGS) return cur;
      return [...cur, next];
    });
  }, [picks]);

  const update = useCallback((i: number, patch: Partial<SlipLeg>) => {
    setLegs((cur) =>
      cur.map((l, j) => {
        if (j !== i) return l;
        const merged = { ...l, ...patch, moved: null };
        if ("line" in patch || "selection" in patch) {
          // the book's price belonged to the old line or side
          const p = matchPick(picks.get(l.game_id), merged);
          merged.price = p?.price ?? null;
          merged.priceText = p ? american(p.price) : "";
          merged.pickId = p?.id ?? null;
          merged.book = p?.book ?? null;
        } else if ("priceText" in patch) {
          // a typed price may be from any book: keep the book only if it still matches its price
          const p = matchPick(picks.get(l.game_id), merged);
          merged.book = p && american(p.price) === merged.priceText.trim() ? p.book : null;
        }
        return merged;
      }),
    );
  }, [picks]);

  const value = useMemo<SlipState>(
    () => ({
      ...settings,
      legs,
      open,
      setOpen,
      toggle,
      remove: (i) => setLegs((cur) => cur.filter((_, j) => j !== i)),
      update,
      clear: () => setLegs([]),
      replace: (next) => setLegs(next.filter((l) => l.market !== "spread").slice(0, MAX_LEGS)),
      has: (leg) => legs.some((l) => sameLeg(l, leg)),
      packs,
      picks,
      errors,
      started,
      now,
    }),
    [settings, legs, open, toggle, update, packs, picks, errors, started, now],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { SlipLegPicker } from "./SlipLegPicker";
import controls from "./NbaControls.module.css";
import { useSlip } from "@/components/SlipProvider";
import { TicketAnalysis } from "@/components/TicketAnalysis";
import { MarketComparison } from "@/components/MarketComparison";
import { american, line as fmtLine, pct } from "@/lib/format";
import { legLabel, type Leg } from "@/lib/legs";
import { quoteTime } from "@/lib/market";
import { decimalToAmerican } from "@/lib/odds";
import { priceSlip, thingKey, type SlipLeg, type SlipPrice } from "@/lib/slip";

const NO_TEAMS = { home: "Home", away: "Away" };

export function flip(l: Leg): Partial<SlipLeg> {
  switch (l.market) {
    case "spread":
      return { selection: l.selection === "home" ? "away" : "home", line: -(l.line ?? 0) };
    case "moneyline":
      return { selection: l.selection === "home" ? "away" : "home" };
    case "team_total": {
      const [side, ou] = l.selection.split("_");
      return { selection: `${side}_${ou === "over" ? "under" : "over"}` };
    }
    default:
      return { selection: l.selection === "over" ? "under" : "over" };
  }
}

function flipLabel(l: Leg, teams: { home: string; away: string }): string {
  if (l.market === "spread" || l.market === "moneyline") return `Switch to ${l.selection === "home" ? teams.away : teams.home}`;
  const under = l.market === "team_total" ? l.selection.endsWith("over") : l.selection === "over";
  return under ? "Switch to under" : "Switch to over";
}

export function slipDescription(legs: SlipLeg[]): string {
  return legs.map((l) => legLabel(l, l.teams ?? NO_TEAMS)).join(" + ");
}

function etTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : `${d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })} ET`;
}

/** Where the numbers come from, and how old the book prices are. */
function Provenance({ s }: { s: ReturnType<typeof useSlip> }) {
  if (!s.pricesAt) return null;
  const age = Math.max(0, Math.round((s.now - new Date(s.pricesAt).getTime()) / 60000));
  const ageText = age < 1 ? "just now" : age < 60 ? `${age} min ago` : `${Math.floor(age / 60)} h ${age % 60} min ago`;
  return (
    <details className="provenance"><summary>Quote times & model source</summary>
      <p className={age >= 20 ? "warn" : "hint"}>
        Saved quote snapshot fetched {etTime(s.pricesAt)} ({ageText}). Source quote times are listed per bookmaker.{" "}
        {age >= 20
          ? "Prices move: confirm the full ticket at your sportsbook. Typed prices remain unverified."
          : "Check the price at the book before you bet."}
      </p>
      <p className="hint">
        Model {s.modelVersion ? s.modelVersion.replace(/^hoopsedge@/, "") : "unknown"}
        {s.dataThrough ? `, box scores through ${s.dataThrough}` : ""}.
      </p>
    </details>
  );
}

export default function GlobalSlip() {
  const s = useSlip();
  const { legs } = s;
  const panel = useRef<HTMLElement>(null);
  const visible = legs.length > 0 || s.open;
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const bottom = parseFloat(style.bottom) || 0;
      const clearance = style.position === "fixed" && !el.classList.contains("open") ? el.getBoundingClientRect().height + bottom + 24 : 0;
      document.documentElement.style.setProperty("--slip-clearance", `${Math.ceil(clearance)}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      document.documentElement.style.removeProperty("--slip-clearance");
    };
  }, [visible]);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 1099px)");
    const update = () => setNarrow(query.matches);
    update(); query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!s.open || !narrow || !panel.current) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const main = panel.current.parentElement?.querySelector("main");
    const wasInert = main?.inert ?? false;
    if (main) main.inert = true;
    panel.current.querySelector<HTMLElement>("button")?.focus();
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); s.setOpen(false); }
      if (e.key !== "Tab") return;
      const controls = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], summary, [tabindex="0"]') ?? [])
        .filter(el => el.getClientRects().length > 0);
      const first = controls[0], last = controls.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", keys);
    return () => {
      document.body.style.overflow = overflow;
      if (main) main.inert = wasInert;
      document.removeEventListener("keydown", keys);
      if (previous?.isConnected) previous.focus();
    };
  }, [s.open, narrow, s.setOpen]);

  const priced = useMemo((): { ok: true; v: SlipPrice } | { ok: false; error: string } | null => {
    if (legs.length === 0) return null;
    if (s.retained) return { ok: false, error: `Saved slip for ${s.date}. Viewing ${s.viewedDate}; original selections are retained. Start a new slip explicitly to use this date.` };
    if (legs.some((l) => s.invalidated?.[l.game_id])) return { ok: false, error: "Material model inputs changed or could not be verified. Recompute the affected predictions before analysis." };
    // A started game's book prices are in-game; the simulation is pregame. Pricing closes two minutes before tip.
    const tipped = legs.find((l) => s.started(l.game_id));
    if (tipped) {
      const t = tipped.teams ?? NO_TEAMS;
      return {
        ok: false,
        error: `${t.away} at ${t.home} has started or tips off within two minutes. Pricing closes two minutes before tip (after it the book's prices are in-game and the simulation is pregame), so this ticket can't be priced. Remove that game's legs to price the rest.`,
      };
    }
    // One unpriceable leg makes the whole ticket unpriceable: a price that left
    // a leg out would overstate the ticket's chance and its stake.
    const failed = legs.find((l) => s.errors.has(l.game_id));
    if (failed) {
      const t = failed.teams ?? NO_TEAMS;
      return {
        ok: false,
        error: `${t.away} at ${t.home}: ${s.errors.get(failed.game_id) ?? "couldn't load."} So this ticket can't be priced. Remove that game's legs to price the rest.`,
      };
    }
    try {
      return { ok: true, v: priceSlip(legs, s.packs, s.picks, s.weights, { modelOnly: legs.length > 1, now: s.now }) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }, [legs, s.packs, s.picks, s.errors, s.weights, s.started, s.now, s.invalidated, s.retained, s.date, s.viewedDate]);

  const v = priced?.ok ? priced.v : null;
  const fair = v && v.pModel > 0 && v.pModel < 1 ? decimalToAmerican(1 / v.pModel) : NaN;
  const games = useMemo(() => {
    const order: string[] = [];
    for (const l of legs) if (!order.includes(l.game_id)) order.push(l.game_id);
    return order;
  }, [legs]);

  if (legs.length === 0 && !s.open) return null;

  const summary =
    legs.length === 0
      ? "Slip is empty"
      : `${legs.length} ${legs.length === 1 ? "leg" : "legs"}${
          v ? ` · model ${pct(v.pModel, 1)} · fair ${american(fair)}` : priced && !priced.ok ? " · can't price" : ""
        }`;

  return (
    <aside ref={panel} className={`gslip${s.open ? " open" : ""}`} role={narrow && s.open ? "dialog" : undefined} aria-modal={narrow && s.open ? true : undefined} aria-label="Ticket slip">
      <button type="button" className="gslip-bar" aria-expanded={s.open} onClick={() => s.setOpen(!s.open)}>
        <span className="gslip-title">Slip · {s.date}{s.retained ? " · retained" : ""}</span>
        <span className="gslip-sum">{summary}</span>
        <span className="gslip-act" aria-hidden="true">
          {s.open ? "Close" : "Open"}
        </span>
      </button>
      {s.open && (
        <div className="gslip-body">
          <SlipLegPicker />
          {s.retained && <p className="note">Saved selections — {s.date}. <button type="button" onClick={s.startNew}>Start a new slip for {s.viewedDate}</button></p>}
          {legs.length === 0 ? (
            <p className="note">
              Choose Add leg to browse published selections. Your choices stay here while you explore NBA games.
            </p>
          ) : (
            <>
              <div className="gslip-head">
                <span className="hint">
                  {games.length === 1 ? "One game" : `${games.length} games`}
                  {v && v.sameGameGroups > 0 ? ", same-game legs priced together" : ""}
                </span>
                <button type="button" className={`remove ${controls.removeAction}`} onClick={s.clear}>
                  Clear all
                </button>
              </div>
              {games.map((gid) => {
                const idx = legs.map((l, i) => (l.game_id === gid ? i : -1)).filter((i) => i >= 0);
                const teams = legs[idx[0]].teams ?? NO_TEAMS;
                const g = v?.games.find((x) => x.game_id === gid);
                const failed = s.errors.get(gid);
                return (
                  <section className="gslip-game" key={gid} aria-label={`${teams.away} at ${teams.home}`}>
                    <h3>
                      {teams.away} at {teams.home}
                      {g && g.idx.length > 1 && Number.isFinite(g.v.lift) && (
                        <span className="hint">
                          {" "}
                          · together ×{g.v.lift.toFixed(2)}
                          {g.v.lift > 1.03 ? ", they help each other" : g.v.lift < 0.97 ? ", they work against each other" : ""}
                        </span>
                      )}
                    </h3>
                    {failed && <p className="error">{failed}</p>}
                    <ul className="slip-legs">
                      {idx.map((i) => {
                        const l = legs[i];
                        return (
                          <li className="slip-leg" key={thingKey(l)}>
                            <span className="what">{legLabel(l, teams)}</span>
                            <button type="button" className={`remove ${controls.removeAction}`} aria-label={`Remove ${legLabel(l, teams)}`} onClick={() => s.remove(i)}>
                              Remove
                            </button>
                            <span className={controls.quoteSummary}>{l.book && l.priceText ? `${l.book} · ${l.priceText}` : l.priceText ? `${l.priceText} · unverified reference` : 'Research selection · no current book price'}{l.book && l.quoted_at ? ` · ${quoteTime(l.quoted_at)}` : ''}</span>
                            {!s.retained && !s.started(gid) && !s.invalidated?.[gid] && <details className={controls.selectionEdit}>
                              <summary>Edit selection</summary>
                              <span className="meta">
                              {l.line != null && (
                                <span className="stepper" role="group" aria-label="Line">
                                  <button
                                    type="button"
                                    aria-label="Lower the line"
                                    onClick={() => s.update(i, { line: (l.line ?? 0) - (l.market === "player" ? 1 : 0.5) })}
                                  >
                                    −
                                  </button>
                                  <output>{l.market === "spread" ? fmtLine(l.line, true) : fmtLine(l.line)}</output>
                                  <button
                                    type="button"
                                    aria-label="Raise the line"
                                    onClick={() => s.update(i, { line: (l.line ?? 0) + (l.market === "player" ? 1 : 0.5) })}
                                  >
                                    +
                                  </button>
                                </span>
                              )}
                              <button type="button" className="chip" onClick={() => s.update(i, flip(l))}>
                                {flipLabel(l, teams)}
                              </button>
                              <label>
                                <span className="visually-hidden">Reference price for this leg (unverified)</span>
                                <input
                                  className="mini-odds"
                                  inputMode="text"
                                  placeholder="odds"
                                  value={l.priceText}
                                  onChange={(e) => s.update(i, { priceText: e.target.value })}
                                />
                              </label>
                              {l.moved && (
                                <span className="hint warn-text">
                                  {l.moved.to
                                    ? `moved from ${l.moved.from}${l.moved.book && l.moved.book !== l.book ? ` at ${l.moved.book}` : ""}`
                                    : `${l.moved.book ?? "The book"}'s ${l.moved.from} isn't on the latest run`}
                                </span>
                              )}
                              {v && Number.isFinite(v.legFair[i]) && (
                                <span>
                                  {legs.length === 1 && v.quoteEligible[i] ? "Blended" : "Model"} wins {pct(v.legFair[i], 1)}
                                  {Math.abs(v.legFair[i] / Math.max(1e-9, 1 - v.legPush[i]) - v.legModel[i]) >= 0.02 && (
                                    <span className="hint"> (model {pct(v.legModel[i], 1)})</span>
                                  )}
                                </span>
                              )}
                              </span>
                            </details>}
                            {!!s.picks.get(gid)?.length && !s.retained && <details className="slip-comparison">
                              <summary>Compare odds</summary>
                              <MarketComparison picks={s.picks.get(gid) ?? []} market={l} now={s.now} run={s.packRun}
                                disabled={s.started(gid) || !!failed || !!s.invalidated?.[gid]} onSelect={p => s.addQuote(p, teams)}/>
                            </details>}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}

              {priced && !priced.ok ? <p className="note" role="status">{priced.error}</p>
                : v ? <><TicketAnalysis price={v} /><Provenance s={s} /></>
                : <p className="note" role="status">Loading simulated games…</p>}

            </>
          )}
        </div>
      )}
    </aside>
  );
}

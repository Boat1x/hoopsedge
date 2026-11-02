"use client";

import { useEffect, useMemo, useState, useTransition } from "react";

import { logBet } from "@/app/actions";
import { Led } from "@/components/Led";
import { useSlip } from "@/components/SlipProvider";
import { VenueLinks } from "@/components/VenueLinks";
import { american, line as fmtLine, money, pct, signedPct } from "@/lib/format";
import { legLabel, type Leg } from "@/lib/legs";
import { americanToDecimal, decimalToAmerican, parseOdds, stakeFraction } from "@/lib/odds";
import { priceSlip, ticketEV, thingKey, type SlipLeg, type SlipPrice } from "@/lib/slip";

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
    <div className="provenance">
      <p className={age >= 20 ? "warn" : "hint"}>
        Book prices from {etTime(s.pricesAt)} ({ageText}).{" "}
        {age >= 20
          ? "Prices move: confirm the full ticket at your sportsbook. Typed prices remain unverified."
          : "Check the price at the book before you bet."}
      </p>
      <p className="hint">
        Model {s.modelVersion ?? "unknown"}
        {s.dataThrough ? `, box scores through ${s.dataThrough}` : ""}.
      </p>
    </div>
  );
}

export default function GlobalSlip() {
  const s = useSlip();
  const { legs } = s;
  const [ticketText, setTicketText] = useState("");
  const [stakeText, setStakeText] = useState("");
  const [groupId, setGroupId] = useState(s.groups[0]?.id ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();
  useEffect(() => {
    document.documentElement.classList.toggle("slip-expanded", s.open);
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") s.setOpen(false); };
    window.addEventListener("keydown", close);
    return () => { document.documentElement.classList.remove("slip-expanded"); window.removeEventListener("keydown", close); };
  }, [s.open, s.setOpen]);

  const priced = useMemo((): { ok: true; v: SlipPrice } | { ok: false; error: string } | null => {
    if (legs.length === 0) return null;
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
      return { ok: true, v: priceSlip(legs, s.packs, s.picks, s.weights, s.now) };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }, [legs, s.packs, s.picks, s.errors, s.weights, s.started, s.now, s.invalidated]);

  const v = priced?.ok ? priced.v : null;
  const single = legs.length === 1;
  const ticketPrice = single ? parseOdds(legs[0].priceText) : (parseOdds(ticketText) ?? v?.bookParlay ?? null);
  // fair price and EV count a voided leg the way it's paid: it drops out and the rest pays
  const fair = v?.fairDecimal != null ? decimalToAmerican(v.fairDecimal) : NaN;
  const dec = ticketPrice != null ? americanToDecimal(ticketPrice) : NaN;
  const ev = single && v?.quoteEligible[0] && ticketPrice != null ? ticketEV(v, ticketPrice, legs.length) : null;
  // Kelly sees the voids as their equivalent in refunds, which keeps its EV equal to the one shown
  const pushEq = v && Number.isFinite(dec) ? Math.min(Math.max(0, dec * (v.pPay - v.pHit)), 1 - v.pHit) : 0;
  // the worst price that still clears the floor
  const takeAt = v && v.pPay > 0 ? decimalToAmerican((1 + s.minEdge) / v.pPay) : NaN;
  const floorPct = `${Math.round(s.minEdge * 100)}%`;
  const frac = 0; // No stake advice without validated decision-time calibration.
  const suggested = Math.floor(frac * s.bankroll);
  const games = useMemo(() => {
    const order: string[] = [];
    for (const l of legs) if (!order.includes(l.game_id)) order.push(l.game_id);
    return order;
  }, [legs]);

  function submit() {
    setMsg(null);
    const stake = Number(stakeText.replace(/[$,\s]/g, ""));
    if (!v) return setMsg({ ok: false, text: "The complete ticket must load before logging." });
    if (ticketPrice == null) return setMsg({ ok: false, text: "Enter the price your book is giving you first." });
    if (!(stake > 0)) return setMsg({ ok: false, text: "Enter how much you're staking." });
    startTransition(async () => {
      const res = await logBet({
        slate_date: s.date,
        legs: legs.map(({ priceText, pickId, teams, ...l }) => ({ ...l, price: parseOdds(priceText) })),
        price: Math.round(ticketPrice),
        stake,
        group_id: groupId || null,
        p_fair: v?.pHit ?? null,
        pick_id: single ? legs[0].pickId : null,
        description: slipDescription(legs),
      });
      setMsg(res.ok ? { ok: true, text: res.message ?? "Logged." } : { ok: false, text: res.error });
      if (res.ok) setStakeText("");
    });
  }

  if (legs.length === 0 && !s.open) return null;

  const summary =
    legs.length === 0
      ? "Slip is empty"
      : `${legs.length} ${legs.length === 1 ? "leg" : "legs"}${
          v ? ` · hits ${pct(v.pHit, 1)} · fair ${american(fair)}` : priced && !priced.ok ? " · can't price" : ""
        }`;

  return (
    <aside className={`gslip${s.open ? " open" : ""}`} aria-label="Bet slip">
      <button type="button" className="gslip-bar" aria-expanded={s.open} onClick={() => s.setOpen(!s.open)}>
        <span className="gslip-title">Slip</span>
        <span className="gslip-sum">{summary}</span>
        <span className="gslip-act" aria-hidden="true">
          {s.open ? "Close" : "Open"}
        </span>
      </button>
      {s.open && (
        <div className="gslip-body">
          {legs.length === 0 ? (
            <p className="note">
              Tap Over, Under or a side anywhere in the app to add it here. Legs from the same game are priced together
              from that game&rsquo;s simulations; legs from different games multiply.
            </p>
          ) : (
            <>
              <div className="gslip-head">
                <span className="hint">
                  {games.length === 1 ? "One game" : `${games.length} games`}
                  {v && v.sameGameGroups > 0 ? ", same-game legs priced together" : ""}
                </span>
                <button type="button" className="remove" onClick={s.clear}>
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
                            <button type="button" className="remove" onClick={() => s.remove(i)}>
                              Remove
                            </button>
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
                                <span className="visually-hidden">Book price for this leg</span>
                                <input
                                  className="mini-odds"
                                  inputMode="text"
                                  placeholder="odds"
                                  value={l.priceText}
                                  onChange={(e) => s.update(i, { priceText: e.target.value })}
                                />
                              </label>
                              {l.book && l.priceText && <span className="hint">{l.book}</span>}
                              {l.moved && (
                                <span className="hint warn-text">
                                  {l.moved.to
                                    ? `moved from ${l.moved.from}${l.moved.book && l.moved.book !== l.book ? ` at ${l.moved.book}` : ""}`
                                    : `${l.moved.book ?? "The book"}'s ${l.moved.from} isn't on the latest run`}
                                </span>
                              )}
                              {v && Number.isFinite(v.legFair[i]) && (
                                <span>
                                  wins {pct(v.legFair[i], 1)}
                                  {Math.abs(v.legFair[i] / Math.max(1e-9, 1 - v.legPush[i]) - v.legModel[i]) >= 0.02 && (
                                    <span className="hint"> (model {pct(v.legModel[i], 1)})</span>
                                  )}
                                </span>
                              )}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}

              <div className="board price-panel" aria-live="polite">
                {priced && !priced.ok ? (
                  <span className="k">{priced.error}</span>
                ) : v ? (
                  <>
                    <div className="big">
                      <span className="k">
                        Model fair odds
                        <br />
                        estimated hit chance {pct(v.pHit, 1)}
                      </span>
                      <Led>{american(fair)}</Led>
                    </div>
                    <div className="line">
                      <span>Model alone, before the market</span>
                      <b>{pct(v.pModel, 1)}</b>
                    </div>
                    {v.pPush > 0.005 && (
                      <div className="line">
                        <span>No loss, but a leg voids or pushes</span>
                        <b>{pct(v.pPush, 1)}</b>
                      </div>
                    )}
                  </>
                ) : (
                  <span className="k">Loading simulated games…</span>
                )}
              </div>

              {v && (
                <div className="ev-box">
                  <label className="field">
                    {single ? "Your book's price" : "Your book's parlay price"}
                    <input
                      inputMode="text"
                      placeholder={single ? "-110" : v.bookParlay != null ? american(v.bookParlay) : "+250"}
                      value={single ? legs[0].priceText : ticketText}
                      onChange={(e) => (single ? s.update(0, { priceText: e.target.value }) : setTicketText(e.target.value))}
                    />
                    {!single && v.bookParlay == null && v.sameGameGroups === 0 && (
                      <span className="hint">
                        Individual leg prices do not establish a ticket quote. Type
                        the parlay price your book shows.
                      </span>
                    )}
                    {!single && v.sameGameGroups > 0 && (
                      <span className="hint">Books price same-game parlays their own way, so type in the price your book shows.</span>
                    )}
                  </label>
                  <p className="hint">{ev != null ? `Estimated return ${signedPct(ev)} per dollar at the exact fresh market quote. ` : single ? "A fresh quote for this exact single market is required for EV; no parlay quote is needed. " : "A verified full-ticket sportsbook quote is required for executable EV. Typed prices are for logging only. "}
                    Live calibration is unvalidated. No recommended stake.</p>
                  {!!v.quoteWarnings.length && <p className="note">Some leg quotes are stale, missing or unverified. Estimated joint probabilities remain available from the model; expired prices are excluded from calculations.</p>}
                  {!v.settlementKnown && <p className="warn">A leg may push or void. Payout and EV require the book&rsquo;s settlement rules or remaining-ticket quotes.</p>}
                  {v.games.length > 1 && <p className="hint">Across-game estimate assumes conditional independence. Possible joint chance allowing unknown shared dependence: {v.dependenceBounds.map((p) => pct(p, 1)).join(" to ")}. These are mathematical bounds, not a confidence interval.</p>}
                  <Provenance s={s} />

                  <VenueLinks legs={legs} bookLinks={s.bookLinks} />

                  <div style={{ display: "grid", gridTemplateColumns: s.groups.length > 1 ? "1fr 1fr" : "1fr", gap: 10 }}>
                    <label className="field">
                      Stake ($)
                      <input
                        inputMode="decimal"
                        placeholder={suggested >= 1 ? String(suggested) : "Your stake"}
                        value={stakeText}
                        onChange={(e) => setStakeText(e.target.value)}
                      />
                    </label>
                    {s.groups.length > 1 && (
                      <label className="field">
                        Share with
                        <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                          {s.groups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                          <option value="">Just me</option>
                        </select>
                      </label>
                    )}
                  </div>
                  <button type="button" className="btn" disabled={pending} onClick={submit}>
                    {pending ? "Logging…" : "Log this bet"}
                  </button>
                  <p className="hint">Logging keeps score after you place it; it settles the morning after the games.</p>
                  {msg && <p className={msg.ok ? "ok" : "error"}>{msg.text}</p>}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </aside>
  );
}

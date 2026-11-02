"use client";

import { useState } from "react";

import { american } from "@/lib/format";
import { safeBookLink } from "@/lib/market";
import { legLabel, type Leg } from "@/lib/legs";
import type { SlipLeg } from "@/lib/slip";
import type { BookLinks } from "@/lib/types";
import { VENUES } from "@/lib/venues";

const NO_TEAMS = { home: "Home", away: "Away" };

/** The key ESPN's DraftKings links use for a leg, or null for markets without a direct link. */
export function linkKey(l: Leg): string | null {
  if (l.market === "moneyline") return `moneyline:${l.selection}`;
  if ((l.market === "spread" || l.market === "total") && l.line != null) return `${l.market}:${l.selection}:${l.line}`;
  return null;
}

/**
 * Where to place the slip. DraftKings game lines open with the leg already in
 * DraftKings' bet slip; props open the game's DraftKings page. Other venues
 * open their NBA board. The bet is always confirmed at the venue.
 */
export function VenueLinks({ legs, bookLinks }: { legs: SlipLeg[]; bookLinks: Record<string, BookLinks> }) {
  const [copied, setCopied] = useState(false);
  const text = legs
    .map((l) => {
      const t = l.teams ?? NO_TEAMS;
      const price = l.priceText ? ` (${l.priceText})` : l.price != null ? ` (${american(l.price)})` : "";
      return `${t.away} at ${t.home}: ${legLabel(l, t)}${price}`;
    })
    .join("\n");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const dk = legs.map((l) => {
    const g = bookLinks[l.game_id];
    const k = linkKey(l);
    const direct = safeBookLink(g && k ? g.legs[k] : undefined);
    return { leg: l, url: direct ?? safeBookLink(g?.event), direct: Boolean(direct) };
  });
  const props = legs.some((l) => l.market === "player");

  return (
    <div className="venues">
      <div className="venues-head">
        <strong>Confirm at the sportsbook</strong>
        <button type="button" className="btn small quiet" onClick={copy}>
          {copied ? "Copied" : "Copy the legs"}
        </button>
      </div>
      {dk.some((d) => d.url) && (
        <ul className="dk-legs">
          {dk.map(({ leg, url, direct }, i) => (
            <li key={i}>
              <span>{legLabel(leg, leg.teams ?? NO_TEAMS)}</span>
              {url ? (
                <a className="btn small quiet" href={url} target="_blank" rel="noopener noreferrer">
                  {direct ? "Review leg at DraftKings" : "Open game at DraftKings"}
                </a>
              ) : (
                <span className="hint">not at DraftKings</span>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="venue-row">
        {VENUES.filter((v) => v.id !== "draftkings" || !dk.some((d) => d.url))
          .filter((v) => !props || v.props)
          .map((v) => (
            <a key={v.id} className="venue" href={v.url(legs)} target="_blank" rel="noopener noreferrer">
              <span>{v.name}</span>
              <span className="hint">{v.note}</span>
            </a>
          ))}
      </div>
      <p className="hint">
        Adding a leg here saves it to your HoopsEdge slip. Links open the venue in a new tab, where you can
        sign in and review the exact markets, full-ticket price and settlement rules. Confirm any bet manually
        at the venue after checking its current price.
      </p>
    </div>
  );
}

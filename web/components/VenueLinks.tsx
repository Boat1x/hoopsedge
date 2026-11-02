"use client";

import { useState } from "react";

import { american } from "@/lib/format";
import { legLabel } from "@/lib/legs";
import type { SlipLeg } from "@/lib/slip";
import { VENUES } from "@/lib/venues";

const NO_TEAMS = { home: "Home", away: "Away" };

/** Where to place the slip: opens each venue's NBA page in a new tab; the bet is confirmed there. */
export function VenueLinks({ legs }: { legs: SlipLeg[] }) {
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

  const props = legs.some((l) => l.market === "player");
  return (
    <div className="venues">
      <div className="venues-head">
        <strong>Place it</strong>
        <button type="button" className="btn small quiet" onClick={copy}>
          {copied ? "Copied" : "Copy the legs"}
        </button>
      </div>
      <div className="venue-row">
        {VENUES.filter((v) => !props || v.props).map((v) => (
          <a key={v.id} className="venue" href={v.url(legs)} target="_blank" rel="noopener noreferrer">
            <span>{v.name}</span>
            <span className="hint">{v.note}</span>
          </a>
        ))}
      </div>
      <p className="hint">
        Each opens in a new tab, signed in as you; you confirm the bet there. Prices move, so check the price against the
        fair price above before you confirm.
      </p>
    </div>
  );
}

import type { SlipLeg } from "./slip";

// Where a slip can be placed. Each entry opens the venue's NBA board in a new
// tab, where the bettor confirms. (DraftKings game lines get direct bet-slip
// links from ESPN's feed; see VenueLinks.) Sportsbooks such as DraftKings and
// FanDuel offer no public API for placing a customer's bets, and their terms
// bar automated access. Exchanges are different: Kalshi and Polymarket US
// document order APIs that trade with the account holder's own API keys.
// Kalshi also lists NBA player props as threshold contracts ("25+ points") and
// prices same-ticket combos by request for quote, which would give a real,
// executable parlay price. None of that is built yet. `props`: whether to show the venue for a slip with player
// props. Polymarket's US exchange is polymarket.us (polymarket.com blocks US
// users); Kalshi and Novig face state challenges, so availability varies.
export interface Venue {
  id: string;
  name: string;
  note: string;
  props: boolean;
  url: (legs: SlipLeg[]) => string;
}

export const VENUES: Venue[] = [
  {
    id: "draftkings",
    name: "DraftKings",
    note: "prices shown here",
    props: true,
    url: () => "https://sportsbook.draftkings.com/leagues/basketball/nba",
  },
  {
    id: "fanduel",
    name: "FanDuel",
    note: "sportsbook",
    props: true,
    url: () => "https://sportsbook.fanduel.com/navigation/nba",
  },
  {
    id: "novig",
    name: "Novig",
    note: "exchange",
    props: true,
    url: () => "https://novig.com",
  },
  {
    id: "kalshi",
    name: "Kalshi",
    note: "prediction market",
    props: true,
    url: () => "https://kalshi.com/markets/kxnbagame",
  },
  {
    id: "polymarket",
    name: "Polymarket",
    note: "prediction market",
    props: true,
    url: () => "https://polymarket.us/sports/nba",
  },
];

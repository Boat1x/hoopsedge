import type { SlipLeg } from "./slip";

// Where a slip can be placed. No venue lets an outside app place a bet for you,
// so each entry opens the venue's NBA board in a new tab, where the bettor
// confirms. `props`: the venue offers player props (exchanges and prediction
// markets mostly list game results).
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
    url: () => "https://novig.us",
  },
  {
    id: "kalshi",
    name: "Kalshi",
    note: "prediction market",
    props: false,
    url: () => "https://kalshi.com/sports/basketball",
  },
  {
    id: "polymarket",
    name: "Polymarket",
    note: "prediction market",
    props: false,
    url: () => "https://polymarket.com/sports/nba/games",
  },
];

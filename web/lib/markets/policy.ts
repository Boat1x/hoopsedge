export const SPORTS = {NBA:'basketball_nba',NHL:'icehockey_nhl',UFC:'mma_mixed_martial_arts'} as const;
export const WATCH_BOOKS = [
  ['draftkings','DraftKings'],['fanduel','FanDuel'],['betmgm','BetMGM'],['williamhill_us','Caesars'],
  ['betrivers','BetRivers'],['fanatics','Fanatics'],['hardrockbet','Hard Rock Bet'],
  ['ballybet','Bally Bet'],['betparx','betPARX'],['bovada','Bovada'],
] as const;
// Reference designation is a research assumption, not proof of informed bets.
export const REFERENCE_BOOKS = new Set(['pinnacle','betonlineag']);
export const bookFamily = (book:string) => book.startsWith('hardrockbet')?'hardrockbet':book==='lowvig'?'betonlineag':book;
export const WATCH_POLICY = {
  version:'ufc-market-watch-v1', quoteMaxAgeMs:120_000, recordedQuoteMaxAgeMs:1200_000,
  movementWindowMs:900_000, minimumMove:.01, minimumEdge:.02,
  maxReferenceDisagreement:.03,
} as const;

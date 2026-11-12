import type {Sport} from '../quant/types';
export type {Sport};
export type Market = 'h2h' | 'spreads' | 'totals';
export interface Snapshot {
  id:string; sport:Sport; receivedAt:string; events:unknown;
  ufcStarts?:Record<string,string>;
}
export interface Quote {
  contract:string; eventId:string; event:string; sport:Sport; startsAt:string;
  market:Market; selection:string; line:number|null; bookKey:string; book:string;
  price:number; decimal:number; probability:number; quotedAt:string; observedAt:string; snapshotId:string;
}
export interface BookOffer extends Quote {
  fresh:boolean;
  firstPrice:number; change:number|null; history:Pick<Quote,'price'|'probability'|'quotedAt'|'observedAt'|'snapshotId'>[];
  previousLine:number|null;
  consensus:number|null; edge:number|null; referenceProbability:number|null; referenceEdge:number|null;
}
export interface MarketRow {
  id:string; sport:Sport; event:string; startsAt:string; market:Market; selection:string; line:number|null;
  offers:BookOffer[]; best:BookOffer; movedBooks:number; signal:'Reference move'|'Broad move'|'Price gap'|null;
  signalExpiresAt:string|null;
}
export interface MarketBoard {
  asOf:string; rows:MarketRow[]; warnings:string[]; demo:boolean;
  collection:{activeUntil:string;baselineHours:number;intervalMinutes:number;nearStartMinutes:number;dailyCredits:number};
  latest:Partial<Record<Sport,string>>;
}

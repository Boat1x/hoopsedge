export type Sport='NBA'|'NHL'|'UFC';
export interface Candidate {
 id:string;sport:Sport;eventId:string;event:string;participant:string;label:string;market:string;line:number|null;
 selection:string;stat?:string|null;book:string|null;price:number|null;quotedAt:string|null;startsAt:string|null;
 modelVersion:string;predictionId:string;asOf:string;pModel:number|null;pPush:number;pMarket:number|null;
 participantId?:string;ufcQuality?:{minimumPriorBouts:number;unusualInputs:number};
 modelStability?:{range:[number,number];meaning:string};shadowForecast?:{modelVersion:string;pModel:number};samplingInterval:[number,number]|null;passReasons:string[];source:string;pickId?:number;modelContext?:string;
}
export interface DeskData {sport:Sport;asOf:string;candidates:Candidate[];warnings:string[];publisher:Record<string,unknown>|null;performance:Record<string,unknown>|null;totalCandidates:number}

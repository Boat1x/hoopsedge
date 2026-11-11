export type Grade='won'|'lost'|'void'|'pending';
export interface PersonalPick {event:string;eventName:string;date:string;pick:{fightId:string;athleteId:string;opponentId:string;fighter:string;opponent:string;method:string|null;round:number|null;lock:boolean};grade:{winner:Grade;method:Grade|null;round:Grade|null};odds:{pick:number|null;close?:number|null};pickedAt:string;cutoff:string}
export interface ReviewTicket {id:string;createdAt:string;ticket:{event:string;category:string;legs:{fightId:string;athleteId:string;label:string;market:string;decimal:number}[]};snapshot?:{completed?:boolean;startTime?:string;date?:string;fights:{id:string;startTime?:string;completed?:boolean;fighters:{id:string}[];result?:{winnerId?:string;kind?:string;method?:string;round?:number}|null}[]}|null}
export interface ReviewHistory {records:PersonalPick[];tickets:ReviewTicket[]}
export type Mistake='winner'|'method'|'round';
export function mistake(r:PersonalPick):Mistake|null{
 if(r.grade.winner==='lost')return 'winner';
 if(r.grade.winner!=='won')return null;
 if(r.pick.method&&r.grade.method==='lost')return 'method';
 if(r.pick.round&&r.grade.method==='won'&&r.grade.round==='lost')return 'round';
 return null;
}
const decided=(g:Grade)=>g==='won'||g==='lost';
export function ticketLegGrade(t:ReviewTicket,l:ReviewTicket['ticket']['legs'][number]):Grade{
 const f=t.snapshot?.fights.find(f=>f.id===l.fightId),cutoff=f?.startTime||t.snapshot?.startTime||t.snapshot?.date;
 // Saved after start or without a verified timestamp? Do not turn hindsight plans into a performance record.
 if(!f||!cutoff||!Number.isFinite(Date.parse(cutoff))||!Number.isFinite(Date.parse(t.createdAt))||Date.parse(t.createdAt)>=Date.parse(cutoff))return 'pending';
 if(!f.fighters.some(a=>a.id===l.athleteId))return 'void';
 if(!f.completed||!f.result)return 'pending';
 const r=f.result;if(['draw','no_contest'].includes(r.kind??''))return 'void';
 if(!r.winnerId)return 'pending';
 const market=l.market.trim(),prop=market.match(/^By (KO \/ TKO|Submission|Decision)(?: (?:· )?Round ([1-5]))?$/);
 if(market!=='Moneyline'&&!prop)return 'pending';
 if(r.winnerId!==l.athleteId)return 'lost';
 if(!prop)return 'won';
 if(!r.method)return 'pending';if(prop[1]!==r.method)return 'lost';
 return prop[2]?r.round==null?'pending':Number(prop[2])===r.round?'won':'lost':'won';
}
export function personalReview(history:ReviewHistory){
 // The endpoint supplies the full private ledger. Deduplicate identities, never public shares.
 const records=[...new Map(history.records.map(r=>[r.event+':'+r.pick.fightId,r])).values()],settled=records.filter(r=>decided(r.grade.winner));
 const mistakes:{key:Mistake;label:string;count:number}[]=[{key:'winner',label:'Picked the wrong winner',count:0},{key:'method',label:'Right winner, wrong finish',count:0},{key:'round',label:'Right winner and finish, wrong round',count:0}];
 for(const r of records){const m=mistake(r);if(m)mistakes.find(x=>x.key===m)!.count++;}
 const categories=[['Favorites',settled.filter(r=>r.odds.pick!=null&&r.odds.pick<=-100)],['Underdogs',settled.filter(r=>r.odds.pick!=null&&r.odds.pick>=100)],['Your starred picks',settled.filter(r=>r.pick.lock)],['Finish-method picks',settled.filter(r=>r.pick.method)],['Exact-round picks',settled.filter(r=>r.pick.round)]] as const;
 const patterns=categories.map(([label,rows])=>{const won=rows.filter(r=>r.grade.winner==='won').length;return {label,n:rows.length,won,lost:rows.length-won,winRate:rows.length?won/rows.length:null,sufficient:rows.length>=10}});
 const ticketRows=[...new Map(history.tickets.map(t=>[t.id,t])).values()].map(t=>{const grades=t.ticket.legs.map(l=>ticketLegGrade(t,l)),lost=grades.filter(g=>g==='lost').length,unknown=grades.includes('pending');return {id:t.id,legs:t.ticket.legs,grades,size:t.ticket.legs.length,status:lost?'lost':unknown?'pending':grades.every(g=>g==='void')?'void':'won',soleMiss:lost===1&&!unknown?t.ticket.legs[grades.indexOf('lost')]:null,event:t.ticket.event,category:t.ticket.category}});
 const lengths=[2,3,4,5].map(size=>{const rows=ticketRows.filter(t=>size===5?t.size>=5:t.size===size);return {label:size===5?'5+ legs':`${size} legs`,saved:rows.length,won:rows.filter(t=>t.status==='won').length,lost:rows.filter(t=>t.status==='lost').length,pending:rows.filter(t=>t.status==='pending').length}});
 const repeats=new Map<string,{fighter:string;event:string;fightId:string;athleteId:string;tickets:number;lostTickets:number;soleMisses:number}>();
 for(const t of ticketRows)for(const l of t.legs){const key=[t.event,l.fightId,l.athleteId].join(':');const row=repeats.get(key)??{fighter:l.label,event:t.event,fightId:l.fightId,athleteId:l.athleteId,tickets:0,lostTickets:0,soleMisses:0};row.tickets++;if(t.grades[t.legs.indexOf(l)]==='lost')row.lostTickets++;if(t.soleMiss===l)row.soleMisses++;repeats.set(key,row);}
 const advice:string[]=[];
 const methodMiss=mistakes.find(m=>m.key==='method')!.count,roundMiss=mistakes.find(m=>m.key==='round')!.count;
 if(methodMiss)advice.push(`${methodMiss} picks had the right winner but the wrong finish. Compare a winner-only version before adding a finish requirement.`);
 if(roundMiss)advice.push(`${roundMiss} picks had the winner and finish right but missed the round. That extra condition is a separate source of misses.`);
 const long=ticketRows.filter(t=>t.size>=5).length;if(long)advice.push(`${long} of your ${ticketRows.length} saved parlays have five or more legs. Check whether extra selections add value or just more ways for a ticket to fail.`);
 const repeated=[...repeats.values()].filter(r=>r.tickets>1).sort((a,b)=>b.tickets-a.tickets);if(repeated.length)advice.push(`${repeated[0].fighter} appears in ${repeated[0].tickets} saved tickets on the same card. Those tickets share that outcome; they are not separate chances.`);
 return {coverage:{predictions:records.length,settled:settled.length,pending:records.filter(r=>r.grade.winner==='pending').length,tickets:ticketRows.length,unresolvedTickets:ticketRows.filter(t=>t.status==='pending').length,actualWagers:0},mistakes,patterns,lengths,ticketStyles:[{label:'Winner-only',count:ticketRows.filter(t=>t.legs.every(l=>l.market==='Moneyline')).length},{label:'Includes finish, round or other props',count:ticketRows.filter(t=>t.legs.some(l=>l.market!=='Moneyline')).length}],repeated,advice,smallSample:settled.length<10,limits:['Saved predictions and parlay plans only; sportsbook wagers and cash profit are not connected.','A losing result alone does not prove the original decision was poor. Categories describe outcomes, not causes.','A sole miss means one losing leg with every other leg resolved; it does not establish that removing it would have made the same wager available.']};
}

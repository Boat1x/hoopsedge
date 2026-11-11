/** Browser-only CSV review. Raw account files are never sent to a server. */
export interface UploadedLeg {ticketId:string;event:string;selection:string;market:string;odds:number;stake:number;currency:string;placedAt:string;ticketResult:'won'|'lost'|'pending'|'void'|'push';legResult:'won'|'lost'|'pending'|'void'|'push';returned:number|null}
const required=['ticket_id','event','selection','market','odds','stake','currency','placed_at','ticket_result','leg_result'];
export const betUploadTemplate=required.concat('amount_returned').join(',')+'\nexample-1,UFC Example,Fighter A,Moneyline,+120,10,USD,2026-11-01T18:00:00Z,pending,pending,\n';
export function csvRows(text:string):string[][]{
 const rows:string[][]=[];let row:string[]=[],value='',quoted=false,endedQuote=false;
 for(let i=0;i<text.length;i++){const c=text[i];
  if(quoted){if(c==='"'&&text[i+1]==='"'){value+='"';i++}else if(c==='"'){quoted=false;endedQuote=true}else value+=c;continue}
  if(c==='"'){if(value||endedQuote)throw Error('Unexpected quote in CSV.');quoted=true;continue}
  if(c===','||c==='\n'||c==='\r'){row.push(value.trim());value='';endedQuote=false;if(c!==','){if(c==='\r'&&text[i+1]==='\n')i++;if(row.some(Boolean))rows.push(row);row=[];if(rows.length>10001)throw Error('Use a file with at most 10,000 rows.')}continue}
  if(endedQuote&&!/\s/.test(c))throw Error('Unexpected text after a quoted CSV value.');value+=c;
 }
 if(quoted)throw Error('The CSV has an unfinished quoted value.');if(value||row.length){row.push(value.trim());if(row.some(Boolean))rows.push(row)}if(rows.length>10001)throw Error('Use a file with at most 10,000 rows.');return rows;
}
export function parseBetUpload(text:string):UploadedLeg[]{
 if(new TextEncoder().encode(text).length>2_000_000)throw Error('Use a CSV file smaller than 2 MB.');
 const rows=csvRows(text.replace(/^\uFEFF/,'')),header=rows.shift()?.map(h=>h.toLowerCase())??[];
 if(new Set(header).size!==header.length||required.some(h=>!header.includes(h)))throw Error('Use the sample CSV column names. Each row represents one ticket leg.');
 const seen=new Set<string>(),out:UploadedLeg[]=[];const statuses=['won','lost','pending','void','push'];
 for(const [index,cells] of rows.entries()){
  if(cells.length!==header.length)throw Error(`Row ${index+2} has the wrong number of columns.`);
  const r=Object.fromEntries(header.map((h,i)=>[h,cells[i]])),price=Number(r.odds),stake=Number(r.stake),returned=r.amount_returned?Number(r.amount_returned):null;
  if(!r.ticket_id||r.ticket_id.length>120||!r.event||!r.selection||!r.market||r.selection.length>200||r.event.length>200||!r.stake||!r.odds||!Number.isFinite(stake)||stake<0||stake>1e8||!Number.isFinite(price)||Math.abs(price)<100||Math.abs(price)>100000||!Number.isFinite(Date.parse(r.placed_at))||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(r.placed_at)||!statuses.includes(r.ticket_result)||!statuses.includes(r.leg_result)||!/^[A-Z]{3}$/.test(r.currency)||returned!=null&&(!Number.isFinite(returned)||returned<0||returned>1e12))throw Error(`Row ${index+2} has missing or invalid bet details.`);
  const key=JSON.stringify([r.ticket_id,r.event,r.selection,r.market]);if(seen.has(key))throw Error(`Row ${index+2} repeats a ticket leg.`);seen.add(key);
  out.push({ticketId:r.ticket_id,event:r.event,selection:r.selection,market:r.market,odds:price,stake,currency:r.currency,placedAt:r.placed_at,ticketResult:r.ticket_result as UploadedLeg['ticketResult'],legResult:r.leg_result as UploadedLeg['legResult'],returned});
 }
 if(!out.length)throw Error('This CSV has no bet rows.');
 const groups=groupTickets(out);if(groups.size>1000)throw Error('Review at most 1,000 tickets per upload.');
 for(const legs of groups.values()){
  if(legs.length>20)throw Error('A ticket cannot have more than 20 legs.');const first=legs[0];
  if(first.ticketResult==='won'&&legs.some(l=>['lost','pending'].includes(l.legResult)))throw Error(`Ticket ${first.ticketId} has conflicting ticket and leg results.`);
  if(first.ticketResult==='lost'&&legs.every(l=>l.legResult!=='pending')&&!legs.some(l=>l.legResult==='lost'))throw Error(`Ticket ${first.ticketId} is lost but has no losing leg.`);
  if(legs.some(l=>l.stake!==first.stake||l.currency!==first.currency||l.ticketResult!==first.ticketResult||l.returned!==first.returned||l.placedAt!==first.placedAt))throw Error(`Ticket ${first.ticketId} has conflicting stake, currency, date or result fields.`);
 }
 return out;
}
function groupTickets(legs:UploadedLeg[]){const groups=new Map<string,UploadedLeg[]>();for(const l of legs)groups.set(l.ticketId,[...(groups.get(l.ticketId)??[]),l]);return groups}
export function uploadedBetReview(legs:UploadedLeg[]){
 const tickets=[...groupTickets(legs).values()],currencies=[...new Set(legs.map(l=>l.currency))];
 const accounting=currencies.map(currency=>{const rows=tickets.map(ls=>ls[0]).filter(l=>l.currency===currency&&l.ticketResult!=='pending'),stake=rows.reduce((s,l)=>s+l.stake,0),known=rows.every(l=>l.returned!=null);return {currency,settled:rows.length,stake,profit:known?rows.reduce((s,l)=>s+l.returned!-l.stake,0):null,returnsMissing:rows.filter(l=>l.returned==null).length}});
 const lengths=[1,2,3,4,5].map(n=>{const rows=tickets.filter(ls=>n===5?ls.length>=5:ls.length===n);return {label:n===5?'5+ legs':n===1?'Single':' '+n+' legs',n:rows.length,won:rows.filter(ls=>ls[0].ticketResult==='won').length,lost:rows.filter(ls=>ls[0].ticketResult==='lost').length}}).filter(r=>r.n);
 const repeated=new Map<string,{selection:string;event:string;tickets:number;lostLegs:number;soleMisses:number}>();
 for(const ls of tickets){const losses=ls.filter(l=>l.legResult==='lost'),complete=ls.every(l=>l.legResult!=='pending');for(const l of ls){const key=JSON.stringify([l.event,l.selection]),r=repeated.get(key)??{selection:l.selection,event:l.event,tickets:0,lostLegs:0,soleMisses:0};r.tickets++;if(l.legResult==='lost')r.lostLegs++;if(complete&&losses.length===1&&losses[0]===l)r.soleMisses++;repeated.set(key,r)}}
 return {tickets:tickets.length,legs:legs.length,accounting,lengths,repeated:[...repeated.values()].filter(r=>r.tickets>1).sort((a,b)=>b.tickets-a.tickets),source:'User-uploaded CSV; results have not been verified with a sportsbook.'};
}

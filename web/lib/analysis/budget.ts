/** Instance-local burst guard and concurrency bound. Provider quotas remain the
 * cross-instance backstop; this is deliberately not advertised as a global quota. */
const recent = new Map<string,number[]>();
let active = 0;
export async function boundedAnalysis<T>(userId: string, run:()=>Promise<T>): Promise<T> {
  const now=Date.now();
  for(const [key,rows] of recent) if(!rows.some(t=>t>now-60_000)) recent.delete(key);
  const times=(recent.get(userId)??[]).filter(t=>t>now-60_000);
  if(times.length>=8||active>=12||recent.size>=2000) throw new Error('Analysis is busy. Try again in a minute.');
  recent.set(userId,[...times,now]);active++;
  try{return await run()}finally{active--}
}

import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {getViewer} from '@/lib/data';
import {DEMO} from '@/lib/env';
import {ufcShell} from '@/lib/ufc/shell';

export const dynamic='force-dynamic';
export async function GET(request:Request) {
  const viewer=await getViewer();
  if(!viewer)return Response.redirect(new URL('/login?next=%2Fufc',request.url),303);
  if(!viewer.groups.length)return Response.redirect(new URL('/you?welcome=1',request.url),303);
  const template=await readFile(path.join(process.cwd(),'lib/ufc/shell.html'),'utf8');
  return new Response(ufcShell(template,viewer.userId,DEMO),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}

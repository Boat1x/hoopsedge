import { sameOrigin } from '@/lib/assistant/http';
import { supabaseServer } from '@/lib/supabase/server';
import { DEMO, SUPABASE_URL, SUPABASE_KEY } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function route(request: Request, context: {params: Promise<{path: string[]}>}) {
  const {path} = await context.params;
  const url = new URL(request.url);
  if (!['GET','HEAD'].includes(request.method) && !sameOrigin(request)) {
    return Response.json({error:'Open this action from Slide.'},{status:403});
  }
  if (path.some(p => !/^[a-zA-Z0-9_-]+$/.test(p))) return Response.json({error:'Not found.'},{status:404});
  if (DEMO) {
    const { demoUfcResponse } = await import('@/lib/ufc/demo');
    return demoUfcResponse(path.join('/'), request);
  }
  const sb = await supabaseServer();
  const {data:{user},error} = await sb.auth.getUser();
  if (error || !user) return Response.json({error:'Sign in to Slide to continue.'},{status:401});
  const {data:{session}} = await sb.auth.getSession();
  if (!session) return Response.json({error:'Sign in to Slide to continue.'},{status:401});
  const body = !['GET','HEAD'].includes(request.method) ? await request.arrayBuffer() : undefined;
  if (body && body.byteLength > 48000) return Response.json({error:'Request too large.'},{status:413});
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/ufc-api/${path.join('/')}${url.search}`, {
      method:request.method,
      headers:{Authorization:`Bearer ${session.access_token}`,apikey:SUPABASE_KEY,...(body?{'Content-Type':'application/json'}:{})},
      body,cache:'no-store',signal:AbortSignal.timeout(55000),redirect:'error',
    });
    const type=res.headers.get('content-type') ?? 'application/json';
    return new Response(await res.arrayBuffer(),{status:res.status,headers:{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  } catch {
    return Response.json({error:'UFC is temporarily unavailable. Your picks on this device are preserved. Try again.'},{status:503});
  }
}
export const GET=route;
export const POST=route;
export const PUT=route;
export const DELETE=route;

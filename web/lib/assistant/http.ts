export const uuid = (s: unknown): s is string =>
  typeof s === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
export async function readBody(
  req: Request,
  limit = 64_000,
): Promise<Record<string, unknown>> {
  if (Number(req.headers.get("content-length")) > limit)
    throw new Error("Request is too large.");
  const reader = req.body?.getReader();
  if (!reader) throw new Error("Missing request.");
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > limit) {
      await reader.cancel();
      throw new Error("Request is too large.");
    }
    chunks.push(value);
  }
  const all = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.length;
  }
  const body = JSON.parse(new TextDecoder().decode(all));
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new Error("Invalid request.");
  return body;
}
export function publicError(e: unknown): { error: string; status: number } {
  const code =
    typeof e === "object" && e && "status" in e ? Number(e.status) : 0;
  const text = e instanceof Error ? e.message : "";
  if (code === 401 || code === 403)
    return {
      status: 503,
      error:
        "The language-model provider rejected the server credentials. The administrator needs to check provider configuration.",
    };
  if (code === 404)
    return {
      status: 503,
      error:
        "The configured language model is unavailable to this server. Check ANTHROPIC_MODEL in the deployment settings.",
    };
  if (code === 429 || /Too many/.test(text))
    return { status: 429, error: "Chat is busy. Try again in a minute." };
  if (/abort|timeout|timed out/i.test(text))
    return {
      status: 504,
      error:
        "This request stopped or timed out. You can retry; no slip changes were made.",
    };
  if (
    /^(Conversation storage|This conversation|The conversation|Could not save|Request ID)/.test(
      text,
    )
  )
    return { status: 409, error: text };
  if (
    /^(The selected game is not|This result is not|A ticket leg is unavailable|A player or stat cannot be verified|Choose one to ten supported legs|Unsupported market or selection|Point spreads are excluded|Conflicting or duplicate legs|This leg has no line)/.test(
      text,
    )
  )
    return { status: 400, error: text };
  if (
    /has no simulations on this slate|simulations are from a different run|New prices were published/.test(
      text,
    )
  )
    return {
      status: 409,
      error:
        "Compatible simulations and market snapshots are unavailable for this ticket. No partial ticket was calculated. Try the recorded game or player projection.",
    };
  return {
    status: 503,
    error:
      "The saved data or calculation could not be loaded. Retry this request; no partial ticket was calculated.",
  };
}

/** Next's internal request URL can use localhost behind a proxy. The Host
 * header is the browser's request authority; never trust a client-supplied
 * forwarded-host value for CSRF checks. */
export function sameOrigin(request: Request): boolean {
  try {
    const raw=request.headers.get('origin');if(!raw)return false;
    const origin=new URL(raw),url=new URL(request.url),host=request.headers.get('host')??url.host;
    return origin.origin===raw && origin.host.toLowerCase()===host.toLowerCase()
      && origin.protocol===url.protocol && ['https:','http:'].includes(origin.protocol);
  } catch {return false}
}

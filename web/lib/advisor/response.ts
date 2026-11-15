import 'server-only';

const STREAM_THRESHOLD = 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;

/** Keep complete market evidence below buffered-function response limits by
 * streaming large JSON bodies. Clients still use the ordinary response.json(). */
export function privateJsonResponse(value: unknown, status = 200): Response {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) throw new TypeError('Response value is not JSON serializable.');
  let bytes: Uint8Array | null = new TextEncoder().encode(serialized);
  const headers = { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/json' };
  if (bytes.byteLength <= STREAM_THRESHOLD) return Response.json(value, { status, headers });

  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!bytes) { controller.close(); return; }
      const end = Math.min(offset + CHUNK_BYTES, bytes.byteLength);
      // Encode before splitting, so a UTF-8 character spanning chunks is intact
      // when the browser incrementally decodes the complete response.
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
      if (offset === bytes.byteLength) { bytes = null; controller.close(); }
    },
    cancel() { bytes = null; },
  }, { highWaterMark: 0 });
  // No Content-Length: the host must transmit the stream, not buffer the body.
  return new Response(body, { status, headers });
}

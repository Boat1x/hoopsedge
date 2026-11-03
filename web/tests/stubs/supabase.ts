// Stands in for npm:@supabase/supabase-js in the ingest function's test: records
// every call, and answers as the test sets in globalThis.__ingestStub.
interface Stub {
  calls: Record<string, unknown>[];
  upload?: { data: unknown; error: { message: string } | null };
}
const st = () => (globalThis as unknown as { __ingestStub: Stub }).__ingestStub;

export function createClient() {
  return {
    rpc: async (name: string, args: unknown) => {
      st().calls.push({ rpc: name, args });
      if (name === "check_ingest_token") return { data: "test-token", error: null };
      if (name === "publish_recorded_analysis") return { data: { run_id: 99 }, error: null };
      return { data: null, error: null };
    },
    storage: {
      from: (bucket: string) => ({
        upload: async (path: string, bytes: Uint8Array) => {
          st().calls.push({ upload: path, bucket, n: bytes.length });
          return st().upload ?? { data: {}, error: null };
        },
      }),
    },
    from: () => ({ delete: () => ({ lt: async () => ({ error: null }) }) }),
  };
}

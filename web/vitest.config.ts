import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: [
      { find: "@", replacement: fileURLToPath(new URL("./", import.meta.url)) },
      // the ingest Edge Function (Deno) imports npm: specifiers; its test swaps in stubs
      { find: /^npm:@supabase\/supabase-js@.*$/, replacement: fileURLToPath(new URL("./tests/stubs/supabase.ts", import.meta.url)) },
      { find: /^npm:jose@.*$/, replacement: fileURLToPath(new URL("./tests/stubs/jose.ts", import.meta.url)) },
    ],
  },
  test: { include: ["tests/**/*.test.{ts,tsx}"], environment: "node" },
});

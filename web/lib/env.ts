export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";

/**
 * Demo mode renders the app from web/fixtures with a pretend signed-in user,
 * for local design work and tests. It can never switch on in a Vercel
 * deployment, whatever the environment says.
 */
export const DEMO = process.env.HOOPSEDGE_DEMO === "1" && !process.env.VERCEL;

if (!DEMO && (!SUPABASE_URL || !SUPABASE_KEY)) {
  console.warn("NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY are not set");
}

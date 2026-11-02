// The project URL and publishable key are public by design (they ship to every
// browser; row-level security does the protecting), so they default to this
// app's project and need no deployment settings. Override them per environment.
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://lzjcijgbukodogmlszrc.supabase.co";
export const SUPABASE_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || "sb_publishable_mEmgvfln47Rz5BcYXvoFog_fRjyTIKH";

/**
 * Demo mode renders the app from web/fixtures with a pretend signed-in user,
 * for local design work and tests. It can never switch on in a Vercel
 * deployment, whatever the environment says.
 */
export const DEMO = process.env.HOOPSEDGE_DEMO === "1" && !process.env.VERCEL;


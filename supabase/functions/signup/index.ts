// hoopsedge signup: invite-only accounts.
//
// A new account needs a code: a group's invite code (the account joins that
// group) or a one-off sign-up code from private.signup_codes. Accounts are
// created already confirmed, so no email is ever sent; the app signs the new
// user in with the password right after.

import { createClient } from "npm:@supabase/supabase-js@2.118.0";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, apikey, x-client-info",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  let b: Record<string, unknown>;
  try {
    b = await req.json();
  } catch {
    return json({ error: "Send the form as JSON." }, 400);
  }
  const code = String(b.code ?? "").trim().toLowerCase();
  const email = String(b.email ?? "").trim().toLowerCase();
  const password = String(b.password ?? "");
  const name = String(b.display_name ?? "").trim();

  if (!/^[0-9a-f]{8,32}$/.test(code)) return json({ error: "Invite codes are 12 letters and digits, like 3f9a0c71d2be." }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json({ error: "Enter a valid email address." }, 400);
  if (password.length < 8 || password.length > 72) return json({ error: "Use a password of 8 to 72 characters." }, 400);
  if (name.length < 1 || name.length > 40) return json({ error: "Your display name needs 1 to 40 characters." }, 400);

  const { data: invite, error: lookupError } = await db.rpc("invite_lookup", { p_code: code });
  if (lookupError) return json({ error: "Couldn't check that code. Try again in a minute." }, 503);
  if (!invite || (invite as unknown[]).length === 0) {
    return json({ error: "That code doesn't match a group or an open invite. Check it with whoever sent it." }, 404);
  }

  const { data: created, error: createError } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: name },
  });
  if (createError || !created?.user) {
    const exists = createError?.code === "email_exists" || /already/i.test(createError?.message ?? "");
    return exists
      ? json({ error: "There's already an account with that email. Sign in, then join with this code in Settings." }, 409)
      : json({ error: `Couldn't create the account: ${createError?.message ?? "unknown error"}` }, 400);
  }

  const { data: admitted, error: admitError } = await db.rpc("admit_member", { p_user: created.user.id, p_code: code });
  if (admitError) {
    await db.auth.admin.deleteUser(created.user.id); // don't leave an account behind that has no way in
    return json({ error: "That code was used up a moment ago. Ask for a new one." }, 409);
  }
  return json({ ok: true, group: admitted });
});

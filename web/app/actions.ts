"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { DEMO, SUPABASE_URL } from "@/lib/env";
import type { Leg, Market } from "@/lib/legs";
import { supabaseServer } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/types";

const DEMO_NOTE: ActionResult = { ok: false, error: "Demo mode doesn't save anything." };

function safeNext(n: string): string {
  return n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/\\") ? n : "/";
}

// ------------------------------------------------------------------ auth

export async function signIn(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (DEMO) redirect("/");
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  const next = safeNext(String(form.get("next") ?? "/"));
  if (!email || !password) return { ok: false, error: "Enter your email and password." };
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) {
    return {
      ok: false,
      error: /invalid login credentials/i.test(error.message)
        ? "That email and password don't match an account."
        : `Couldn't sign in: ${error.message}`,
    };
  }
  redirect(next);
}

export async function signUp(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (DEMO) redirect("/");
  const body = {
    code: String(form.get("code") ?? "").trim(),
    display_name: String(form.get("display_name") ?? "").trim(),
    email: String(form.get("email") ?? "").trim(),
    password: String(form.get("password") ?? ""),
  };
  let res: Response;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    return { ok: false, error: "Couldn't reach the sign-up service. Try again in a minute." };
  }
  const out = (await res.json().catch(() => ({}))) as { error?: string; group?: { group_id: string | null } };
  if (!res.ok) return { ok: false, error: out.error ?? "Couldn't create the account." };
  const sb = await supabaseServer();
  const { error } = await sb.auth.signInWithPassword({ email: body.email, password: body.password });
  if (error) return { ok: false, error: "Your account is ready. Sign in to continue." };
  redirect(out.group?.group_id ? "/" : "/you?welcome=1");
}

export async function signOut(): Promise<void> {
  if (!DEMO) {
    const sb = await supabaseServer();
    await sb.auth.signOut();
  }
  redirect("/login");
}

// ------------------------------------------------------------------ profile and groups

const KELLY_CHOICES = [0.1, 0.125, 0.2, 0.25, 0.33, 0.5];

export async function updateProfile(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (DEMO) return DEMO_NOTE;
  const display_name = String(form.get("display_name") ?? "").trim();
  const bankroll = Number(String(form.get("bankroll") ?? "").replace(/[$,\s]/g, ""));
  const kelly_mult = Number(form.get("kelly_mult"));
  if (display_name.length < 1 || display_name.length > 40) return { ok: false, error: "Your name needs 1 to 40 characters." };
  if (!Number.isFinite(bankroll) || bankroll < 1 || bankroll > 10_000_000) {
    return { ok: false, error: "Bankroll must be a dollar amount between $1 and $10,000,000." };
  }
  if (!KELLY_CHOICES.includes(kelly_mult)) return { ok: false, error: "Pick one of the Kelly fractions listed." };
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) redirect("/login");
  const { error } = await sb
    .from("profiles")
    .update({ display_name, bankroll: Math.round(bankroll * 100) / 100, kelly_mult })
    .eq("user_id", user.id);
  if (error) return { ok: false, error: `Couldn't save: ${error.message}` };
  revalidatePath("/", "layout");
  return { ok: true, message: "Saved." };
}

export async function createGroup(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (DEMO) return DEMO_NOTE;
  const name = String(form.get("name") ?? "").trim();
  if (name.length < 1 || name.length > 60) return { ok: false, error: "Group names need 1 to 60 characters." };
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("create_group", { p_name: name });
  if (error) return { ok: false, error: `Couldn't create the group: ${error.message}` };
  revalidatePath("/", "layout");
  return { ok: true, message: `Created ${data?.name ?? name}. Share its invite code below.` };
}

export async function renameGroup(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (DEMO) return DEMO_NOTE;
  const id = String(form.get("group_id") ?? "");
  const name = String(form.get("name") ?? "").trim();
  if (!/^[0-9a-f-]{36}$/.test(id)) return { ok: false, error: "That group doesn't exist." };
  if (name.length < 1 || name.length > 60) return { ok: false, error: "Group names need 1 to 60 characters." };
  const sb = await supabaseServer();
  const { data, error } = await sb.from("groups").update({ name }).eq("id", id).select("id");
  if (error) return { ok: false, error: `Couldn't rename: ${error.message}` };
  if (!data?.length) return { ok: false, error: "Only the person who runs a group can rename it." };
  revalidatePath("/", "layout");
  return { ok: true, message: "Renamed." };
}

export async function joinGroup(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  if (DEMO) return DEMO_NOTE;
  const code = String(form.get("code") ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{8,32}$/.test(code)) return { ok: false, error: "Invite codes are 12 letters and digits, like 3f9a0c71d2be." };
  const sb = await supabaseServer();
  const { error } = await sb.rpc("join_group", { p_code: code });
  if (error) {
    return {
      ok: false,
      error: /does not match/i.test(error.message) ? "That code doesn't match a group." : `Couldn't join: ${error.message}`,
    };
  }
  revalidatePath("/", "layout");
  return { ok: true, message: "You're in. The board is open to you now." };
}

// ------------------------------------------------------------------ bets

export interface LogBetInput {
  slate_date: string;
  legs: Leg[];
  price: number;
  stake: number;
  group_id: string | null;
  p_fair: number | null;
  pick_id: number | null;
  description: string;
}

// spreads aren't offered anywhere in the app, so they can't be logged either
const MARKETS: Market[] = ["moneyline", "total", "team_total", "player"];

export async function logBet(input: LogBetInput): Promise<ActionResult> {
  if (DEMO) return DEMO_NOTE;
  const { slate_date, legs, price, stake, group_id, p_fair, pick_id, description } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slate_date)) return { ok: false, error: "Bad slate date." };
  if (!Array.isArray(legs) || legs.length < 1 || legs.length > 6) return { ok: false, error: "A bet needs 1 to 6 legs." };
  for (const l of legs) {
    if (!MARKETS.includes(l.market) || typeof l.game_id !== "string" || typeof l.selection !== "string") {
      return { ok: false, error: "One of the legs isn't something we can grade." };
    }
  }
  if (!Number.isInteger(price) || (price > -100 && price < 100) || Math.abs(price) > 100000) {
    return { ok: false, error: "Enter the price you got as American odds, like -110 or +250." };
  }
  if (!Number.isFinite(stake) || stake <= 0 || stake > 1_000_000) return { ok: false, error: "Enter a stake above $0." };
  const desc = description.trim().slice(0, 300);
  const sameGame = new Set(legs.map((l) => l.game_id)).size === 1;
  const kind = legs.length === 1 ? "straight" : sameGame ? "sgp" : "parlay";
  const clean = legs.map((l) => ({
    game_id: l.game_id,
    market: l.market,
    selection: l.selection,
    line: l.line ?? null,
    stat: l.stat ?? null,
    athlete_id: l.athlete_id ?? null,
    player: l.player ?? null,
    price: l.price ?? null,
  }));
  const sb = await supabaseServer();
  const { error } = await sb.from("bets").insert({
    slate_date,
    kind,
    description: desc || "Bet",
    legs: clean,
    price,
    stake: Math.round(stake * 100) / 100,
    p_fair: p_fair == null || !Number.isFinite(p_fair) ? null : Math.round(p_fair * 1e5) / 1e5,
    group_id,
    pick_id: legs.length === 1 ? pick_id : null,
  });
  if (error) return { ok: false, error: `Couldn't log it: ${error.message}` };
  revalidatePath("/bets");
  return { ok: true, message: "Logged. It settles automatically the morning after the game." };
}

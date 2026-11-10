import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEMO } from "../env";
import { supabaseServer } from "../supabase/server";
import type { ChatTurn, ChatResult } from "./agent";
export type StoredTurn = ChatTurn &
  Partial<Pick<ChatResult, "artifacts" | "proposals" | "analysis">> & {
    selectedGameId?: string;
    selectedDate?: string;
  };
export interface Conversation {
  id: string;
  user_id: string;
  group_id: string;
  title: string;
  messages: StoredTurn[];
  revision: number;
  updated_at: string;
}
const demoConversations = new Map<string, Conversation>();
const demoRequests = new Map<
  string,
  { fingerprint: string; created_at: number; result: unknown }
>();
// New migration types are isolated here; the application's generated schema remains untouched.
async function db(): Promise<SupabaseClient> {
  return (await supabaseServer()) as unknown as SupabaseClient;
}
export async function conversations(
  userId: string,
  groups: string[],
  id?: string,
): Promise<Conversation[]> {
  if (DEMO)
    return [...demoConversations.values()].filter(
      (c) =>
        c.user_id === userId &&
        groups.includes(c.group_id) &&
        (!id || c.id === id),
    );
  let query = (await db())
    .from("ask_conversations")
    .select(id ? "*" : "id,user_id,group_id,title,revision,updated_at")
    .eq("user_id", userId)
    .in("group_id", groups)
    .order("updated_at", { ascending: false })
    .limit(30);
  if (id) query = query.eq("id", id);
  const { data, error } = await query;
  if (error)
    throw new Error(
      "Conversation storage is not available. The Ask database migration must be installed.",
    );
  return data as unknown as Conversation[];
}
export async function saveConversation(
  c: Conversation,
  expectedRevision: number,
): Promise<void> {
  if (DEMO) {
    const old = demoConversations.get(c.id);
    if (old && old.revision !== expectedRevision)
      throw new Error(
        "This conversation changed in another tab. Reopen it before sending.",
      );
    demoConversations.set(c.id, c);
    return;
  }
  const sb = await db();
  if (expectedRevision === 0) {
    const { error } = await sb.from("ask_conversations").insert(c);
    if (error)
      throw new Error(
        "The conversation could not be saved. Reopen it before retrying.",
      );
  } else {
    const { data, error } = await sb
      .from("ask_conversations")
      .update(c)
      .eq("id", c.id)
      .eq("user_id", c.user_id)
      .eq("revision", expectedRevision)
      .select("id");
    if (error || !data?.length)
      throw new Error(
        "This conversation changed in another tab. Reopen it before sending.",
      );
  }
}
export async function claimRequest(
  userId: string,
  id: string,
  fingerprint: string,
): Promise<{
  kind: "new" | "pending" | "cached" | "expired";
  result?: unknown;
}> {
  const now = Date.now(),
    key = userId + ":" + id;
  if (DEMO) {
    for (const [k, v] of demoRequests)
      if (now - v.created_at > 3600000) demoRequests.delete(k);
    const old = demoRequests.get(key);
    if (old) {
      if (old.fingerprint !== fingerprint)
        throw new Error("Request ID was reused with different input.");
      return { kind: old.result ? "cached" : "pending", result: old.result };
    }
    if (
      [...demoRequests.keys()].filter((k) => k.startsWith(userId + ":"))
        .length >= 100
    )
      throw new Error("Too many chat requests. Try again later.");
    demoRequests.set(key, { fingerprint, created_at: now, result: null });
    return { kind: "new" };
  }
  const { data, error } = await (
    await db()
  ).rpc("claim_ask_request", { p_request_id: id, p_fingerprint: fingerprint });
  if (error)
    throw new Error(
      /Too many|Request ID/.test(error.message)
        ? error.message
        : "Conversation storage is not available. The Ask database migration must be installed.",
    );
  return data;
}
export async function finishRequest(
  userId: string,
  id: string,
  result: unknown,
) {
  if (DEMO) {
    const entry = demoRequests.get(userId + ":" + id);
    if (entry) entry.result = result;
    return;
  }
  const { error } = await (await db())
    .from("ask_requests")
    .update({ result })
    .eq("user_id", userId)
    .eq("request_id", id);
  if (error)
    throw new Error(
      "Could not save the chat receipt. Reopen the conversation before retrying.",
    );
}

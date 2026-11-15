"use client";

import { useActionState, useState } from "react";

import { createGroup, joinGroup, renameGroup, signIn, signUp, updateProfile } from "@/app/actions";
import type { ActionResult } from "@/lib/types";

function Result({ state }: { state: ActionResult | null }) {
  if (!state) return null;
  return state.ok ? (
    <p className="ok" role="status">
      {state.message}
    </p>
  ) : (
    <p className="error" role="alert">
      {state.error}
    </p>
  );
}

export function SignInForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signIn, null);
  return (
    <form action={action} className="stack">
      <input type="hidden" name="next" value={next} />
      <label className="field">
        Email
        <input type="email" name="email" autoComplete="email" required />
      </label>
      <label className="field">
        Password
        <input type="password" name="password" autoComplete="current-password" required />
      </label>
      <button className="btn" type="submit" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function JoinForm({ code }: { code: string }) {
  const [state, action, pending] = useActionState(signUp, null);
  return (
    <form action={action} className="stack">
      <label className="field">
        Invite code
        <input type="text" name="code" defaultValue={code} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
        <span className="hint">From whoever runs your group. It&rsquo;s 12 letters and digits.</span>
      </label>
      <label className="field">
        Your name in the group
        <input type="text" name="display_name" maxLength={40} autoComplete="nickname" required />
      </label>
      <label className="field">
        Email
        <input type="email" name="email" autoComplete="email" required />
      </label>
      <label className="field">
        Password
        <input type="password" name="password" minLength={8} maxLength={72} autoComplete="new-password" required />
        <span className="hint">At least 8 characters.</span>
      </label>
      <button className="btn" type="submit" disabled={pending}>
        {pending ? "Creating your account…" : "Create account"}
      </button>
      <Result state={state} />
    </form>
  );
}

const KELLY = [
  { v: 0.1, label: "1/10 Kelly (cautious)" },
  { v: 0.125, label: "1/8 Kelly" },
  { v: 0.2, label: "1/5 Kelly" },
  { v: 0.25, label: "1/4 Kelly (the model's default)" },
  { v: 0.33, label: "1/3 Kelly" },
  { v: 0.5, label: "1/2 Kelly (aggressive)" },
];

export function ProfileForm({ name, bankroll, kelly }: { name: string; bankroll: number; kelly: number }) {
  const [state, action, pending] = useActionState(updateProfile, null);
  const nearest = KELLY.reduce((a, b) => (Math.abs(b.v - kelly) < Math.abs(a.v - kelly) ? b : a)).v;
  return (
    <form action={action} className="stack">
      <label className="field">
        Name
        <input type="text" name="display_name" defaultValue={name} maxLength={40} required />
      </label>
      <label className="field">
        Bankroll ($)
        <input type="text" inputMode="decimal" name="bankroll" defaultValue={String(bankroll)} required />
        <span className="hint">Money set aside for betting. Suggested stakes are a share of it.</span>
      </label>
      <label className="field">
        Stake sizing
        <select name="kelly_mult" defaultValue={String(nearest)}>
          {KELLY.map((k) => (
            <option key={k.v} value={k.v}>
              {k.label}
            </option>
          ))}
        </select>
        <span className="hint">
          Full Kelly maximizes growth if the edge is real and swings hard when it isn&rsquo;t. Stakes are also capped at
          2% of bankroll for straight bets and 0.5% for parlays.
        </span>
      </label>
      <button className="btn" type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function CreateGroupForm({ primary = false }: { primary?: boolean }) {
  const [state, action, pending] = useActionState(createGroup, null);
  return (
    <form action={action} className="stack">
      <label className="field">
        Group name
        <input type="text" name="name" maxLength={60} placeholder="Something your friends will recognize" required />
      </label>
      <button className={primary ? "btn" : "btn quiet"} type="submit" disabled={pending}>
        {pending ? "Creating…" : "Create group"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function JoinGroupForm({ code }: { code: string }) {
  const [state, action, pending] = useActionState(joinGroup, null);
  return (
    <form action={action} className="stack">
      <label className="field">
        Invite code
        <input type="text" name="code" defaultValue={code} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
      </label>
      <button className="btn quiet" type="submit" disabled={pending}>
        {pending ? "Joining…" : "Join group"}
      </button>
      <Result state={state} />
    </form>
  );
}

export function CopyInvite({ code, url }: { code: string; url: string }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [manualCopy, setManualCopy] = useState(false);
  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what); setManualCopy(false);
    } catch {
      setCopied(null); setManualCopy(true);
    }
  }
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
      <span className="code">{code}</span>
      <button type="button" className="btn small quiet" onClick={() => copy(url, "link")}>
        {copied === "link" ? "Link copied" : "Copy invite link"}
      </button>
      {manualCopy && <label className="field" style={{ width: '100%', minWidth: 0 }}>
        Copy this invite link
        <input readOnly aria-label="Invite link" value={url} onFocus={event => event.currentTarget.select()} />
        <span className="hint" role="status">Clipboard access is unavailable. Select and copy the link above.</span>
      </label>}
    </span>
  );
}

export function RenameGroupForm({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState(renameGroup, null);
  return (
    <form action={action} className="inline-form">
      <input type="hidden" name="group_id" value={id} />
      <label className="visually-hidden" htmlFor={`rename-${id}`}>
        Group name
      </label>
      <input id={`rename-${id}`} type="text" name="name" defaultValue={name} maxLength={60} required />
      <button className="btn small quiet" type="submit" disabled={pending}>
        {pending ? "Saving…" : "Rename"}
      </button>
      <Result state={state} />
    </form>
  );
}

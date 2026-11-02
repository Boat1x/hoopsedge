import Link from "next/link";

import { JoinForm } from "@/components/Forms";

export const metadata = { title: "Join" };

export default async function JoinPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code } = await searchParams;
  return (
    <>
      <h1>Join your group</h1>
      <p className="switch">
        hoopsedge is invite-only. Your code puts you straight into the group that sent it.
      </p>
      <JoinForm code={code ?? ""} />
      <p className="switch">
        Already have an account? <Link href="/login">Sign in</Link>.
      </p>
    </>
  );
}

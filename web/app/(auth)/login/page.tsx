import Link from "next/link";

import { SignInForm } from "@/components/Forms";

export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <>
      <h1>Sign in</h1>
      <SignInForm next={next && next.startsWith("/") && !next.startsWith("//") ? next : "/"} />
      <p className="switch">
        Got an invite code? <Link href="/join">Create your account</Link>.
      </p>
    </>
  );
}

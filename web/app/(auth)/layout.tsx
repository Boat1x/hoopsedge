import { Logo } from "@/components/Logo";
import { BRAND } from "@/lib/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <div className="auth-brand">
          <Logo full size="lg" />
          <p>{BRAND.description}</p>
        </div>
        {children}
      </div>
    </main>
  );
}

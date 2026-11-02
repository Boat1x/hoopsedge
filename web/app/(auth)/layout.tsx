import { Led } from "@/components/Led";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <div className="board auth-board">
          <Led>hoopsedge</Led>
          <p>Fair lines, player props and same-game parlay prices from a simulation of every game on the slate.</p>
        </div>
        {children}
      </div>
    </main>
  );
}

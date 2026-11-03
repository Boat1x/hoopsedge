import { BRAND } from "@/lib/brand";

/**
 * The Slide mark: a slider set to an estimate, the same object that shows
 * estimated win probability on the board. The knob's ring takes the color of
 * whatever it sits on (--mark-bg), so the mark works on any surface.
 */
export function Mark({ size = 34, className }: { size?: number; className?: string }) {
  return (
    <svg className={className ? `mark ${className}` : "mark"} width={size} height={(size * 24) / 44} viewBox="0 0 44 24" aria-hidden="true" focusable="false">
      <rect x="2" y="9" width="40" height="6" rx="3" className="mark-track" />
      <rect x="2" y="9" width="28" height="6" rx="3" className="mark-fill" />
      <circle cx="30" cy="12" r="8.5" className="mark-knob" />
    </svg>
  );
}

/** Wordmark lockup. `full` adds the quieter "picks" for places that need the product name. */
export function Logo({ full = false, size = "md" }: { full?: boolean; size?: "sm" | "md" | "lg" }) {
  return (
    <span className={`logo logo-${size}`}>
      <Mark />
      <span className="logo-word" aria-hidden="true">
        slide{full && <span className="logo-picks"> picks</span>}
      </span>
      <span className="visually-hidden">{full ? BRAND.product : BRAND.name}</span>
    </span>
  );
}

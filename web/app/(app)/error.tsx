"use client";

// A page whose data failed to load shows this instead of rendering with missing
// prices or games as if there were none.
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="empty" role="alert">
      <strong>Couldn&rsquo;t load tonight&rsquo;s numbers</strong>
      <p>
        Nothing is shown rather than prices that might be missing or stale.
        {error.message ? ` (${error.message})` : ""}
      </p>
      <button type="button" className="btn" onClick={reset}>
        Try again
      </button>
    </div>
  );
}

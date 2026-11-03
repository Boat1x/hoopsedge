"use client";

export default function NhlError({ reset }: { reset: () => void }) {
  return <section className="empty" role="alert">
    <h1>NHL analysis could not load</h1>
    <p>The current inputs could not be verified. Try loading the page again.</p>
    <button type="button" className="btn" onClick={reset}>Try again</button>
  </section>;
}

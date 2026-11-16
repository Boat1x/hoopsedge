'use client';
export default function ResearchError({ reset }: { reset: () => void }) {
  return <section className="board-empty" role="alert"><h1>Research could not load</h1><p>Try again to reconnect to your account and the sports feeds.</p><button className="btn" onClick={reset}>Try again</button><a href="/">Back to sports</a></section>;
}

"use client";
export default function NflError({ reset }: { reset: () => void }) {
  return <section className="card" role="alert"><h1>NFL could not load</h1><p>Try loading the football board again.</p><button className="button" onClick={reset}>Try again</button></section>;
}

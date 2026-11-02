import Link from "next/link";

/** Shown on the board, picks and bets until the viewer is in a group. */
export function NoGroup({ name }: { name: string }) {
  return (
    <div className="page-head">
      <h1>One step left, {name}</h1>
      <p className="sub">
        The board, picks and bets open once you&rsquo;re in a group. Start one and send your friends its invite link,
        or join a friend&rsquo;s with their code.
      </p>
      <div>
        <Link className="btn" href="/you">
          Start or join a group
        </Link>
      </div>
    </div>
  );
}

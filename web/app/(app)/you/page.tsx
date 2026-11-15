import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { signOut } from "@/app/actions";
import { CopyInvite, CreateGroupForm, JoinGroupForm, ProfileForm, RenameGroupForm } from "@/components/Forms";
import { getViewer } from "@/lib/data";

export const metadata = { title: "You" };

export default async function YouPage({ searchParams }: { searchParams: Promise<{ welcome?: string; join?: string }> }) {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  const sp = await searchParams;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const noGroup = viewer.groups.length === 0;

  return (
    <>
      <div className="page-head">
        <h1>{noGroup ? `Welcome, ${viewer.profile.display_name}` : viewer.profile.display_name}</h1>
        {noGroup && (
          <p className="sub">
            The board opens once you&rsquo;re in a group. Start one and send your friends its invite link, or join one
            with a code.
          </p>
        )}
      </div>

      {noGroup ? (
        <div className="two-col">
          <section className="section" style={{ marginTop: 0 }} aria-labelledby="create-h">
            <h2 id="create-h">Start a group</h2>
            <CreateGroupForm primary />
          </section>
          <section className="section" style={{ marginTop: 0 }} aria-labelledby="join-h">
            <h2 id="join-h">Join with a code</h2>
            <JoinGroupForm code={sp.join ?? ""} />
          </section>
        </div>
      ) : (
        <section className="section" style={{ marginTop: 0 }} aria-labelledby="groups-h">
          <div className="section-head">
            <h2 id="groups-h">Your groups</h2>
            <p>Anyone with a group&rsquo;s link can make an account and join it. Share it with people you trust.</p>
          </div>
          <ul className="groups">
            {viewer.groups.map((g) => (
              <li key={g.id}>
                <div className="group-row">
                  <span>
                    <strong>{g.name}</strong>
                    <span className="hint">
                      {" "}
                      {g.members} {g.members === 1 ? "member" : "members"}
                      {g.role === "owner" ? ", you run it" : ""}
                    </span>
                  </span>
                  <CopyInvite code={g.invite_code} url={`${origin}/join?code=${g.invite_code}`} />
                </div>
                {g.role === "owner" && <RenameGroupForm id={g.id} name={g.name} />}
              </li>
            ))}
          </ul>
          <div className="two-col" style={{ marginTop: 18 }}>
            <div style={{ display: "grid", gap: 10 }}>
              <h3>Start another group</h3>
              <CreateGroupForm />
            </div>
            <div style={{ display: "grid", gap: 10 }}>
              <h3>Join another group</h3>
              <JoinGroupForm code={sp.join ?? ""} />
            </div>
          </div>
        </section>
      )}

      <section className="section" aria-labelledby="profile-h">
        <h2 id="profile-h">Name, bankroll and staking</h2>
        <ProfileForm name={viewer.profile.display_name} bankroll={viewer.profile.bankroll} kelly={viewer.profile.kelly_mult} />
      </section>

      <section className="section" aria-labelledby="acct-h">
        <h2 id="acct-h">Your Slide account</h2>
        <p><a className="btn secondary" href="/advisor#saved-research">Saved advisor tickets</a></p>
        <p className="note">One account for NBA, NHL, NFL and UFC. Saved NBA, NHL and NFL parlays follow your account across devices.</p>
        <div className="chip-row" style={{marginBlock:16}}><a className="btn secondary" href="/nba?view=picks">NBA parlays</a><a className="btn secondary" href="/nhl?view=picks">NHL parlays</a><a className="btn secondary" href="/nfl?view=picks">NFL parlays</a></div>
        <div className="chip-row" style={{marginBlock:16}}><a className="btn secondary" href="/ufc?panel=saves">Saved UFC picks</a><a className="btn secondary" href="/ufc?panel=record">UFC prediction record</a><a className="btn secondary" href="/ufc?panel=friends">Fight circle</a></div>
        <p className="note">Signed in as {viewer.email}.</p>
        <form action={signOut}>
          <button className="btn quiet" type="submit">
            Sign out
          </button>
        </form>
      </section>
    </>
  );
}

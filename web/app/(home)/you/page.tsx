import { headers } from "next/headers";
import { redirect } from "next/navigation";
import Link from 'next/link';

import { signOut } from "@/app/actions";
import { CopyInvite, CreateGroupForm, JoinGroupForm, ProfileForm, RenameGroupForm } from "@/components/Forms";
import { getViewer } from "@/lib/data";
import styles from './page.module.css';

export const metadata = { title: "You" };

export default async function YouPage({ searchParams }: { searchParams: Promise<{ welcome?: string; join?: string }> }) {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  const sp = await searchParams;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const noGroup = viewer.groups.length === 0;

  return (
    <div className={styles.account}>
      <div className="page-head">
        <h1>{noGroup ? `Welcome, ${viewer.profile.display_name}` : viewer.profile.display_name}</h1>
        {!noGroup && <p className="sub">Your picks, groups and account.</p>}
        {noGroup && (
          <p className="sub">
            The board opens once you&rsquo;re in a group. Start one and send your friends its invite link, or join one
            with a code.
          </p>
        )}
      </div>

      {!noGroup && <section className={styles.saved} aria-labelledby="saved-h">
        <div className={styles.heading}><h2 id="saved-h">Your saved picks</h2><p>Personal tickets and recorded research, all in one place.</p></div>
        <Link className={styles.feature} href="/advisor#saved-research"><span><strong>Advisor tickets</strong><small>Saved combinations and their recorded prices</small></span><span aria-hidden="true">→</span></Link>
        <nav className={styles.sports} aria-label="Saved picks by sport">
          <Link href="/nba?view=picks#saved-parlays">NBA <span aria-hidden="true">→</span></Link>
          <Link href="/nhl?view=picks#saved-parlays">NHL <span aria-hidden="true">→</span></Link>
          <Link href="/nfl?view=picks#saved-parlays">NFL <span aria-hidden="true">→</span></Link>
          <a href="/ufc?panel=saves">UFC <span aria-hidden="true">→</span></a>
        </nav>
        <p className={styles.note}>Account copies follow you across devices. Tickets saved only on a device stay in that browser.</p>
      </section>}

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
        <details className={styles.panel} open={Boolean(sp.join)}>
          <summary>Your groups <span>{viewer.groups.length}</span></summary>
        <section aria-labelledby="groups-h">
          <div className="section-head">
            <h2 id="groups-h">Your groups</h2>
            <p>Share an invite with friends you want in your group.</p>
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
                {g.role === "owner" && <details className={styles.edit}><summary>Rename group</summary><RenameGroupForm id={g.id} name={g.name} /></details>}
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
        </details>
      )}

      <details className={styles.panel}>
        <summary>Profile and preferences</summary>
      <section aria-labelledby="profile-h">
        <h2 id="profile-h">Name and staking preferences</h2>
        <ProfileForm name={viewer.profile.display_name} bankroll={viewer.profile.bankroll} kelly={viewer.profile.kelly_mult} />
      </section>
      </details>

      <section className={styles.session} aria-labelledby="acct-h">
        <h2 id="acct-h">Account</h2>
        <p className={styles.note}>Signed in as <span>{viewer.email}</span></p>
        <form action={signOut}>
          <button className="btn quiet" type="submit">
            Sign out
          </button>
        </form>
      </section>
    </div>
  );
}

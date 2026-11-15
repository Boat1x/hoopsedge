# Personal parlay account storage

Personal winner selections can be saved to the signed-in Slide account and read
from another device. They remain personal notes: the schema does not contain
placed-bet, settlement, winnings, sportsbook quote, or model-validation fields.
Draft selections remain in device storage, separated by viewer, sport and slate.

The migration is `supabase/migrations/20261115161753_personal_parlays.sql`, created
with `supabase migration new personal_parlays`. Apply it before enabling account
sync in a hosted environment. Without the migration or during an outage, the API
returns a clear unavailable response so the UI can preserve a labeled device
copy. The local demo explicitly returns `mode: "local"` and writes no database.

`/api/personal-parlays` uses the regular authenticated Supabase client. All
responses use `Cache-Control: private, no-store`:

| Method | Request | Response |
| --- | --- | --- |
| GET | `?sport=NBA`, `NHL`, or `NFL` | `{mode:"account", tickets: PersonalTicket[]}`; newest 100 |
| POST | `{ticket: PersonalTicket}` | `{mode:"account", ticket: PersonalTicket}`; 201 on insert, 200 for an identical retry |
| DELETE | `{id: uuid}` | `{mode:"account", deleted:true}`; idempotent |

POST and DELETE require a same-origin request. Every operation requires a signed-in
group member. The caller's authenticated user ID owns the row; a supplied owner
or saved timestamp is discarded. A database trigger stamps the save time even
when a client bypasses the Next.js route and uses the Data API directly.

Each ticket contains two to eight distinct game IDs and one home/away winner per
game, along with display labels and a scheduled start. Historical tickets can be
synced as notes. Conflicting reuse of a ticket ID returns 409. IDs are scoped to
the owner, and an absent or other owner's ID cannot be used to discover a ticket.

The table enables RLS and separately grants SELECT, INSERT and DELETE to
`authenticated`; there is no UPDATE grant. Each policy requires both the matching
`auth.uid()` and `private.is_member()`. This follows the existing project's group
membership model and [Supabase's RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security).
The SQL constraint also validates the leg shape and rejects duplicate games when
the Data API is called directly.

Validation is covered by `personal-parlays.test.ts`, API authorization, ownership
and idempotency by `personal-parlays-api.test.ts`, and actual PostgreSQL grants,
RLS, membership, timestamp enforcement and constraints by
`personal-parlays-rls.test.ts` using PGlite. Hosted acceptance still requires the
migration, an authenticated save on one device and a read on another.

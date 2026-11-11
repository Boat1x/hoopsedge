# NBA, NHL and UFC on Slide

Slide's existing Next.js app in `web/` is the platform. NBA remains at `/`, NHL at
`/nhl`, and UFC at `/ufc`. They use the existing Slide account and invite/group
membership. The sport selector is available throughout the app, and You links
to UFC saved picks, the fight circle and prediction records. NBA wager returns
remain distinct from UFC hypothetical prediction units and NHL's uncalibrated
research: combining those into one ROI would be misleading.

## Source ownership and history

`integrations/onlyfights/` is a **non-squashed Git subtree** of
`https://github.com/allengitelman/onlyfights`. Its original history, web code,
native iOS source, model assets, research scripts and tests are preserved.
The imported tree is pristine. Runtime adaptations live in `web/` and
`supabase/functions/ufc-api/`. Do not move Slide production hosting to the old
Cloudflare app or replace its database with the old D1 schema.

The original native iOS project is retained as source/reference. It still targets
Alan's original service; it is **not** a newly released unified mobile client.
The unified platform is responsive web/PWA. Publishing an iPhone app requires
separate endpoint/auth adaptation, signing and device acceptance.

## Web and branding

The complete UFC client runs as a top-level same-origin document at `/ufc`, not
an iframe or an external-site redirect. Full document navigation isolates its
script globals from Next/React. The served page uses Slide's mark, Archivo,
shared color tokens, sport navigation and account session. UFC scripts/assets
are under `/ufc-assets`, APIs under `/api/ufc`; original paths cannot collide with
NBA/NHL routes. Device picks are namespaced by the Slide user ID.

`npm run ufc:build` (inside `web/`) regenerates the adapted shell and assets from
the imported source. Commit its output. `slide.css` and `platform.js` are the
hand-maintained integration layer; the generator leaves them in place. If an
upstream edit changes an expected anchor, regeneration fails instead of silently
omitting that integration. The active server core retains upstream behavior,
with a portable JavaScript legacy backfill replacing SQLite JSON expressions.

## Authentication and storage

Browser -> Next `/api/ufc/*` -> Supabase `ufc-api` -> private Postgres `ufc` schema.

Next validates Slide's session cookies, checks browser origins on
writes and forwards the bearer session **server to server**. No service key,
refresh token or database password is placed into UFC page scripts. The edge
function verifies the token through Supabase Auth and checks current group
membership on every request. Gateway JWT verification is disabled because the
function validates tokens itself (including the project's current signing
algorithm). Anonymous, expired and nonmember callers are rejected.

The `slide_ufc_runtime` database role can use only the `ufc` schema. Each query
or batch starts a transaction and sets that role and search path locally; it
cannot read/write NBA profiles or other public tables. All UFC tables have RLS,
are inaccessible to anon/authenticated roles, and are accessed only behind the
validated API. The D1 adapter translates bound placeholders and ignore-inserts;
it does not expose arbitrary SQL through an endpoint. Batch writes roll back
as a unit. Original API ownership/revision checks and pre-fight record freezing
are retained. UFC account deletion/linking routes cannot delete or relink the
shared Slide identity.

The edge runtime supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
`SUPABASE_DB_URL`. Optional `THE_ODDS_API_KEY` enables the imported multi-book
odds service. Without it, ESPN is the documented fallback. Optional
`SHARPSPORTS_PRIVATE_KEY` plus `BETPLACE_LIVE_ENABLED=true` controls the existing
sportsbook transfer adapter; the merge does not enable it or place bets.
ESPN requests explicitly negotiate browser-compatible JSON because its gateway
rejects the default Deno user agent. Cached quotes are also checked against the
fight start on every read; a tab left open cannot keep pricing a started bout.

## Legacy production data

As of the merge, it is unknown whether Alan's live D1 database has accounts or
saved picks. Neither the original app nor its data is deleted or redirected.
Git contains source, not those live records. No automatic email/name matching
is performed and **no legacy production records have been imported**.

The Supabase backup supplied on November 10 was inspected without executing its
SQL. It contains no application tables, zero Auth users/identities and zero storage
objects. Its only nonempty COPY sections are platform migration metadata. There
are no picks or accounts in this export to migrate. The original backup remains
outside Git; checksums and counts are recorded in
`docs/evidence/onlyfights-supabase-backup-2026-11-10.json`. This does not prove the
separate original Sites/D1 database is empty; that source still needs an export
if historical records exist there.

After obtaining a backup/export and verifying which Slide user owns each legacy
identity, use `scripts/ufc/import-onlyfights.mjs`. Input is a read-only SQLite
backup and a JSON mapping `{ "legacy-user-id": "slide-auth-user-uuid" }` kept
outside Git. Set `SLIDE_IMPORT_DATABASE_URL` via a secret manager (never as a
command argument). Run with `--source /private/export.sqlite --mapping
/private/verified-map.json` for a transactional dry run. Add `--apply` only after
reviewing the counts. It verifies destination users, excludes accounts pending
deletion, rejects ambiguous mappings/schema drift and aborts the entire import
on conflicting rows. Identical reruns are safe; existing rows are never
replaced. Dry runs roll back and do not change sequences. The tool prints counts
only, not account contents. Retain the original backup after import.

## Validation and deployment

- `cd web && npm ci && npm test && npm run test:ufc && npm run build`
- `cd integrations/onlyfights && node --test tests/*.test.mjs tests/*.test.cjs`
- `npx deno check supabase/functions/ufc-api/index.ts`
- `cd web && npm run test:ufc:browser` (Chromium required)

The PostgreSQL integration tests use PGlite and the real migration, including
role/schema isolation, optimistic saves, sharing/tailing/blocking, atomic batch
rollback, legacy backfill, frozen picks and confirmed-result grading. Browser
fixtures explicitly label historical/example prices and cannot be enabled on
Vercel. Phone/desktop and both color themes cover picks, drawers, reloads,
account/record dialogs, sport navigation and failed-feed pricing.

Deploy the additive migration `20261110223000_unified_ufc.sql`, then the
`supabase/functions/ufc-api` function (entrypoint `index.ts`, own authentication),
then the existing Vercel project `hoopsedge`, root directory `web`. The original
NBA Python pipeline and its host schedule remain in place.

The migration and authenticated edge API were deployed to the existing Slide
project on November 10, 2026. A temporary account verified rejection before group
membership, the real upcoming schedule, private draft save/restore and a pending
prediction record. The temporary account is removed after deployment acceptance.
Legacy data import remains a separate task; these checks are not evidence that
historical accounts migrated.

Protected-preview browser acceptance also passed: actual Slide sign-in and
redirect, the November 14 card with 12 posted fight lines, cloud restore/save,
another save after reload, phone layout, NBA/NHL navigation and account links,
with no browser errors. Local checks passed: 200 Python tests, 296 existing web
tests, 43 upstream UFC tests, 12 new integration tests, seven browser checks,
TypeScript, Deno and the Vercel production build. GitHub Actions could not start
on this PR because the account's billing/spending limit blocked hosted runners;
its red checks are infrastructure failures, not executed test failures.

The browser's schedule and research requests use an authenticated UFC feed
adapter. Only the exact ESPN scoreboard, fighter statistics/records, fight
statistics and odds paths used by the client are allowed; hosts, paths and query
parameters are checked, redirects are refused and no credentials go upstream.
This avoids depending on cross-origin browser access to the research feed.

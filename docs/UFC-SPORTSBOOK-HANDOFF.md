# Existing sportsbook transfer

The merged app already has a SharpSports betPlace adapter. Reuse that adapter;
do not require a second provider account or put its private key in the web app.

Flow: UFC → create parlays → review one ticket (or saved tickets) → connection
status → Find sportsbooks for this ticket → Open sportsbook betslip. The exact
moneyline legs are checked together. The user signs in and confirms at the book.
DraftKings and FanDuel are the existing adapter's supported books. Florida or
Hard Rock coverage is not implemented by this adapter. Unsupported props or
unmatched legs must not be silently removed from a ticket.

The UI reads GET `/api/ufc/betplace` without querying the provider's market
catalog. A user-requested POST performs the whole-ticket market check. Both use
the existing Slide session and member gate through Next's proxy to `ufc-api`.
Configuration flags are not proof of provider health or wager eligibility.
No account linking, direct submission, accepted parlay price or receipt is
claimed by this flow.

Existing server settings are `SHARPSPORTS_PRIVATE_KEY` and
`BETPLACE_LIVE_ENABLED=true` in the UFC Edge Function's hosting secrets. Reuse
Ryan's existing configuration if present. Do not copy the key into browser code
or set live mode without provider approval. This change does not edit or deploy
the Edge Function, change secrets, or add database work.

The public production status request returned HTTP 401 (Slide sign-in required)
on November 10, 2026. It does not reveal whether production keys are present.
An owner can check it while signed in; if setup is missing, verify the existing
server settings with Ryan. The code and fixture tests do not establish a live
provider-to-device transfer.

Provider boundary: [SharpSports betPlace overview](https://docs.sharpsports.io/docs/getting-started)
documents filled-slip links, including parlays; the sportsbook confirms the
actual wager. No wager was placed during this work.

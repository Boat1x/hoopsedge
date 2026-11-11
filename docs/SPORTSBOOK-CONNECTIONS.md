# Sportsbook connections: New York, New Jersey and Florida

Implementation scope requested: user history uploads, secure sportsbook account
linking, and taking a selected parlay to an actual sportsbook. No provider account,
paid plan, user account connection, wager or money movement was created during
this work. Upload review is implemented separately and remains browser-local.

## Verified provider boundary

SharpSports [betSync](https://docs.sharpsports.io/docs/overview) provides account
linking and normalized betting history. [Linking accounts](https://docs.sharpsports.io/docs/linking-accounts)
documents a hosted link experience and book-region selection. Its
[quickstart](https://docs.sharpsports.io/docs/quickstart-1) requires provider keys,
SDK integration and asynchronous account/refresh handling. Confirm the exact
web implementation, production access, supported books and contract terms before
building the live connector; public guides are not proof that an account has the
required entitlements.

[betPlace](https://docs.sharpsports.io/docs/getting-started) supports routing to
prefilled sportsbook slips, including parlays. That is not an API that lets Slide
accept a wager or promise silent submission inside Slide. A sportsbook's final
price, account eligibility, location checks and user confirmation still determine
whether a wager is accepted. The existing UFC integration is also a prepared-slip
handoff and remains disabled without verified provider access.

## State coverage

User targets are NY, NJ and FL. A state selected in the UI is only a preference,
not proof of physical location. Provider account linking support and permission
to offer wagering in a state are separate requirements.

- New York: use the [New York State Gaming Commission](https://gaming.ny.gov/)
  and its current mobile wagering authorizations. State law requires appropriate
  licensed operators and location checks; do not infer coverage from a book's
  national brand or an odds quote.
- New Jersey: verify against current [Division of Gaming Enforcement](https://www.njoag.gov/about/divisions-and-offices/division-of-gaming-enforcement-home/)
  sports wagering authorizations, not a generic casino or data-provider list.
- Florida: the [Florida Gaming Control Commission FAQ](https://www.flgaming.gov/faq/)
  identifies sportsbooks operated by or in conjunction with the Seminole Tribe
  as the relevant legal channel. Do not offer a New York/New Jersey bookmaker
  connection as evidence that it supports wagering in Florida. Confirm applicable
  Hard Rock/region support with the provider.

Before enabling an option, require the intersection of current operator
permissions, provider-supported active book-region, the business account's
entitlements and the exact wager market. Unknown coverage remains unavailable.
This document is implementation scoping, not a legal clearance to launch wagering.

## Concrete next integration

1. Owner gets SharpSports developer/sandbox access and requests betSync plus UFC
   parlay betPlace coverage for NY, NJ and FL. Confirm commercial/refresh costs
   before committing to a plan. The Odds API key cannot enable these products.
2. Add the issued provider keys through hosting secret settings. Never request
   users' sportsbook passwords or store them in Slide.
3. Resolve the Slide user from the existing server-side session. Generate the
   provider's linking context server-side with a stable opaque internal user ID.
   Do not accept a client-supplied bettor/user mapping or arbitrary callback URL.
4. Use the current documented SDK/hosted linking flow. The provider handles
   credentials and two-factor prompts. Returning to Slide is not proof of a
   successful connection; verify authoritative provider status.
5. Persist verified connection/refresh receipts, mapped user/bettor/account IDs,
   original bet slip IDs, result revisions and deduplication keys under private
   access rules. Implement signed webhook verification, replay protection,
   bounded refresh costs, disconnect/reverify and account deletion handling.
   Do not trust a client-provided connected flag or webhook payload alone.
6. Import original user wager legs, accepted prices, amounts and settlement
   separately from predictions, saved plans and CSV-reported history. Deduplicate
   by provider + source account + slip/leg IDs. Preserve unsupported/incomplete
   selections without inventing outcomes or mapping them to similar markets.
7. For a parlay handoff, verify every exact leg at the same book, event start,
   current quote and settlement rules. Show the final ticket for user review.
   Do not multiply single-leg prices into a claimed accepted parlay price or drop
   unavailable legs. Do not mark a wager placed until an authoritative accepted
   slip is imported. An SDK launch or redirect alone is never acceptance.

Fully embedded real-money acceptance would need a separately supported operator
arrangement; it is not supplied by the documented betSync/betPlace handoff. The
current blockers are provider access/coverage confirmation and the associated
private receipt/storage integration. No live connection is advertised as ready.

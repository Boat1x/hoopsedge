# Ask preview and pinned pilot compatibility

This follow-up uses `fix/ask-pilot-compatible-preview` in a separate worktree.
It builds on Ask PR #24, already merged independently as
`e354219848fba944fba506af1fa643dd9845712a`. It does not modify the operational
checkout or activate any process. Production release of this follow-up is not
part of its preview acceptance.

## Contract

The pilot execution/model baseline remains
`689a4ce49f8e88930c2c90695bf96ba8f5b150de`. Application commits are separate
identities. Ask must compare published prediction-run IDs with simulation pack
run IDs, and exact market rows with their quote-snapshot IDs, rather than compare
either identity with the application deployment SHA.

[The inspected Git blob identities](../outputs/ask-compat/pilot-contract.json)
show that the v2 simulation writer/decoder, client run-matching helper, published
data types/reader, ingest function, decision worker, forward evaluator and active
paper policy are unchanged between the pinned baseline and the inspected main.
The Ask migration previously installed by PR #24 is additive conversation storage;
this follow-up introduces no migration or publication/schema change.

Regression coverage explicitly reads a pinned-model result from a newer app
identity, retains the published model version, computes a coherent same-run
ticket, and rejects a different simulation run. Existing API tests still reject
snapshot changes and old-card slip updates. Existing started-game, exact-line,
material compatibility and settlement checks remain in the shared libraries.
The model version added to chat artifacts is optional for old conversations.
It is read from `slate.model_version`, never inferred from the application SHA.

## Narrow fixes

- No-slate Ask pages retain the composer. Missing game, roster, simulation and
  quote data are explained rather than replacing the page with a prices-required
  message.
- Definitions of fair/implied odds, margin removal, expected value, correlation,
  model/market blending and push/void treatment work without a language-model
  credential, current forecast or eligible market.
- Explicit hypothetical binary probability/price arithmetic uses the shared
  odds and EV functions. It requires one valid supplied probability, one price
  and an unambiguous binary settlement assumption. It never reads a model, borrows
  a slip probability, generates a selection or suggests a stake.
- These independent questions retain authenticated ownership, admission limits,
  revision checks and persisted history. An old snapshot does not block them;
  data-dependent questions still require the existing explicit reanalysis step.
- Recorded analysis cards retain the model version, prediction run, quote
  snapshot and material-verification explanation/timestamps at calculation.
  Historical cards are not relabeled current after a later refresh.
- Closed-game candidate searches explain the cutoff instead of suggesting
  fewer legs or a new bookmaker. Known material changes and unavailable
  compatible simulations also receive their specific explanations.

## Evidence

Local commands from `web/`:

| Command | Result |
| --- | --- |
| `npm test -- --reporter=dot` | 279 passed across 31 files |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run test:ask` | 7 passed, including desktop, 390px and 320px |

**All images and conversations under `outputs/ask-compat` are labeled saved-data
fixtures, not live pregame evidence.** They run the real app and shared
calculations against the existing November 2 snapshot with fixed clocks and
blocked external browser requests. No odds API request or production dispatch is
used. No prospective result is required to exercise this workflow.

- [Desktop conversation](../outputs/ask-compat/conversation-1440.json)
- [Mobile conversation](../outputs/ask-compat/conversation-390.json)
- [Desktop fixture screenshot](../outputs/ask-compat/workspace-1440.png)
- [Mobile fixture screenshot](../outputs/ask-compat/workspace-390.png)
- [Narrow mobile fixture screenshot](../outputs/ask-compat/workspace-320.png)

The sequence retrieves the saved Knicks game and Brunson exact threshold, builds
four legs, revises to three, excludes assists, selects DraftKings, explicitly
adds the displayed candidate, analyzes the supplied slip, compares joint
leave-one-out probabilities, asks an educational question, calculates a purely
hypothetical example, and confirms the original three-leg slip remains present.
History survives reload. The separate explicit-add-command test exercises the
same flow without relying only on the card button.

## Release limitations

The preview's general language-model credential was not previously configured;
no credential is copied or broadened here. Built-in research, explanations and
arithmetic remain available. Unsupported free-form questions disclose that
configuration limitation. Exact full-ticket sportsbook quotes, injury-scenario
recomputation and validated recommendations remain unavailable.

No live eligible slate was manufactured. Live pregame ticket acceptance remains
distinct from fixture acceptance. Recorded November 2 projections must never
be described as tonight's forecast. The protected pilot checkout, tasks,
credentials, execution claims, model artifacts, source schedules and evaluation
policy are outside this change. No odds credits were spent.

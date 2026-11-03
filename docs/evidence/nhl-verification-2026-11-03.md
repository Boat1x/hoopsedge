# NHL verification — November 3, 2026

Scope: NHL retrieval, retrospective evaluation and existing NHL modal. No NBA changes or production deployment.

- `npm test`: 229 tests passed across 28 files.
- `npm run typecheck`: passed.
- `npm run build`: passed (Next.js 16.4.3).
- `npx playwright test --config playwright.analysis.config.ts nhl.spec.ts`: five tests passed at 320, 390, 768, 1024 and 1440 pixels. Fixtures are visibly synthetic; browser networking is restricted to the local server. Tests cover historical results, scenarios, contextual NHL answers, keyboard focus and overflow.
- `node scripts/nhl-replay.mjs 20252026 20262027`: all 1,547 archived regular-season games parsed; 1,439 evaluated after 108 team-warmup exclusions. Ten skater observations with source goals exceeding shots were excluded from player scoring, preserving source values and valid team outcomes.
- `node scripts/nhl-verify-replay.mjs`: every metric and per-game forecast reproduced offline for both seasons; normalized-input and manifest SHA-256 checks passed.
- [Live integration receipt](nhl-live-verified-2026-11-03.json): all 11 scheduled games projected, 499 player projections, 23 HTTP 200 responses, zero calls on repeated receipt-map load, 13.33-second first load. This exercises the real provider, transport, parser, archive and model. It does not exercise Next persistent cache across server restarts or a deployed hosting adapter.
- [Collector receipt](nhl-collection-2026-11-03.json): 1,642 fetched archive objects, two reused objects, zero rate-limit responses at 600ms minimum spacing. Raw immutable content-addressed payloads remain local under `data/raw/nhl`.

See [results and interpretation](../NHL_VALIDATION.md). These are retrospective reconstructions, not archived pregame forecasts, profitability evidence or model promotion. The request queue/cooldown is per process; multi-instance global throttling and deployment acceptance were not tested.

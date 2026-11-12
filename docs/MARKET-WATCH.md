# UFC market watch

`/markets` compares UFC winner moneylines using the existing `quant_reports`
UFC captures. Entry points are the UFC board, Quant's UFC tab and sport navigation.
This feature adds **zero odds-provider requests**. It introduces no paid collector,
subscription upgrade, migration, new worker or change to the registered paper test.

## Collection and cost

The existing UFC forward-test worker retains its six-hour baseline and five-minute
samples within 90 minutes of a scheduled fight start. The existing three daily
cross-sport captures can also contribute UFC observations. The forward sampler's
48-credit daily cap remains inside the shared 300/day cap and 4,000-credit reserve.
Activation ends December 7, 2026 at midnight Eastern. The Mac must remain awake,
signed in and online. No subscription or provider settings change.

The page refreshes stored data every 30 seconds. That does not purchase quotes or
increase provider sampling frequency. This is periodic monitoring; it cannot
promise detection before other bookmakers move. Pinnacle and BetOnline are not in
the existing requested set, so a reference-book or smart-money advantage is not
claimed. Captured books include DraftKings, FanDuel, BetMGM, Caesars, BetRivers,
Fanatics, Hard Rock, Bally Bet, betPARX and Bovada when they return a valid pair.
Method, round and in-play markets are excluded.

## Prices and signals

Only bouts already matched by the existing UFC capture qualify. Raw MMA responses
may contain other promotions, which remain excluded. Eligibility uses the earlier
verified cutoff. Names, event identity, scheduled start, exact selection and book
must match; missing source timestamps and malformed two-way prices are rejected.
The reader retains the latest 60 captures from the past seven days. The newest
response is authoritative: a removed book is never revived from an older capture.

Recorded prices and movement history remain visible between samples. Quotes over
two minutes old cannot supply current market gaps or signals. Fresh offers rank
before older offers. An old, better-looking price cannot outrank a fresh quote.
The browser ages data using elapsed time from the server's clock; refresh failure
never keeps an expired edge alive. Pricing closes two minutes before the earliest
verified scheduled start.

The margin-free probability normalizes both implied probabilities at the same
book. The market gap is `median(other probabilities) * offered decimal - 1`,
conditional on a decisive result. It requires at least three other fresh book
groups and excludes the offered book's group. Related Hard Rock variants are
counted together, as are BetOnline/LowVig if ever present in an archived source.
Grouping cannot prove that the remaining books have independent information.

A **price gap** is at least 2% above the return implied by the peer median.
A **broad move** requires at least three book groups to increase the side's no-vig
probability by one percentage point within 15 minutes, using distinct advancing
provider timestamps. Six-hour gaps cannot establish a recent move. All current
signals disappear when their supporting prices expire. First seen means the
first observation in the loaded window, not the actual sportsbook opener.

These are market-relative research signals. They do not identify bettors or
wager amounts, establish profitability, account for fees/limits, or verify that
the sportsbook will accept a bet. Recorded movement remains distinguishable from
current actionable availability. No automatic bets or stake recommendations.

## Delivery and validation

Only the Next web app needs deployment. Existing capture storage and workers are
reused. Unit checks cover exact matching, timestamps, stale/removed offers,
price arithmetic, recorded-price retention, mixed-age ranking, UFC-only filtering,
and reads without provider calls. Browser checks cover desktop/mobile, search,
fresh-signal filtering, history and quote aging. Demo prices are clearly labeled.

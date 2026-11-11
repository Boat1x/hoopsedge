# UFC factor study and external-data plan

The exploratory factor report in `docs/evidence/ufc/factor-audit-2026-11-10.json`
uses the same four checksum-pinned UFCStats CSVs as the existing model. Coverage
ends September 6, 2025; the newer ESPN extension is not claimed as part of this
study. There are 4,287 eligible bouts, with at least two detailed prior bouts on
both sides. One row per bout is oriented by a deterministic URL hash independent
of the result, because the source often lists the winning fighter first.

Prior-bout features are reconstructed before updating any fighter on that date.
Correlations use differences between the two fighters. Body-measurement rows
exclude pairs missing either profile measurement. Physical values remain
available-profile observations, not certified historical fight-day measurements.
Intervals resample whole event dates; repeated fighters across dates remain a
limitation. No significance threshold or causal/independent effect is claimed
after exploring many related factors.

| Factor | Overall relationship with winning | Later-period relationship |
| --- | ---: | ---: |
| Age | -0.188 | -0.243 |
| Recent striking advantage | +0.172 | +0.205 |
| Opponent-adjusted prior results | +0.154 | +0.154 |
| Reach | +0.074 | +0.076 |
| Height | +0.046 | +0.085 |

Exact values and factor-specific coverage are in the report; the later period is
2023 through September 6, 2025. These are modest historical associations. For
example, the age direction means younger relative to the opponent tended to line
up with winning, not that a year of age changes win probability by this amount.

A separate fixed chronological check fits through 2020, calibrates on 2021–2022,
and checks 866 later bouts. It compares the complete model with six versions
that remove a predeclared feature group. The physical group and defense showed
lower full-model log loss with event-date intervals below zero in this reused
period; several other group intervals crossed zero. This does not identify
causal effects or establish a prospective betting advantage. Production weights
are unchanged.

Reproduce using Python dependencies already declared in `pyproject.toml`:

```sh
python scripts/ufc/factor_audit.py --input /path/to/pinned/csvs \
  --as-of 2026-11-10 --output docs/evidence/ufc/factor-audit-2026-11-10.json
```

## News and social sentiment

Post-pick reviews and requested fight explanations now include matching recent
public ESPN headlines, with publication and collection times and direct links.
These are context only: they do not change the winner probability or substitute
for a historical sentiment archive. Unavailable or unmatched news stays absent.

No timestamped archive is currently connected. Neither current headlines about
old fights nor recollected social reactions are valid historical pre-fight
inputs. Optional `--signals archive.jsonl` screens source URLs, feature values,
published times and observation times. It rejects observations at or after the
bout date's midnight UTC, a conservative cutoff because this CSV supplies dates
rather than precise start times. The import computes associations only when
both fighters have eligible supplied observations. Archive authenticity, source
rights and sampling completeness still require verification; the import does
not promote any feature to inference.

Each line is a pre-aggregated public-source observation:

```json
{"bout_url":"https://ufcstats.com/fight-details/example","fighter_key":"fightername","feature":"social_sentiment","value":0.2,"source_url":"https://source.example/archive/123","published_at":"2023-12-29T12:00:00Z","observed_at":"2023-12-29T12:05:00Z"}
```

Supported features: `social_sentiment` and `news_sentiment` in [-1,1], and
nonnegative `social_volume` / `news_volume`. Preserve raw receipts, content hashes,
model/version of sentiment extraction, language, and aggregation-window rules in
the source archive. Latest snapshots must use the same predeclared observation
window on both fighters. Do not silently treat absent data as neutral sentiment.

Next collection work needs a licensed or otherwise permitted historical news
and social archive. Separate genuine public sentiment from betting prices,
promotions, bot activity and duplicate stories. Evaluate sentiment alone and its
incremental value over current fight statistics and frozen market probabilities;
use chronological feature selection and a still-unseen future test period.

Reliable fight-date stance, weight-cut measurements, residence, travel and event
location are not present in the pinned source. Birthplace/country is categorical,
not an ordered numeric score. Style should come from pre-fight activity profiles
and explicit versioned labels, not current fighter reputation. Do not infer race
or ethnicity from names or countries.

## User-uploaded betting history

Quant → UFC → Your patterns accepts a 2 MB CSV in the documented sample format.
Parsing and summaries stay in the browser. No account login, raw CSV or file
contents are uploaded. Ticket stakes and total returns are counted once across
leg rows, and currencies remain separate. Missing returns withhold net profit.
User-uploaded outcomes are labeled unverified, separate from server-graded UFC
predictions. These uploads show ticket outcomes and repeated selections; they do
not establish winner-versus-method mistakes without detailed result evidence.

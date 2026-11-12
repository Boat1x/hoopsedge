# UFC architecture research: bounded exploratory comparison

November 11, 2026. This extends the completed variable study in response to the
request to determine which model architecture to build. The 2023–2026 outcomes
have already been inspected. They are reused historical diagnostics, **not a new
untouched test set**, regardless of chronological fitting in this comparison.

## Frozen comparison recipe

Reuse the checksum-verified feature table and primary odds-match cohort. Exclude
the eight retrospective height/reach/stance inputs and their derived interaction.
Retain age, strictly lagged history and verified ranking inputs. No fighter names
or IDs are model covariates. All methods enforce complementary probabilities
when fighters swap; mirrored examples never cross a chronological boundary.

Use expanding validation years 2019–2022 to choose one of two configurations per
family. Evaluate the chosen recipe in annual 2023–2026 folds without changing it
in response to those scores. No new data collection or paid service is involved.

Families, each with and without closing odds:

- CatBoost: depth 3 or 5, 350 iterations, learning rate .03, L2=10.
- Small MLP: two hidden layers of width 32 or 64, ReLU, dropout .2,
  AdamW with learning rate .001, weight decay .01.
- Small TabM: two blocks of width 32 or 64, 8 ensemble members, 4-dimensional
  LinearReLU numerical embeddings, dropout .2, same AdamW settings.

For neural networks, choose the number of epochs using the final *earlier*
calendar year inside the training period: at most 120 epochs, patience 12,
batch size 512. Refit on all earlier years for that many epochs. Fit a single
positive logit calibration slope on those earlier-year predictions; apply it
to the refitted model. CatBoost receives the same historical calibration split.
Report this calibration-transfer assumption. Neural final forecasts average three
fixed random seeds; development uses one fixed seed. This is a small architecture
screen, not an exhaustive or equal-compute search over each model's potential.

Additional predeclared candidate: compact market-offset ridge logistic regression
with penalties 100 and 1,000. Fit a closing-market calibration slope, then shrink
an antisymmetric feature correction toward zero. Fit on earlier data only. This
tests the proposed market-residual design without requiring a neural network.

Fit one constrained probability ensemble from development out-of-time forecasts,
with nonnegative weights summing to one, at least 50% on recalibrated odds, and
a small fixed L2 penalty toward the market-only solution. Freeze those weights
before examining this run's later-year scores.

Compare with raw and recalibrated closing odds and the earlier study's logistic
baseline on identical bouts. Primary metric: log loss; also report Brier,
accuracy, calibration and annual scores. Paired event-date bootstrap intervals
are descriptive because these historical years are reused. Record training time,
model sizes and software versions. Do not promote a live model.

## Scope of conclusions

The benchmark can reveal whether these bounded implementations improve on our
existing evidence. It cannot prove that a whole architecture family is inferior,
or that the selected model will beat a future betting market. Bayesian dynamic
skill models, sequential GRU/TCN models, TabPFN and video encoders are assessed
through primary research and a proposed build specification; do not present them
as locally benchmarked unless an actual run is recorded.

# Which model should OnlyFights build?

Research date: November 11, 2026. This combines the completed variable study, primary research, and a new local architecture comparison. It is a research recommendation, not a claim of a demonstrated betting advantage.

## Recommendation

**Build a probabilistic tabular forecasting system with an opponent-adjusted fighter skill layer and a conservative market-aware prediction layer. Keep neural networks as competing components. Do not make a CNN, an RNN, or a large Transformer the default winner predictor.**

There are two useful products inside this system:

1. **Independent fighter forecast:** estimate ability and matchup probabilities from prior performances without prices. This supports ratings, explanations, and comparison with the market.
2. **Market-aware forecast:** start with the price available at the actual prediction time, calibrate it using earlier observations, and add only a strongly regularized correction that survives validation. This is the relevant model for testing whether our information adds to the market.

The strongest established benchmark in our completed study is recalibrated closing odds. A more elaborate architecture must earn its place against that benchmark. The recommended skill layer and future video layer are development hypotheses; neither has been validated by this architecture screen.

**For the next frozen candidate, choose the compact market-offset regression tested here.** Its historical log loss was 0.582716 versus 0.584391 for recalibrated closing odds. It is simpler and scored better than the tested direct neural and tree models. The improvement is promising but exploratory; it needs a genuinely unseen evaluation using prices from the intended prediction time.

The next substantial modeling investment should be **better estimates of fighter ability, adjusted for opposition and uncertainty**, alongside better historical information timestamps. A small TabM neural model is a sensible challenger. A pretrained tabular foundation model is also worth a controlled trial when its checkpoint, licensing, training provenance, and execution environment are suitable.

## What the model names mean

“Neural network” is the broad category. “Deep learning” usually means neural networks with multiple representation layers. A convolutional network and a recurrent network are both types of neural networks; they are not separate alternatives to deep learning.

If “concurrent neural network” means **convolutional neural network (CNN)**, it is most useful here for image/video features, or for a justified temporal representation. The arbitrary order of columns such as age, takedown defense, and layoff does not create the local spatial structure that makes image convolutions useful.

If it means **recurrent neural network (RNN, including LSTM or GRU)**, it can process a sequence of prior fights or rounds. That is a reasonable later experiment, but fighters have short, irregularly spaced histories. In our 1,801 later-year matched bouts, 777 (43.1%) had at least one fighter with fewer than three observed prior bouts; the median thinner-side history was three. These are histories inside this dataset, not necessarily entire careers. A model cannot learn reliable individual career trajectories from missing career history.

| Candidate | Best role here | Recommendation |
|---|---|---|
| Regularized logistic regression / additive model | Stable probabilities, transparent benchmark, market correction | Build and retain |
| Gradient-boosted trees: LightGBM or CatBoost | Nonlinear interactions among structured inputs | Core challengers; keep only validated improvement |
| Hierarchical dynamic Bayesian model | Opponent-adjusted ability, shrinkage for debutants, uncertainty after layoffs | Next major modeling experiment |
| Small MLP | Basic neural control on the same tabular features | Benchmark, not automatic production choice |
| TabM | Efficient ensemble of tabular neural predictors | Preferred initial neural challenger |
| TabPFN | Transfer from a pretrained tabular foundation model | High-priority optional challenger; not locally tested |
| GRU/LSTM/temporal CNN | Prior-fight or prior-round sequences | Later, after reliable sequences and stronger simple baselines |
| CNN / video Transformer | Extract validated motion and tactical features from prior footage | Separate later data project |
| Graph neural network | Opponent network representations | Lower priority; compare with simpler ratings first |
| Language model | Extract dated, sourced facts into a schema | Evidence assistant, not the probability engine |

## What current research actually establishes

Older benchmark evidence made boosted trees the obvious starting point for ordinary medium-sized tables. The 2022 comparison studied 45 datasets and found important advantages for trees. That evidence supports including trees; it does not establish that neural methods must lose on our task. [Grinsztajn, Oyallon and Varoquaux, NeurIPS 2022](https://arxiv.org/abs/2207.08815).

Later comparisons emphasize that dataset characteristics and tuning matter as much as architecture labels. TabArena found strong tree models, competitive deep learning with larger budgets and ensembling, and strong foundation models on smaller datasets. It also documented validation overfitting in some ensembles. Therefore, an architecture leaderboard is a source of candidates, not a UFC model-selection result. [McElfresh et al., NeurIPS 2023](https://papers.nips.cc/paper/2023/hash/f06d5ebd4ff40b40dd97e30cee632123-Abstract-Datasets_and_Benchmarks.html); [Erickson et al., TabArena, NeurIPS 2025](https://arxiv.org/abs/2506.16791).

TabM uses parameter sharing to train multiple MLP-like predictors efficiently. Its published results make it a stronger initial neural candidate than choosing a large attention model merely because it is more complex. Its paper's superiority claims apply to its benchmarks and budgets, not to UFC. Our local screen uses deliberately small models and simple numerical embeddings; it does not reproduce the authors' full search. [Gorishniy, Kotelnikov and Babenko, ICLR 2025](https://arxiv.org/abs/2410.24210); [official implementation](https://github.com/yandex-research/tabm).

TabPFN changes the small-data argument: it transfers learning from pretraining rather than learning everything from our few thousand fight labels. Its Nature paper demonstrated strong small-table results using synthetic pretraining. Thus, “not enough UFC fights for any neural model” would be an unjustified conclusion. [Hollmann et al., Nature 2025](https://doi.org/10.1038/s41586-024-08328-6).

As of this review, Prior Labs lists TabPFN-3.5 as its default and reports strong results on TabArena and BeyondArena. Those are vendor-reported benchmarks, not evidence of a UFC advantage. The official repository distinguishes Apache-licensed code from separately licensed weights: recent checkpoints have noncommercial terms, while v2 has a different license with attribution requirements. No gated weights, commercial agreement, or paid inference service was used in this work. [September 2026 technical report](https://priorlabs.ai/technical-reports/tabpfn-3-5); [official licensing description](https://github.com/PriorLabs/TabPFN#license).

BeyondArena is especially relevant because fights are temporal and fighters recur. Its October 2026 paper covers IID, temporal, and grouped tasks; its tested foundation models were competitive on many smaller datasets, while traditional trees and deep networks remained strongest on grouped or large data. This cautions against importing IID leaderboard conclusions into recurring-fighter forecasting. It does not rule out later checkpoints, including the vendor's newer claims. [Purucker et al., Beyond IID, 2026](https://arxiv.org/abs/2606.30410).

There is also sport-specific precedent for modeling skills and fight dynamics. Holmes, McHale and Żychaluk estimate MMA skills with Bayesian models and simulate fights with Markov chains. This motivates opponent-adjusted skill estimates and coherent winner/method predictions. Its historical sample, assumptions, and betting study do not establish an edge for our current system. [International Journal of Forecasting, 2023](https://doi.org/10.1016/j.ijforecast.2022.01.007); [author repository record](https://livrepository.liverpool.ac.uk/3154619/).

Dynamic paired-comparison models provide a principled way to track ability with uncertainty. Glickman's work is a useful foundation, but its validation was in other sports. Even the author's Glicko-2 guidance assumes much denser play than typical UFC careers for its preferred rating periods. We should adapt and test the state-space idea, not import chess parameters unchanged. [Glickman, 1999](https://www.glicko.net/research/glicko.pdf); [Glicko-2 specification](https://glicko.net/glicko/glicko2.pdf).

## What our own data says

The underlying source has 6,743 bouts, including 6,618 decisive outcomes, from February 2013 through October 2026. That is not 6,743 independent training observations for every comparison. After warmup, chronological splits, and strict odds matching, the completed study used 3,451 development bouts through 2022 and 1,801 later bouts with matched prices. Source: [Noah Bair, UFC Data v0.1.1, pinned commit](https://github.com/nlbair/ufc-data/tree/a9c65430b3c5cb6e6351940f36e03b2adeb908d0), CC BY 4.0.

The earlier study found useful ordinary sporting signal in age, Elo, observed win rate, recent form, and striking measures. It did **not** show a reliable improvement over recalibrated closing odds. The compact market model's log-loss change versus that reference was approximately −0.000016, with an event-bootstrap interval from −0.003862 to +0.003996. A tiny numerical lead is not evidence that the richer model knows more.

It also found a serious warning about data provenance: historical height/reach/stance fields were not certified historical snapshots, and missing reach was strongly associated with losing in older observations. The new architecture comparison excludes those eight profile-related inputs. We should not build a more powerful model on an apparent advantage created by retrospective data maintenance.

The new screen tests CatBoost, an MLP, and TabM both without and with closing prices, plus a compact market-offset model and a constrained blend. It reuses 2023–2026 outcomes that were already inspected. **Every result below is an exploratory historical diagnostic, not a fresh independent test.**

<!-- ARCHITECTURE_RESULTS_START -->
All rows below use the same **1,801 bouts / 162 event dates**. Log loss and Brier score assess probability quality; lower is better. Accuracy uses a 50% threshold.

| Model | Log loss ↓ | Brier ↓ | Accuracy |
| --- | --- | --- | --- |
| Raw closing market | 0.586275 | 0.200525 | 69.79% |
| Recalibrated closing market | 0.584391 | 0.199940 | 69.79% |
| Market + compact ridge correction | 0.582716 | 0.199238 | 69.74% |
| Constrained blend | 0.584035 | 0.199753 | 69.74% |
| Market + CatBoost | 0.586843 | 0.201128 | 69.13% |
| Market + MLP | 0.594871 | 0.204132 | 69.07% |
| Market + TabM | 0.589028 | 0.201657 | 69.68% |
| Stats-only CatBoost | 0.635204 | 0.222364 | 64.02% |
| Stats-only MLP | 0.638970 | 0.223879 | 64.13% |
| Stats-only TabM | 0.634707 | 0.221915 | 63.91% |

**Interpretation:** The best new candidate has a favorable descriptive interval, but the reused outcomes prevent treating this as independent confirmation; fresh evaluation is still required. The best new candidate by point estimate is Market + compact ridge correction: Δ log loss -0.001675, descriptive 95% interval [-0.003035, -0.000315].

| Challenger | Δ log loss | 95% interval low | 95% interval high |
| --- | --- | --- | --- |
| Market + CatBoost | 0.002452 | -0.002358 | 0.007210 |
| Market + MLP | 0.010480 | 0.003019 | 0.018240 |
| Market + TabM | 0.004637 | -0.000366 | 0.010097 |
| Market + compact ridge correction | -0.001675 | -0.003035 | -0.000315 |
| Constrained blend | -0.000356 | -0.001037 | 0.000368 |

![Historical architecture comparison](architecture-comparison.png)

The compact correction is the most promising new candidate to take into a fresh evaluation. Its point estimate improves in each of the four annual diagnostics, but the gain is small and the interval does not account for repeated research on these outcomes. It is not a validated betting edge. Among the three new stats-only candidates, TabM has the lowest log loss, narrowly ahead of CatBoost; this is a numerical ranking, not evidence that the entire neural family is superior.

The blend was frozen using 2019–2022 out-of-time development forecasts, before this run's later-year scoring: Recalibrated closing market 85.04%, Market + MLP 2.78%, Market + TabM 10.45%, Market + compact ridge correction 1.73%. These are experimental weights, not recommended live weights. In particular, a small weight on a neural component does not establish that it improves the final blend.

Selected settings (123 eligible non-price inputs; market heads add price; the compact offset uses 11 differences):

| Model | Selected settings | Development log loss |
| --- | --- | --- |
| Stats-only CatBoost | {"depth": 3} | 0.661575 |
| Stats-only MLP | {"width": 64} | 0.665799 |
| Stats-only TabM | {"width": 64} | 0.671327 |
| Market + CatBoost | {"depth": 3} | 0.627295 |
| Market + MLP | {"width": 32} | 0.657803 |
| Market + TabM | {"width": 64} | 0.638698 |
| Market + compact ridge correction | {"penalty": 1000} | 0.617191 |

Annual log loss, including partial 2026 through October 10:

| year | Constrained blend | Market + MLP | Market + compact ridge correction | Recalibrated closing market | Market + TabM |
| --- | --- | --- | --- | --- | --- |
| 2023 | 0.599345 | 0.620281 | 0.598756 | 0.598857 | 0.608930 |
| 2024 | 0.576006 | 0.580773 | 0.574585 | 0.576626 | 0.578403 |
| 2025 | 0.585254 | 0.591557 | 0.584156 | 0.586210 | 0.587303 |
| 2026 | 0.575516 | 0.587818 | 0.573286 | 0.575772 | 0.582019 |

The completed earlier study's stats-only logistic model scored 0.635143 log loss and 64.46% accuracy on these same 1,801 bouts; its broader feature specification included retrospective profile inputs, so it is a contextual baseline rather than a perfectly matched feature ablation. Its compact market model scored 0.584375 against 0.584391 for the recalibrated market, an indistinguishable difference given its interval. These earlier results and the new screen provide no basis for promising a large accuracy gain from changing model names.

<!-- ARCHITECTURE_RESULTS_END -->

The bounded search selects between two configurations per family on expanding 2019–2022 folds. Neural forecasts in the later years average three fixed seeds. All preprocessing, early stopping, and calibration use earlier years; whole event dates remain on one side of each time boundary. There is one scored probability per bout. Swapping opponents produces complementary probabilities.

This is not an equal-compute contest or an exhaustive architecture search. CatBoost uses fixed iteration counts; neural models use earlier-year early stopping. The same earlier-year split selects neural epochs and a calibration slope, which can overfit that internal split. Applying the slope to a refitted model also assumes calibration transfers. Future production training should use chronological out-of-fold calibration and validate this transfer explicitly. These caveats limit conclusions about each family's potential without invalidating the recorded later-year predictions.

## The architecture to build

### 1. An information-at-the-time data layer

Keep stable fighter, event, bout-version, and sportsbook identifiers. Each observation needs its event time, the time the information was publicly available, its ingestion time, source, and confidence. Preserve corrections and replacements rather than overwriting the past. A historical feature must be reconstructible exactly as it would have appeared when the forecast was made.

Separate full professional career information from UFC-only observations and from “observed since 2013.” Missing fights are not zero experience. Expand older history only when identities, statistics, and provenance can be checked. Do not fill historical injury, camp, weigh-in, or travel fields using later reports.

Retain the comprehensive 397-variable inventory as a research backlog. For each variable, require a measurable definition, historical availability, coverage, and an incremental ablation. Neither correlations nor an attractive explanation justify adding all 397 inputs.

### 2. A dynamic opponent-adjusted skill layer

Start small: overall strength, striking attack/defense, takedown attack/defense, submission threat, and finish susceptibility. Estimate these jointly from prior observations with population shrinkage. Let abilities change with elapsed time; learn whether age and division explain part of that change. Carry uncertainty forward, especially for sparse histories and long layoffs.

Model opportunities and success separately. For example, striking or takedown attempts can use an overdispersed count model with observed fight exposure; landed attempts can use a conditional binomial model with attacker and defender effects. Use partial pooling across divisions and separately examine men's and women's cohorts. These are proposed statistical choices requiring predictive checks, not physiological measurements.

For every historical prediction, **filter using past data only**. A posterior smoothed over a fighter's entire career would quietly use future results to improve an earlier rating. Hyperparameters, population priors, opponent ratings, and feature normalization must also obey the cutoff.

Begin with a scalar dynamic strength baseline before fitting every skill dimension. Separate offense and defense can be weakly identified in a sparse opponent network; use constraints, prior predictive checks, and comparisons against simple Elo and exponentially weighted rates. Carry posterior summaries into the tabular model; do not label a latent score as a proven causal ability.

### 3. Independent and market-aware prediction heads

The independent head compares fighter skill summaries, their uncertainty, recent form, and verified circumstances. Start with regularized logistic regression and a shallow boosted-tree challenger. Add TabM on the same inputs under a fixed search budget. Use natural matchup terms such as attack A versus defense B, and require probability symmetry when fighters swap.

The market head should initially use this structure:

```text
logit P(A wins | decisive, information available at t)
    = a[h] × logit(q_market_at_t) + g(features_A, features_B, context)

g(A, B, context) = −g(B, A, context)
```

Here h is the prediction horizon, a[h] is a historically fitted calibration slope, and g is a correction strongly shrunk toward zero. Start g as a compact regularized regression. A tree or TabM residual head is a later challenger, not a component already validated by testing a direct model with odds as another column. A zero correction is an acceptable outcome when data cannot support an increment.

An alternative is a nonnegative ensemble of chronological out-of-fold forecasts with regularization toward the market baseline. Use that only if it improves the objective reliably; averaging several weak forecasts can make a strong market forecast worse. Avoid unconstrained stacking and optimizing blend weights on the final evaluation period.

Calibrate probabilities, not only hard winner picks. A 70% forecast means roughly 70 wins out of comparable forecasts over time; an accuracy score alone does not assess that. A simple logit-slope calibration is a good baseline, with more flexible calibration requiring more data. [Guo et al., ICML 2017](https://proceedings.mlr.press/v70/guo17a.html).

### 4. Winner, method, round, and duration

Validate the decisive winner model first. For later method and duration forecasts, prefer a joint survival/competing-outcome model over disconnected classifiers whose probabilities contradict each other.

A practical first version uses discrete time intervals with probabilities for A KO/TKO, B KO/TKO, A submission, B submission, and survival. If the fight survives to the scheduled end, a decision head distributes that remaining probability. Add other settlement-relevant outcomes explicitly. All terminal outcomes must sum to one, and round/total probabilities must agree with them. Fit three- and five-round exposure correctly.

Begin with pooled statistical hazards or a small tree model. A neural competing-risks model is an optional later implementation, not a prerequisite. Round records can improve the observation model, but they do not create independent copies of the same fight outcome. Unobserved late rounds after an early finish are censored by termination, not evidence of zero late-round output.

### 5. Video and sequence learning after the tabular foundation

Video is a plausible source of differentiated information because conventional datasets do not measure many tactical variables in the original inventory. Use an existing encoder, validated fighter tracking, and human-labeled examples to extract observable features such as stance transitions, cage position, combinations, and successful stand-ups. Evaluate extraction error before asking whether those features improve forecasting.

Self-supervised video work such as VideoMAE supports transfer learning, while also showing that the pretraining domain matters. It is not a ready-made model of UFC ability. Only footage from earlier fights can enter a pre-fight forecast. Broadcast camera movement, occlusion, replay duplication, changing frame rates, and tracking mistakes must be accounted for. Do not report true punch force, exact 3-D speed, or physiological fatigue from unvalidated broadcast estimates. [Tong et al., VideoMAE, NeurIPS 2022](https://arxiv.org/abs/2203.12602).

If we test a sequence model, start with a small shared GRU or temporal convolution over prior bouts, including elapsed time, opponent strength, missingness, and exposure. Compare it directly with decayed statistical summaries. A large Transformer trained from scratch on these fight labels has no demonstrated justification. A pretrained model is a separate proposition and needs a training-contamination audit.

## How to determine whether it is actually better

**Primary target:** lower out-of-time log loss than a recalibrated market forecast using exactly the same decision-time information and bouts. Also report Brier score, calibration, annual/cohort stability, and paired uncertainty. Accuracy and AUC are secondary. Data-quality checks are gates, not optional diagnostics.

Use nested expanding temporal evaluation for development. Keep each event together. Fit feature selection, imputation, embeddings, priors, scalers, early stopping, calibration, and ensemble weights inside their allowed earlier windows. Repeated fighters across time are legitimate for forecasting known athletes, but add a cold-start analysis for unseen fighters; a fighter-disjoint split answers a different question from the main chronological split.

Our event-date bootstrap addresses within-event dependence but not every dependence induced by recurring fighters. Future inference should add calendar-block and repeated-fighter sensitivity analyses. The present descriptive intervals do not adjust away architecture selection, repeated experimentation, or reused outcomes.

Freeze one candidate, one evaluation horizon, and its intended use before the next genuinely unseen evaluation. Predeclare the primary metric, practical improvement threshold, confidence method, and review schedule. Determine sample size from paired loss variation and that threshold. A few winning events, a 30-day run, or the best of many repeatedly checked models is not sufficient evidence.

The historical odds are aggregated opening/closing ranges without executable quote timestamps. They support the recorded benchmark, not an assertion that the same probability was available at T−24h or at a named book. At deployment, use captured quotes at the chosen horizon; future closing odds belong in later evaluation, never in an earlier forecast's features.

Forecast quality and betting performance are separate acceptance questions. Any future paper evaluation needs recorded prices, actual availability, consistent settlement including voids, costs, and uncertainty. A better log loss does not automatically imply profitable selections. No wager or live-model change was made in this research.

## Build order and decision gates

| Order | Deliverable | Gate before adding complexity |
|---|---|---|
| 1 | Reproducible as-of data, current-time price snapshots, calibrated baseline | No future-information violations; deterministic replay |
| 2 | Scalar dynamic strength, then a small hierarchical skill model | Better chronological forecasts than Elo/decayed rates; stable sparse-history behavior |
| 3 | Logistic, shallow boosting, TabM, and eligible TabPFN comparison | Fixed budgets, same cohorts, earlier-only calibration; retain genuine incremental value |
| 4 | Frozen market correction or conservative blend | Fresh unseen evidence against same-horizon recalibrated prices |
| 5 | Coherent method/time model | Probability consistency and separate outcome validation |
| 6 | Video and sequence features | Reliable extraction and additional forecast value beyond the established model |

Use Python for offline training and reproducible evaluation. Version the data snapshot, feature specification, calibration, model artifact, and prediction horizon together. Keep inference behind a narrow probability interface that can be tested independently of the website. The current experiments ran on the Mac CPU; the initial tabular system does not require a large GPU cluster. Budget a suitable accelerator only for a measured foundation-model or video need.

The best result is not the most elaborate architecture. It is the most reliable probability estimate using information we truly had at the time, with complexity retained only when it demonstrably helps. The current work supplies a concrete comparison and a build path; it does not promise a particular accuracy or market edge.

## Reproduction and accompanying material

- Frozen comparison protocol: [UFC-ARCHITECTURE-RESEARCH-PROTOCOL.md](UFC-ARCHITECTURE-RESEARCH-PROTOCOL.md).
- Implementation contract and acceptance gates: [UFC-MODEL-BUILD-SPEC.md](UFC-MODEL-BUILD-SPEC.md).
- Code: `scripts/ufc/architecture_research/`; invariants: `tests/test_ufc_architecture_research.py`.
- Full local output: `reports/research/ufc-architecture/`; curated small evidence: `docs/evidence/ufc-architecture/`.
- Earlier study and provenance: [UFC-VARIABLE-STUDY.md](UFC-VARIABLE-STUDY.md).

Research and implementation choices in the proposed architecture are our synthesis of the cited work and the local evidence. None of the cited authors or data providers endorsed this system.

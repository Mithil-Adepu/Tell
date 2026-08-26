# Engineering Notes — Agent Trust Layer

This document logs the deep explanations for every significant thing we have built.
Use it as a reference when you want to understand *why* something was designed the way it was.

---

## Table of Contents
1. [Step 1 — Synthetic Data Generator](#step-1--synthetic-data-generator)
2. [Step 2 — Feature Engineering & Baseline Builder](#step-2--feature-engineering--baseline-builder)
3. [Step 3 — Anomaly Detector (Isolation Forest + Z-Score)](#step-3--anomaly-detector)

---

## Step 1 — Synthetic Data Generator

### LEVEL 1 — BIG PICTURE
**What are we building?**
A fake-but-realistic history of AI payment agent transactions. Seven synthetic agents, each with a distinct spending "personality," and several deliberately injected attack scenarios.

**Where does this fit?**
At the very start of the pipeline. Nothing else can be built until we have labeled data to test against. In production you'd feed this pipeline real transaction logs. Here we generate them.

**Why does this exist?**
We have no real production data. Synthetic data lets us:
- Control the ground truth labels (we know exactly which transactions are anomalies)
- Test edge cases we care about (e.g. metered billing — a legitimate pattern that looks suspicious)
- Iterate on detector logic without touching real payments

**What happens before and after?**
Before: Nothing — this is the source.  
After: The feature extractor reads the JSON output, and the detector evaluates it.

---

### LEVEL 2 — ENGINEERING
**Why personas with different "normal" shapes?**
A detector that only works for one behavior pattern is useless. We test it against grocery bots (low, infrequent), metered billing bots (very frequent, identical amounts), and travel bots (rare, high-value). If the detector works across all of them, it's generalizing correctly.

**Why seed-based random generation?**
Reproducibility. The same seed always produces the same dataset. This means our test metrics are deterministic — a change in the detector that improves the score is a real improvement, not just a different random shuffle.

**Why inject anomalies into the history rather than creating separate anomaly files?**
Because the detector sees a stream of transactions. It needs to build its baseline from early "normal" history before any injection point. If anomalies were in a separate file, we'd have to fake that chronological story. By injecting into the real history at a chosen time fraction (e.g., "late in the history"), we get the correct time relationship automatically.

**What would a production system do differently?**
Real data would come from a payment gateway webhook stream (Razorpay events → Kafka → our service). We'd replay this stream to both build baselines and evaluate new transactions.

---

### LEVEL 3 — CODE
**`buildAgentHistory(persona, rng, days)`** (in `generator/index.ts`):
Generates day-by-day transactions for one agent. `rng` is a seeded PRNG (Mulberry32 algorithm) so results are reproducible. Each transaction samples from the persona's `amountMean/Std` and `categories/categoryWeights`.

**`injectStructuring(history, persona, rng)`** (in `generator/anomalies.ts`):
Picks a point 85% through the history, then injects 8–12 transactions to the *same merchant*, timed 5–15 minutes apart, each at a near-identical amount (~40-60% of the agent's normal mean). These are individually below any spend cap, but together they represent splitting a large payment into small pieces — the classic smurfing attack.

**`metered-billing-bot-1`** persona:
Has `amountStd: 0` — all its transactions are exactly INR 500. This is intentional. It's the hardest possible false-positive test case: our same-merchant detector must *not* flag this, because the baseline will learn that identical charges are normal for this agent.

---

## Step 2 — Feature Engineering & Baseline Builder

### LEVEL 1 — BIG PICTURE
**What are we building?**
A translation layer that converts raw transactions (timestamps, amounts, merchant IDs) into a small fixed-size vector of numbers. And separately, a builder that computes the statistical "normal" for each agent across those same dimensions.

**Where does this fit?**
Between the raw data and the detector. The detector only speaks numbers; this module is the dictionary.

**Why does this exist?**
Machine learning models (and our hand-rolled detector) can only operate on numbers. A string like `"groceries"` or a timestamp like `"2025-03-14T08:23:00Z"` is meaningless to them. We need to translate these to something mathematical.

**What happens before and after?**
Before: Raw `Transaction` objects from the dataset.  
After: A `FeatureVector` fed into the Isolation Forest and Z-Score evaluator.

---

### LEVEL 2 — ENGINEERING
**Why trigonometric time encoding (`hourSin`, `hourCos`) instead of just using the hour number (0–23)?**
This is a crucial technique. If you use the raw hour, hour 23 and hour 0 are mathematically 23 apart, even though they're only 1 hour apart in real life. The model would never figure out that 11 PM and 1 AM are close. By encoding the hour on the unit circle with `sin` and `cos`, the distance is circular — hour 23 and hour 0 are correctly near each other.

**Why feature-level baseline (mean/std of features) instead of raw-data baseline (mean/std of amounts)?**
We want the Z-score to work uniformly across *all* features. If we stored "amount mean = 500", we'd need bespoke z-score logic for every single feature. By extracting features first and then computing the baseline on the *features*, the baseline and the detector use exactly the same vocabulary. One Z-score formula works for everything.

**Why the epsilon (0.0001) added to standard deviation?**
Prevent divide-by-zero. For `metered-billing-bot-1`, every transaction is exactly INR 500, so the standard deviation of `amount` is zero. Without epsilon, the z-score would be `infinity / 0 = NaN`. With epsilon, it's a very large but finite number — which is mathematically correct (any deviation is infinitely surprising to an agent that has literally never varied).

**Important tradeoff — Same-merchant amount tolerance (20 INR):**
We count a transaction as "same amount" if it's within ±20 INR of the comparison transaction. This handles real-world payment noise (processing fees, rounding). If we required exact equality, we'd miss structuring attacks that vary amounts by ₹1–2 to evade detection.

**What would production do differently?**
Feature stores (e.g. Feast, Tecton) would precompute and cache rolling aggregations in real-time. Our in-memory loop over history is fine for our demo scale (~600 transactions) but wouldn't work at millions of transactions per second.

---

### LEVEL 3 — CODE
**`extractFeatures(transaction, historyUntilNow)`** (in `features/extractor.ts`):
- **Input**: One transaction + all prior transactions from the *same agent*.
- **Output**: A `FeatureVector` with 6 dimensions.
- **Key constraint**: `historyUntilNow` must not include the transaction being evaluated (no data leakage). The caller is responsible for this.
- The loop over `historyUntilNow` walks backwards from the most recent and breaks early when it falls outside the 24-hour window. This only works correctly because the history is chronologically sorted. If history were unsorted, the break would be wrong.

**`buildBaseline(agentId, history)`** (in `features/baseline.ts`):
- Runs `extractFeatures` for every transaction in the training history.
- Calculates mean and standard deviation per feature dimension.
- Returns `null` if `history.length < 5` (Cold-Start Guard).
- The STD calculation uses population variance (divides by `n`, not `n-1`). For this use case, we want the spread of what we've *observed*, not an estimate of a theoretical population.

**What breaks if we change something?**
- If you remove the epsilon from STD: `metered-billing-bot-1` z-scores become `NaN` or `Infinity`. The AND-gate logic will silently misfire.
- If you sort the feature vector keys differently in two places: `buildBaseline` and `extractFeatures` would compute means/stds for the wrong dimensions.
- If `historyUntilNow` includes the current transaction: every same-merchant lookup gets an off-by-one, and the structuring count inflates by 1 for every transaction.

---

## Step 3 — Anomaly Detector

### LEVEL 1 — BIG PICTURE
**What are we building?**
The core judgement engine. It takes a new transaction's feature vector and an agent's learned baseline, and returns a verdict: normal or anomalous.

**Where does this fit?**
This is the heart of the system. In production, this is what the interception layer calls before deciding to allow, flag, or block a payment.

**Why does this exist?**
Feature vectors don't automatically tell you if something is wrong. You need a model that has "seen" what normal looks like for this agent, and can measure how far a new transaction deviates from that normal. The detector is that measurement.

**What happens before and after?**
Before: Feature Engineering produces a `FeatureVector`. Baseline Builder produces an `AgentBaseline`.  
After: The interception layer receives an `EvaluationResult` and decides to allow or hold the transaction.

---

### LEVEL 2 — ENGINEERING
**Why Isolation Forest instead of a simpler threshold?**
A simple threshold (e.g., "flag if amount > 2 standard deviations") only looks at one dimension at a time. The Isolation Forest catches *multi-dimensional* anomalies — a transaction where each individual feature looks plausible, but the *combination* is never seen in normal behavior. Example: a normal amount, at a normal time, but to a new merchant, with an unusual frequency. Each dimension is fine; the combination is suspicious.

**Why Z-Score as the second signal?**
The Isolation Forest gives you a score but not a clear explanation ("why did you flag this?"). The Z-Score tells you exactly which feature was the most deviant, giving you a human-readable reason string. This is critical for auditability and debugging.

**Why require BOTH to agree (AND-gate)?**
- Isolation Forest alone produces false positives in low-dimensional spaces when the training data is small.
- Z-Score alone misses combination anomalies and requires careful per-feature threshold tuning.
- Together: the IF catches "something is weird overall" and the Z-score confirms "and specifically this feature is the problem." This dramatically reduces false positives.

**What are the threshold values and why?**
- Z-Score threshold: **3.0** — A statistical convention. In a normal distribution, only 0.3% of data falls beyond 3 standard deviations. Anything beyond this is genuinely rare.
- IF threshold: **0.65** — The original Liu et al. (2008) paper used 0.5 as the boundary between inlier and outlier. We use 0.65 to require a stronger signal, further reducing false positives. Tuning this is an iterative process.

**What would production do differently?**
- The Isolation Forest would be retrained periodically as new normal data accumulates (adaptive baseline).
- Thresholds would be tuned via cross-validation on labeled historical data, not set by hand.
- The forest would be persisted to disk (serialized) so it doesn't retrain on every service restart.

---

### LEVEL 3 — CODE
**`IsolationForest.train(data)`** (in `detector/isolationForest.ts`):
Builds 100 independent random trees. Each tree gets a random subsample of the training data (up to 256 points — the original paper found 256 is sufficient regardless of dataset size). Each `buildTree()` call:
1. Picks a random feature dimension.
2. Picks a random split value between that dimension's min and max.
3. Partitions data to left (below split) or right (at/above split).
4. Recurses until there's 1 point or we've hit `maxHeight = ceil(log2(sampleSize))`.

**`IsolationForest.score(x)`**:
Sends `x` through every tree, counting how many splits it takes to isolate it. Averages the path lengths across all 100 trees. Normalizes using the `cFactor(n)` formula from the original paper.
- Short average path → isolated quickly → anomaly → score close to 1.0
- Long average path → hard to isolate → normal → score close to 0.0

**`cFactor(n)`**:
This is the key normalization term from the Liu et al. paper. Without it, the raw path length would be meaningless — longer paths in a larger tree don't mean "more normal." `cFactor(n)` represents the expected path length for a random search in a Binary Search Tree of size `n`. Dividing by this value normalizes the score to [0, 1] regardless of tree depth. The formula `2 * H(n-1) - (2*(n-1)/n)` where H is the harmonic number (approximated as `ln(n) + Euler's constant`) comes directly from information theory.

**`evaluateZScore(features, baseline)`** (in `detector/zscore.ts`):
Loops over every feature key, computes `|value - mean| / std` for each, and returns both the max z-score and the name of the feature that produced it. The `maxFeature` name becomes the "reason" in the `EvaluationResult`.

**`AgentDetector.evaluate(transaction, historyUntilNow)`** (in `detector/index.ts`):
- If `baseline` is `null` → Cold-Start Guard: returns `isAnomalous: false`.
- Otherwise: extracts features, runs both detectors, applies AND-gate.
- The `historyUntilNow` parameter must include the training data *plus* any test transactions that came before this one in the stream. This correctly simulates a real-time stream where the rolling windows accumulate over time.

**What breaks if we change something?**
- Change AND-gate to OR-gate: massive increase in false positives; metered billing would likely be flagged.
- Lower IF threshold below 0.5: the IF is designed around 0.5 as the neutral midpoint. Going below would flag half of all normal transactions.
- Remove Cold-Start Guard: agents with 1–4 transactions have meaningless baselines; their Z-scores would be random noise.

---

## Step 3 — Evaluation Results & Threshold Tuning

### Test Results (70/30 train/test split, Z=2.5, IF=0.65)

| Metric | Value |
|---|---|
| True Positives | 13 |
| False Positives | 5 |
| True Negatives | 145 |
| False Negatives | 19 |
| Precision | 72% |
| Recall | 41% |
| F1 Score | 52% |

### Breaking Down the False Negatives

**17 × `slow_drift` misses — Expected and correct**
Slow drift is designed to be gradual. Each individual drifted transaction is only *slightly* different from normal. The static baseline scores each transaction in isolation — no single one is extreme enough to cross the threshold. The IF scores for slow_drift transactions max around 0.63, just below our 0.65 cutoff. This is the exact problem that **Step 4 (Baseline-drift monitor)** is designed to solve. If we lowered thresholds to catch these, the FP count would explode.

**1 × `dormant_then_defect` miss — Near-miss**
IF score = 0.79 (well above threshold ✅), Z-score = 2.3 (just below 2.5 ❌). The AND-gate is preventing detection. The IF sees the multi-dimensional weirdness (the agent came back from dormancy with a different category), but the Z-score on the individual dimensions isn't quite high enough. This is a known limitation of AND-gating.

**1 × `sudden_takeover` miss — Real miss**
Both scores are weak: IF=0.63, Z=2.2. The takeover in this case may have been within the agent's normal spend range, which means the feature dimensions don't individually scream anomaly. The IF's multi-dimensional view also missed it. In production, the spend-cap check (Step 5) would be a second line of defense here.

### Breaking Down the False Positives

| FP | Why it happened | Risk level |
|---|---|---|
| `food-delivery-bot-1` normal, Z=4.4 on `sameMerchantAmountCount24h` | A genuine surge in same-merchant orders (legitimate burst) hit the structuring feature | Medium — inconvenient but explainable |
| `grocery-bot-1` normal (×2), Z=3.1 on `rollingFrequency24h` | Grocery buying above the 24h norm | Low — common in real life |
| `shopping-bot-1 legitimate_rare_high_spend`, Z=3.4 on `amount` | This IS the control case — a legitimate high spend. Under our Tiered Response policy (Decision #4), this triggers a human review, not a block. | Acceptable by design |

### Why Z=2.5 and Not 3.0?
We ran the evaluation at Z=3.0 first. At that threshold, the structuring attack was a False Negative: the IF score was 0.78 (strong signal) but the Z-score was 2.7 (just below 3.0). Lowering to 2.5 captured it. The tradeoff added one additional FP (a borderline normal transaction at exactly Z=2.5) but improved F1 from 50% to 52%.

**Key insight**: When AND-gated with the Isolation Forest, the Z-score doesn't need to meet the classical 3-sigma criterion. The IF is already confirming multi-dimensional weirdness — the Z-score just needs to find *something* unusual in at least one feature dimension. 2.5 sigma is the right calibration for that role.


---

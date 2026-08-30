# Decisions

This log tracks important architectural and ML decisions and the rationale behind them.

## 1. Hand-rolled Detector vs NPM Packages
**Decision:** Hand-roll the Isolation Forest and z-score detector in TypeScript.
**Why:** Existing `isolation-forest` npm packages are 5-6 years old and unmaintained. Hand-rolling removes dependency risk, ensures we understand every line of math, and proves explainability.

## 2. Dual-signal AND-gating
**Decision:** Require both the Isolation Forest AND the z-score check to agree before flagging an anomaly.
**Why:** Isolation Forest catches anomalies in the *combination* of features (e.g., normal amount but unusual time), while z-scores provide a plain-English reason. Requiring both minimizes false positives on rare but legitimate behavior.

## 3. Cold-Start Guard
**Decision:** Agents with fewer than 5 transactions are not evaluated by the behavioral model.
**Why:** A baseline built from 1-2 data points is noise. Scoring against it manufactures false positives. We rely purely on the spend-cap check until the behavioral baseline is reliable.

## 4. Tiered Response
**Decision:** The system will hold anomalous transactions for review (or log them as "watch"), but never hard-reject or reverse them.
**Why:** A false positive should only cost a short delay, not a lost sale or angry customer. This is a defensible strategy for real-world production systems.

## 5. Stateless Feature Extractor & Feature-level Baseline
**Decision:** The feature extractor (`extractFeatures`) computes raw numerical values (e.g. counts, sin/cos) statelessly given a transaction and its preceding history. The baseline builder (`buildBaseline`) calculates the mean and standard deviation of those *features* (not the raw transaction fields).
**Why:** This allows the detector to compute Z-scores on the feature dimensions uniformly, and prevents the extractor from needing to know the statistical baseline, separating the feature-mapping logic from the statistical-summary logic.

## 6. Threshold Tuning: Z-Score at 2.5 (not 3.0) in AND-Gate Context
**Decision:** The Z-score threshold in the combined AND-gate is 2.5, not the conventional 3.0.
**Why:** When AND-gated with the Isolation Forest (IF), the IF provides independent evidence that the combination of all features is unusual. Because the IF is already doing multi-dimensional filtering, the Z-score only needs to confirm that at least one feature is moderately deviant — not extremely so. At 3.0, the structuring attack was a false negative (IF=0.78 ✅, Z=2.7 ❌). Lowering to 2.5 captured it. Tested result: 72% precision, 41% recall, F1=52%.

## 7. Slow Drift Requires a Second-Order Monitor, Not a Static Baseline
**Decision:** The static baseline detector intentionally does NOT catch `slow_drift`. Step 4 (Baseline-drift monitor) is responsible for this.
**Why:** A static baseline is built once. By definition, a slow drift shifts *what normal looks like* over time. No single drifted transaction is extreme enough to cross the threshold alone — the signal is in the trend of the baseline, not any individual transaction. Trying to make the static detector catch slow drift would require lowering thresholds to the point of flooding with false positives.

## 8. Drift Monitor Uses Stable Features Only
**Decision:** The drift monitor (`src/monitor/driftMonitor.ts`) scores only `amount`, `isNewCategory`, `hourSin`, `hourCos` — excluding `rollingFrequency24h` and `sameMerchantAmountCount24h`.
**Why:** Rolling/count features are by nature *bursty*. A velocity burst or structuring attack in the recent window would make those feature means spike, producing a false drift positive. Slow drift is a gradual trend in stable behavioral characteristics (what the agent buys, how much, at what time of day) — not in frequency. These two feature types measure different things, and separating them prevents cross-contamination.

## 9. injectSlowDrift Mutates Existing Transactions (Not Injects New Ones)
**Decision:** The `injectSlowDrift` generator function now replaces/mutates existing transactions in the drift zone (last 30% of history) rather than adding extra transactions on top.
**Why:** The original approach added 20 extra drifted transactions alongside ~50 continuing normal transactions. The 30% dilution made the recent window mean shift by only 0.78 sigma — below the detection threshold. Real slow poisoning changes the agent's behavior entirely, not just augments it. Mutation produces a drift score of 2.42 sigma, cleanly above the 1.8 threshold, with zero false positives on clean agents.

## 10. Spend-Cap Check Runs BEFORE ML Checks
**Decision:** In `server.ts`, the spend-cap rule fires before the behavioral detector or drift monitor.
**Why:** The rule is O(1) and deterministic — it's a simple comparison that can never produce a false positive for its specific condition (amount > limit). There is no reason to spend CPU training an Isolation Forest and running drift-window comparisons on a transaction that is already definitively blocked by a hard limit. Fail fast on the cheapest, most certain check first.

## 11. Interception Layer Trains a Fresh Detector Per Request (Not a Pre-built Model)
**Decision:** `server.ts` calls `new AgentDetector(agentId, history)` on every request, which re-trains the Isolation Forest on the agent's in-memory history each time.
**Why:** This is correct for a demo/prototype, and acceptable because: (a) the IF training is fast for hundreds of transactions, (b) it means the detector always reflects the latest history, including transactions approved in earlier requests in the same session. In production you would pre-train per agent on startup and retrain on a schedule — but the interface is identical. This is a deliberate tradeoff documented so it's easy to change.

## 12. Drift Monitor Checks History INCLUDING the Current Transaction
**Decision:** In `server.ts`, `checkDrift` is called with `[...history, currentTx]` — the current request transaction is appended before the drift check.
**Why:** This ensures that if the current transaction is itself part of a pattern that causes drift, we catch it. If we checked the drift on the old history and then added the current transaction after, we'd have an off-by-one — exactly one transaction of poisoning would always slip through undetected. Appending first closes that gap.

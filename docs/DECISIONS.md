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

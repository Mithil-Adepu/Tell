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

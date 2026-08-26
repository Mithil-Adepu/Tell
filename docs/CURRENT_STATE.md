# Current State

## Implementation State
- **Step 3 (Anomaly Detector) is complete.**
- Built `src/detector/` with three modules: hand-rolled `IsolationForest`, `zscore` evaluator, and orchestration in `index.ts`.
- Thresholds: Z-score > 2.5 AND Isolation Forest > 0.65 (dual AND-gate).
- Evaluation results (70/30 train/test split):
  - Precision: 72%, Recall: 41%, F1: 52%
  - 4 FPs on borderline normal transactions (acceptable)
  - 17/20 FNs are `slow_drift` — intentionally hard; Step 4 (Baseline-drift monitor) exists for this
  - Structuring attack is correctly detected ✅
  - Metered-billing control case passes cleanly ✅

## Immediate Next Step
- **Step 4: Baseline-drift monitor.**
- Detect when an agent's baseline itself is slowly shifting — this is the mechanism that catches `slow_drift`.

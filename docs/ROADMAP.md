# Roadmap

This roadmap tracks the 10-step build order defined in the project blueprint.

- [x] 1. **Synthetic data generator**: Agents, normal histories, and labeled anomaly scenarios.
- [x] 2. **Feature engineering + baseline builder**: Turn raw transactions into per-agent baselines.
- [x] 3. **Detector**: Isolation Forest + per-feature scoring, iterated until precision/recall are defensible.
- [x] 4. **Baseline-drift monitor**: Second-order check for slow poisoning.
- [x] 5. **Interception layer + spend-cap check**: Wire the detector into an actual request-blocking service.
- [x] 6. **Audit trail**: Log everything, including evidence that checks ran.
- [x] 7. **Evaluation harness + results table**: Lock in honest metrics, including false-positive control cases.
- [x] 8. **Demo agent + live hijack scenario**: Build after the core pipeline is solid.
- [~] 9. **Dashboard**: *Skipped.* (CLI output is clearer for the ML pitch).
- [x] 10. **Rehearse**: Explicitly rehearse the failure-case demo.

## Beyond the Prototype (Production)

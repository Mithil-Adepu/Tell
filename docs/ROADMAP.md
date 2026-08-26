# Roadmap

This roadmap tracks the 10-step build order defined in the project blueprint.

- [x] 1. **Synthetic data generator**: Agents, normal histories, and labeled anomaly scenarios.
- [ ] 2. **Feature engineering + baseline builder**: Turn raw transactions into per-agent baselines.
- [ ] 3. **Detector**: Isolation Forest + per-feature scoring, iterated until precision/recall are defensible.
- [ ] 4. **Baseline-drift monitor**: Second-order check for slow poisoning.
- [ ] 5. **Interception layer + spend-cap check**: Wire the detector into an actual request-blocking service.
- [ ] 6. **Audit trail**: Log everything, including evidence that checks ran.
- [ ] 7. **Evaluation harness + results table**: Lock in honest metrics, including false-positive control cases.
- [ ] 8. **Demo agent + live hijack scenario**: Build after the core pipeline is solid.
- [ ] 9. **Dashboard**: Only as much as needed to make the demo legible.
- [ ] 10. **Rehearse**: Explicitly rehearse the failure-case demo.

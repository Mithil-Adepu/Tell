# Current State

## Implementation State
- **Step 1 (Synthetic data generator) is complete.** 
- The `/src/generator/` directory successfully generates 120 days of normal history for 5 personas, injecting 6 labeled anomaly scenarios.
- The output is available in `/data/dataset.json` and `/data/dataset.csv`.
- The repository perfectly aligns with the `project-blueprint.md`.

## Immediate Next Step
- **Step 2: Feature engineering + baseline builder.**
- We need to write the logic that parses the raw transactions in `/data/dataset.json` and converts them into numerical feature vectors (e.g., amount, time-of-day deviation, categorical novelty, rolling frequency).
- We also need to build the baseline summaries (mean, standard deviation, seen categories) for each agent based on their history.

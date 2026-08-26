# Current State

## Implementation State
- **Step 1 (Synthetic data generator) is complete.** 
- We have 7 personas, including the new "Structuring/smurfing" attack persona (`travel-booking-bot-1`) and the control case persona (`metered-billing-bot-1`).
- The generator produces a dataset of ~600 transactions with all 7 labeled test scenarios.

## Immediate Next Step
- **Step 2: Feature engineering + baseline builder.**
- We need to write the logic that parses the raw transactions in `/data/dataset.json` and converts them into numerical feature vectors. This will now include the "rolling count of identical same-merchant transactions".
- We also need to build the baseline summaries for each agent based on their history.

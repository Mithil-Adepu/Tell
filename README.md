# Agent Behavioral Trust Layer

**Razorpay Buildathon — Track 02: AI Risk Manager**

A detector that watches an AI payment agent's own transaction history and flags actions that are technically within its authorized spend limit but statistically inconsistent with how that specific agent normally behaves — catching a hijacked or manipulated agent that spend-cap-only systems (already live in production elsewhere) would wave straight through.

See `project-blueprint.md` for the full architecture, design rationale, and honest limitations.

## Status

- [x] Synthetic agent + transaction generator (this step)
- [ ] Feature engineering + per-agent baseline builder
- [ ] Detector (hand-rolled Isolation Forest + z-score, AND-gated)
- [ ] Baseline-drift monitor
- [ ] Interception layer (Express/Fastify)
- [ ] Audit trail
- [ ] Evaluation harness
- [ ] Demo agent (live LLM hijack scenario)
- [ ] Dashboard

## What's built so far: the data generator

Seven personas, each with a genuinely different "normal" shape (frequency, amount range, categories, active hours):

| Agent | Behavior | Spend cap |
|---|---|---|
| `grocery-bot-1` | Reorders groceries every other day | ₹2,000 |
| `subscription-bot-1` | Pays subscriptions ~weekly, very low variance | ₹1,500 |
| `shopping-bot-1` | General shopping, wide amount spread | ₹5,000 |
| `food-delivery-bot-1` | Near-daily lunch/dinner orders | ₹1,000 |
| `utility-bot-1` | A handful of bill payments a month | ₹4,000 |
| `travel-booking-bot-1` | Occasional varied travel bookings | ₹20,000 |
| `metered-billing-bot-1` | Frequent identical hourly/daily payments | ₹10,000 |

Each agent gets 120 days of normal history, **one assigned anomaly scenario** (so the demo maps cleanly — "watch grocery-bot get hijacked via sudden takeover"), and **one legitimate rare high-spend control case** (for honest false-positive testing).

| Agent | Assigned scenario | Real-world precedent |
|---|---|---|
| `grocery-bot-1` | Sudden takeover | General compromised-agent pattern |
| `subscription-bot-1` | Confused deputy | Grok–Bankrbot incident |
| `shopping-bot-1` | Velocity burst | Industry-flagged human-tuned-tool blind spot |
| `food-delivery-bot-1` | Slow drift | ElizaOS memory-poisoning research |
| `utility-bot-1` | Dormant-then-defect | Supply-chain compromise pattern |
| `travel-booking-bot-1` | Structuring / smurfing | Traditional banking fraud pattern |
| `metered-billing-bot-1` | Frequent same-merchant/same-amount | Control case for baseline evaluation |

Each scenario deliberately stresses a different combination of signals (amount, category, frequency, time-of-day), so the eventual evaluation can honestly report which attack shapes get caught and which don't — rather than one blended accuracy number.

## Running it

```bash
npm install
npm run generate
```

This writes `data/dataset.json` (full fidelity, what the rest of the pipeline will consume) and `data/dataset.csv` (for a quick human glance), and prints a summary to the console. It's seeded (`SEED = 42` in `src/generator/index.ts`), so the same command always produces the exact same dataset — useful for re-testing and for the demo.

## Project layout

```
src/
  types/index.ts          # shared types: AgentPersona, Transaction, AnomalyType
  utils/random.ts         # seeded RNG, gaussian sampler, weighted choice
  generator/
    personas.ts           # the 5 agent persona definitions
    normalHistory.ts       # generates realistic unlabeled "normal" transactions
    anomalies.ts           # the 6 labeled scenario injectors
    index.ts               # orchestrates generation, writes data/
data/
  dataset.json             # generated output (regenerate anytime with npm run generate)
  dataset.csv
```

## A note on ground truth

Every transaction is labeled (`isAnomaly`, `anomalyType`) in the generated data — but that's ground truth for evaluation only. The detector, when it's built, must never be given these labels as input; it only ever sees the same fields a real interception layer would see (amount, category, merchant, timestamp, agent ID).

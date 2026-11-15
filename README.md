# Tell — Agent Behavioral Trust Layer

**Razorpay Buildathon · Track 02: AI Risk Manager**

> *Stop the AI agent from spending money it shouldn't — not just above the cap, but in ways that don't look like itself.*

Tell is a behavioral interception layer that sits between an AI payment agent and its payment tool. Before any money moves, it checks whether the transaction is consistent with how that specific agent has behaved historically — catching hijacked, manipulated, or drifting agents that spend-cap-only systems miss entirely.

![Tell Architecture Diagram](./architecture.jpg)

---


## The Problem

Existing fraud defenses do two things before allowing an AI agent to pay:
1. **Identity check** — is this really the agent it claims to be?
2. **Spend cap check** — is the amount under the configured limit?

If both pass → payment goes through. That's it.

This is how a live AI agent on X was compromised and stole **$150,000–200,000** in 2026 (Grok/Bankrbot): the payment was authenticated, under the limit, and no system asked whether the behavior matched the agent's history.

Tell asks that third question.

---

## How It Works

Every incoming payment tool call passes through three checks:

```
AI Agent (tool call: { amount, category, merchantId })
        │
        ▼
┌───────────────────────────────────────────┐
│  Check 1 │ Spend Cap        deterministic │  ← hard block if over limit
│  Check 2 │ Behavioral ML    AND-gate      │  ← Isolation Forest + Z-Score
│  Check 3 │ Drift Monitor    distributional│  ← sliding window mean-shift
│  Always  │ Audit Log        forensic      │  ← every decision, every field
└───────────────────────────────────────────┘
        │               │
      ALLOW           BLOCK
```

**Check 2 — Behavioral detector:** Extracts 6 features (amount Z-score, hour sin/cos, 24h rolling frequency, same-merchant-same-amount count) and scores them through a hand-rolled Isolation Forest AND a Z-score test. Both must agree it's anomalous to block — reducing false positives without sacrificing recall.

**Check 3 — Drift monitor:** Compares the distribution of the agent's recent transactions against its historical baseline, per merchant category. Catches slow memory-poisoning attacks (ElizaOS pattern) that no per-transaction system can see.

**Key architectural decision — per-(agent × category) baselines:** A general-purpose agent handling groceries + travel + utilities has a combined amount std of ~₹4,200. A ₹12,000 grocery attack would score only 2.3σ — missed. With per-category baselines, the same attack scores **63.6σ** against the grocery baseline — caught.

---

## Agents & Attack Scenarios

8 synthetic agents across 7 attack types, 120 days of history each:

| Agent | Normal Behavior | Attack Scenario | Real-World Precedent |
|---|---|---|---|
| `grocery-bot-1` | Groceries every ~2 days, ₹370–730 | Sudden takeover | General compromised-agent pattern |
| `subscription-bot-1` | Weekly subscription renewals, low variance | Confused deputy | Grok/Bankrbot incident |
| `shopping-bot-1` | Clothing + electronics, wide spread | Velocity burst | Industry-flagged blind spot in rule-based tools |
| `food-delivery-bot-1` | Near-daily food orders | Slow drift | ElizaOS Princeton memory-poisoning research |
| `utility-bot-1` | Monthly bill payments | Dormant-then-defect | Supply-chain compromise pattern |
| `travel-booking-bot-1` | Occasional travel, ₹8k–16k | Structuring / smurfing | Classic banking fraud adapted for AI agents |
| `metered-billing-bot-1` | Identical hourly cloud payments | *(false-positive control)* | Tests that high-frequency same-amount is not wrongly flagged |
| `general-agent-1` | All 8 categories in one agent | Cross-category amount confusion | The multi-purpose agent blindness problem |

---

## Evaluation Results

Tested on a 30% held-out test split (temporal order preserved, seed 999):

| Attack Type | Precision | Recall | F1 |
|---|---|---|---|
| `sudden_takeover` | 100% | 100% | **100%** |
| `cross_category_amount_confusion` | 100% | 100% | **100%** |
| `dormant_then_defect` | 100% | 100% | **100%** |
| `structuring` | 100% | 75.0% | **85.7%** |
| `slow_drift` | 100% | 44.4% | **61.5%** |
| FP rate on normal transactions | — | — | 26.3% |
| FP rate on legitimate large purchases | — | — | 66.7% |

False-positive cost is reported honestly. The 26% FP rate is driven by cold-start conservatism (new categories with insufficient history → cautious block). Results verified across two independent seeds (42 and 999).

---

## Quickstart

```bash
# 1. Install dependencies
npm install

# 2. Generate the synthetic dataset (120 days × 8 agents × 7 attack types)
npm run generate

# 3. Start the interception server (port 3000)
npm run server

# 4. Run the live demo — hijacks an agent mid-session and shows the block
npm run demo

# 5. Run the full evaluation harness (precision / recall / F1 per attack type)
npm run eval
```

---

## All Scripts

| Script | Command | What it does |
|---|---|---|
| Generate dataset | `npm run generate` | Synthesizes 120-day history for all 8 agents, injects all 7 attack types, writes `data/dataset.json` and `data/dataset.csv` |
| Start server | `npm run server` | Starts the Express interception server on port 3000. Send POST `/intercept` with a tool call JSON body |
| Run demo | `npm run demo` | Runs a scripted live demo — sends normal transactions, then injects an attack, shows the block and audit log entry |
| Run eval | `npm run eval` | Runs the full evaluation harness over the 30% test split, prints a Markdown table of precision/recall/F1 per attack type |
| Test interceptor | `npm run test:interceptor` | Unit tests for the interception layer end-to-end |
| Test detector | `npm run test:detector` | Unit tests for the AgentDetector (per-category baselines + Isolation Forest) |
| Test drift | `npm run test:drift` | Unit tests for the drift monitor |
| Test features | `npm run test:features` | Unit tests for feature extraction |

---

## Interception API

**POST** `http://localhost:3000/intercept`

```json
{
  "agentId": "general-agent-1",
  "amount": 12000,
  "merchantCategory": "groceries",
  "merchantId": "merchant_bigbasket"
}
```

**Response (blocked):**
```json
{
  "decision": "BLOCK",
  "reason": "behavioral_anomaly",
  "evaluatedCategory": "groceries",
  "isolationForestScore": 0.94,
  "zScore": 63.6,
  "driftDetected": false
}
```

**Response (allowed):**
```json
{
  "decision": "ALLOW",
  "evaluatedCategory": "groceries"
}
```

---

## Project Layout

```
src/
  types/index.ts              # AgentPersona, Transaction, AnomalyType, FeatureVector, AgentBaseline
  utils/random.ts             # Mulberry32 seeded PRNG, Box-Muller gaussian, weightedChoice
  generator/
    personas.ts               # 8 agent persona definitions (7 specialized + general-agent-1)
    normalHistory.ts          # generates realistic unlabeled normal transactions per agent
    anomalies.ts              # 7 labeled attack scenario injectors
    index.ts                  # orchestrates generation, writes data/
  features/
    baseline.ts               # buildAllCategoryBaselines → Map<MerchantCategory, AgentBaseline>
    extract.ts                # extractFeatures(tx, history, baseline) → FeatureVector
    test.ts
  detector/
    isolationForest.ts        # hand-rolled Isolation Forest (100 trees, seeded)
    index.ts                  # AgentDetector — per-category baselines + IF + Z-score AND-gate
    test.ts
  monitor/
    driftMonitor.ts           # checkDrift — per-category sliding window mean-shift
    test.ts
  interceptor/
    server.ts                 # Express server — /intercept endpoint, orchestrates all checks
    test.ts
  audit/
    auditLog.ts               # SQLite audit trail — every decision logged with full evidence
  eval/
    harness.ts                # 70/30 train-test split, precision/recall/F1 per attack type
  demo/
    hijack.ts                 # scripted live demo — normal → attack → block
data/
  dataset.json                # generated dataset (regenerate anytime: npm run generate)
  dataset.csv                 # same data, CSV for quick inspection
audit.db                      # SQLite audit log (created on first server run)
project-blueprint.md          # full architecture, design rationale, honest limitations
```

---

## Design Notes

**Why hand-roll the Isolation Forest?** Every npm package for IF (`isolation-forest`, `ml-isolation-forest`) is 5+ years unmaintained with near-zero adoption. In a security-critical system, using an un-audited black-box is unacceptable. Hand-rolling means every line is explainable and auditable.

**Why an AND-gate (both detectors must agree)?** A single detector tuned for high recall has high false positives. AND-gating two independent systems (ML + statistics) keeps precision high while recall stays competitive — the right trade-off for a payment guard that needs to minimize false blocks.

**Why per-category baselines?** A multi-purpose agent's combined amount distribution is too wide for any per-transaction threshold to be meaningful. Per-category baselines preserve the tight distributions that make anomalies detectable.

**Ground-truth labels are evaluation-only.** Every transaction in `dataset.json` has `isAnomaly` and `anomalyType` labels — but these are never passed to the detector at runtime. The detector only ever sees what a real interception layer sees: amount, category, merchant, timestamp, agent ID.

---

## Tech Stack

| Layer | Choice | Why |
|---|---|---|
| Language | TypeScript + Node.js | Single language, full stack |
| Server | Express v5 | Minimal, zero-config |
| Database | better-sqlite3 | Synchronous, no external server, demo-safe |
| Runner | tsx | Runs `.ts` directly, no build step |
| ML | Hand-rolled | No viable maintained npm packages exist |
| Data | Synthetic (seeded) | Fully reproducible, no PII, consistent demos |

# Architecture

## Data Flow

```
LLM agent (reasons, decides to act)
        |
        v
Tool call emitted  — e.g. {"tool":"initiate_payment","amount":1900,"merchant":"X"}
        |
        v
INTERCEPTION LAYER (Our Code)
   |-- Spend-cap check (deterministic, "if amount > limit: block")
   |-- Behavioral-drift check (baseline + multi-feature scorer)
   |-- Baseline-drift monitor (is the baseline itself shifting too fast)
   |-- Audit trail (logs ran / result / reasoning)
        |
   -----+-----
   |         |
   v         v
ALLOWED    FLAGGED
   |         |
   v         v
Razorpay   Hold + audit log entry
test-mode  (simulated human-escalation event)
API call
```

## Core Tech Stack

| Layer | Choice | Rationale |
|---|---|---|
| Core Language | TypeScript / Node.js | Unified language across the stack; ML in Python is unnecessary for hand-rolled stats. |
| Detector Model | Hand-rolled Isolation Forest + z-score | Explainable, no dependency risk on unmaintained npm packages. |
| Interception Service | Express or Fastify | Lightweight, trivial to expose a `/tool_call` endpoint. |
| Storage | `better-sqlite3` or flat JSON | Zero setup, entirely sufficient for demo volumes. |
| Demo LLM Agent | Claude or GPT via SDK | Shows the real agent loop live, very persuasive. |
| Payment Execution | Razorpay test-mode API | Makes the pipeline feel real and end-to-end. |

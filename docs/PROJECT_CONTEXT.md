# Project Context

## What are we building?
An Agent Behavioral Trust Layer — a detector that watches an AI payment agent's transaction history and flags actions that are technically within its authorized spend limit but statistically inconsistent with its normal behavior.

## Why does this component exist?
Current payment systems check *permission* (e.g., spend caps), but not *pattern*. A hijacked or manipulated agent can make authorized but highly anomalous transactions, as seen in real-world incidents like the Grok/Bankrbot theft and ElizaOS memory-poisoning research. This system catches those blind spots.

## Scope

### In Scope
- A behavioral baseline per synthetic agent, learned from its own history.
- A detector scoring new transactions across multiple dimensions.
- A deterministic spend-cap policy check.
- An interception layer sitting between the agent's request and the payment execution.
- A baseline-drift monitor to catch slow poisoning.
- A full audit trail.
- A live demo with a real LLM agent.
- Honest evaluation metrics (precision, recall, false-positive cost).

### Out of Scope
- Real UPI/card-network integration (already solved by Razorpay/Pine Labs).
- Universal adapters across all AI platforms (we control our own clean interface).
- Transformer/deep-learning detectors (insufficient synthetic history, less explainable).
- Catalog-readiness auditor / revenue-recovery agents (kept as "what's next").

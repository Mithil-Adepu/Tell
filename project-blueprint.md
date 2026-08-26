# Agent Behavioral Trust Layer — Project Blueprint

**Track:** 02 — AI Risk Manager
**One-line pitch:** A detector that watches an AI payment agent's own transaction history and flags actions that are technically within its authorized spend limit but statistically inconsistent with how that specific agent normally behaves — catching a hijacked or manipulated agent that spend-cap-only systems (already live in production elsewhere) would wave straight through.

---

## 1. The problem, stated precisely

Every agentic-payment system currently shipping (Razorpay + NPCI's live pilot, Pine Labs' Grantex, Visa TAP, Mastercard Agentic Tokens) answers two questions before letting an agent spend: *is this really the agent it claims to be*, and *is this action inside the pre-agreed limit*. Both are checked **at the moment of the transaction, against a fixed rule set.**

None of them ask a third question: *does this specific action still look like how this specific agent has actually behaved so far.* An agent that's placed twenty ₹200 food orders and suddenly tries a ₹1,900 one from a new merchant is fully authorized by every system above — the amount can even be under the cap — and nothing currently catches that it doesn't look like the same agent anymore.

This is not a hypothetical gap. Two real, documented 2026 incidents (Grok/Bankrbot on X — a live theft of ~$150–200K in tokens; ElizaOS — published Princeton/Sentient Foundation red-team research) both root-caused to exactly this: a system that checked *permission*, never *pattern*, and a poisoned or manipulated instruction sailed through because it was technically valid.

---

## 2. Scope — what this project is and isn't

**In scope, and being built:**
- A behavioral baseline per synthetic agent, learned from its own transaction history
- A detector that scores new transactions against that baseline across multiple dimensions
- A deterministic spend-cap/policy check sitting alongside the detector (minimal, not the focus)
- An interception layer that sits between "agent requests a payment" and "payment executes"
- A full audit trail, including evidence that checks actually *ran*, not just their outcome
- A baseline-drift monitor — flags when the baseline itself shifts too fast (the ElizaOS lesson)
- A live demo: a real LLM agent, given a manipulated instruction, attempting a payment; the interception layer catching it
- An honest evaluation: precision, recall, false-positive cost, on labeled synthetic data — including deliberately-planted *legitimate* rare high-spend events, to prove the detector doesn't just flag every outlier

**Explicitly out of scope, and why:**
- Real UPI/card-network integration — already solved and shipped by Razorpay/Pine Labs/Visa; rebuilding it adds risk and proves nothing new
- A universal adapter across every AI platform (OpenAI, Gemini, Claude) — you don't control any of their internals; build one clean interface *you* control instead, and claim only that
- A transformer/deep-learning detector — not enough synthetic history per agent to train one meaningfully in this timeframe, and it would be less explainable than a stats/ML baseline for no real gain
- Catalog-readiness auditor, revenue-recovery agent — good ideas, kept as "what's next" material, not built, to protect focus

---

## 3. Why this fits Track 2's actual bar

Track 2's stated bar: *honest metrics including false-positive cost; strictly defense-only, anything offense-capable is disqualified.*

This project's natural output **is** that metric — precision/recall/FP-cost falls out of the evaluation harness directly, it isn't retrofitted to satisfy the rubric. And the entire system only ever flags or blocks; it never generates attacks, exploits, or offense-capable output, at any point.

---

## 4. Architecture

```
LLM agent (reasons, decides to act)
        |
        v
Tool call emitted  — e.g. {"tool":"initiate_payment","amount":1900,"merchant":"X","agent_id":"grocery-bot-1"}
        |
        v
INTERCEPTION LAYER  (your code — the actual project)
   |-- Spend-cap check (deterministic, "if amount > limit: block")
   |-- Behavioral-drift check (baseline + multi-feature scorer)
   |-- Baseline-drift monitor (is the baseline itself shifting too fast)
   |-- Every check logged: ran / result / reasoning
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

**Why the LLM never touches money:** it can only output text — including a structured "tool call," which is still just text your code reads and decides whether to act on. This is the load-bearing fact of the whole design: there is always ordinary software between "the AI wants this" and "this happened," and that software is what you're building.

---

## 5. Core components

| Component | What it does | Why this design | Why not the alternative |
|---|---|---|---|
| **Synthetic agent + transaction generator** | Creates several fake agents, each with a realistic "normal" pattern (amount range, frequency, categories, time-of-day), then generates weeks of history | You control ground truth entirely — every anomaly is labeled, so you can measure precision/recall honestly | Real transaction data isn't available, and wouldn't be labeled anyway |
| **Anomaly injector** | Inserts labeled attack patterns into some agents' streams, modeled on real incident shapes (below) | Grounds your test cases in documented real-world attacks, not made-up toy cases — strong pitch material | Generic random noise as "anomalies" is easy to catch and proves nothing |
| **Feature engineering** | Converts each transaction into a small numeric vector: amount, merchant-category novelty, time-of-day deviation, rolling frequency (last hour/day), and rolling count of same-merchant/similar-amount transactions | Multi-dimensional scoring avoids the "big legitimate purchase looks identical to an attack" problem a single amount-based check has. The same-merchant count is evaluated strictly against the agent's own baseline, never as a global rule. | A single z-score on raw amount alone produces too many false positives on legitimate rare high-spend events |
| **Baseline builder** | Per-agent summary of normal behavior from history (mean/spread per feature, seen categories, seen time windows) | Cheap, explainable, updates naturally as more history accumulates | A single global baseline across all agents would miss that "normal" is different per agent |
| **Detector** | Hand-rolled Isolation Forest (built in plain TypeScript, no external package) **plus** a z-score check on the same features, run in parallel. A transaction is only flagged if **both agree** something's off | Isolation Forest catches anomalies that only show up as an unusual *combination* of features (nothing wrong alone, wrong together); the z-score gives a plain-English reason and acts as an independent floor. Requiring both to agree is the main lever against false positives | A transformer needs far more data than a hackathon's synthetic history can provide, and is a black box. Isolation Forest *alone* would work but gives no plain-English "why" for a flag. The existing npm Isolation Forest packages are 5-6 years old with almost no active users — hand-rolling it removes that dependency risk and means every line is understood and explainable, not just imported |
| **Cold-start guard** | Any agent with fewer than ~5 transactions of history skips behavioral scoring entirely — only the spend cap applies | A baseline built from 1-2 data points isn't a baseline, it's noise; scoring against it is how you manufacture false positives. This threshold matches real fraud-detection practice: behavioral engines aren't trusted until roughly 5-10 historical transactions, and are only "fully utilized" past a few dozen | Scoring every agent from transaction 1 would flag normal early behavior constantly, since there's nothing yet to compare it to |
| **Tiered response** | Mild multi-feature deviation → logged as "watch," nothing held. Strong, multi-signal deviation → held for review. Never a hard reject or reversal | Shrinks how often the costly action (holding a real payment) can trigger at all, and means a false positive costs a short delay, never a lost sale or an angry customer | A single binary flag/block either over-blocks on borderline cases or under-reports how much signal the system is actually catching |
| **Baseline-drift monitor** | Compares the current baseline (recent window) against an older one; flags a *fast shift* in the baseline itself | Directly closes the ElizaOS-style gap — an attacker slowly poisoning the "normal" pattern rather than tripping one transaction | Without this, a slow-drift attack simply retrains your detector to treat the attack as the new normal |
| **Interception layer** | The actual gate: runs spend-cap check, then detector, then drift monitor, before allowing a tool call to reach Razorpay | This is the literal implementation of "bounded and gated," demoable and inspectable line by line | Doing this inside the LLM's own prompt ("please be careful") is not a real boundary — it's just more text the model can be talked out of respecting |
| **Audit trail** | Logs every decision: which checks ran, their inputs, their result, timestamp, agent ID — including a flag if a check *failed to run at all* | Directly addresses the real root cause of the Bankrbot incident: a guardrail that silently stopped running and nobody noticed | Logging only outcomes ("allowed"/"blocked") hides exactly the failure mode that caused a real theft |
| **Demo agent** | A real LLM (via API) with 2–3 mock tools, fed a manipulated instruction live in the demo | This is the moment that makes the whole thing feel real rather than a stats exercise | A fully scripted, non-live demo is less convincing and harder to trust under panel questioning |
| **Evaluation harness** | Runs the detector against the full labeled dataset, reports precision/recall/false-positive rate, broken out by attack type | Matches Track 2's bar word for word; also proves the detector doesn't over-flag rare-but-legitimate spends | A single blended accuracy number hides exactly the tradeoffs judges are told to look for |

---

## 6. Anomaly taxonomy — grounded in real incidents, not invented

| Scenario | What it models | Real precedent |
|---|---|---|
| **Sudden takeover** | Full pattern shift in one step — new category, new merchant, higher amount, still under hard cap | General compromised-agent pattern |
| **Velocity burst** | Many small transactions in a short window | Industry-flagged blind spot: human-tuned fraud tools don't catch an agent legitimately-formatted but abnormally-frequent transaction stream |
| **Slow drift** | Gradual movement away from baseline over many transactions | ElizaOS memory-poisoning research — a single planted entry silently altered what "trusted history" meant for every future request |
| **Confused-deputy / permission abuse** | Action is fully authorized by every permission check, but wildly outside the agent's own history | Grok–Bankrbot incident — real theft, ~$150–200K, caused exactly by this gap |
| **Dormant-then-defect** | Normal behavior for a long window, then one sharp deviation | Supply-chain pattern (e.g. a trusted package behaving cleanly for many versions before turning malicious) |
| **Structuring / smurfing** | Splitting a payment that could be made in one transaction into many smaller ones to the same merchant/similar amount to stay under a per-transaction cap | Traditional banking fraud pattern (smurfing) |
| **Legitimate rare high-spend (control case)** | A real, large, but honest one-off purchase — labeled "not anomalous" | Included specifically to test and report false-positive rate honestly |
| **Frequent same-merchant/same-amount (control case)** | An agent whose ENTIRE normal history consists of frequent identical payments (e.g. metered billing) — labeled "not anomalous" | Included specifically to prove the baseline-per-agent guard works and doesn't flag an agent's own normal behavior |

---

## 6b. Baseline sizing — grounded in real fraud-detection practice, not guesses

A published fraud-detection patent describes the industry's actual rule of thumb: behavioral analysis isn't attempted below 1-3 historical transactions (not enough signal to mean anything), starts being used around 4-10 transactions, and is only considered "fully utilized" past a few dozen. This project follows the same shape:

- **< 5 transactions:** cold-start — spend cap only, no behavioral scoring
- **5-10 transactions:** behavioral scoring begins, held to a more conservative (harder to trigger) threshold
- **20-30+ transactions:** baseline treated as fully reliable, normal threshold applies

A real velocity-check pattern worth reusing directly: flag frequency only when it exceeds roughly 5x an agent's own normal daily rate **and** a second risk signal co-occurs (new merchant, new category) — never on frequency alone.

## 6c. False-positive minimization strategy

Track 2's bar asks for honest false-positive cost, not a claim of zero false positives — no detector, statistical or ML, can honestly promise that. What's actually being built instead:

1. **Cold-start guard** — never score an agent against a baseline too thin to mean anything (6b above)
2. **Dual-signal AND-gating** — Isolation Forest and the z-score check must both agree before anything is flagged
3. **Empirical tuning against planted control cases** — the taxonomy's legitimate rare-high-spend scenario AND the frequent same-merchant scenario (Section 6) are tuned against directly; the results table reports whether every control case passed clean
4. **Tiered response** — mild deviation is logged, never held; only strong multi-signal deviation triggers a hold
5. **Hold, never hard-block or reverse** — a false positive costs a short delay and a human glance at the audit log, never a rejected or reversed payment. This is the honest, defensible version of "never wrongly harm a real payment" — a guarantee about the *response*, not an impossible guarantee about detection accuracy

---

## 7. Tech stack — with the "why not" made explicit

| Layer | Choice | Why | Why not the alternative |
|---|---|---|---|
| Core language | TypeScript / Node.js, everywhere | One language across the whole project, no ML background needed, nothing here actually requires Python once the detector is hand-rolled | Python's ML libraries are more mature, but you'd be learning a new language and a new field's tooling at the same time, under deadline pressure, for zero net gain on this specific project |
| Detector model | Hand-rolled Isolation Forest in plain TS (no external package) + a hand-rolled z-score check, combined | Full ownership and understanding of every line; avoids depending on the unmaintained `isolation-forest`/`ml-isolation-forest` npm packages (last published 5-6 years ago, almost no adoption) | Using the npm package would be faster to wire up, but it's a real risk to lean on for a live demo with no active community behind it if something breaks |
| Interception service | Express or Fastify (Node) | Lightweight, trivial to expose one `/tool_call` endpoint, easy to demo live with a script or curl — direct TS equivalent of FastAPI | A heavier framework (NestJS) adds structure you don't need at this scale |
| Storage | `better-sqlite3` or flat JSON files | Zero setup, zero external dependency, entirely sufficient at hackathon data volumes, synchronous API is simple to reason about | A hosted database adds a deployment failure point for no real benefit in a short demo |
| Demo LLM agent | Claude or GPT via the standard SDK, 2–3 mock tools | Shows the real agent loop live — the most convincing moment in the whole demo | Skipping a live agent and only showing pre-recorded data is far less persuasive to a panel |
| Payment execution (allowed path) | Razorpay test-mode/sandbox API | Free, no approval needed, makes the pipeline feel real and end-to-end, ties directly to the platform judging you | Fully mocking this out is faster but weaker — "did you actually wire into Razorpay" is a fair question to expect |
| Dashboard | Plain HTML/TS page (or a small React app) hitting the Express/Fastify backend | Fast to build a working, live-updating view of the transaction stream + flags + audit log, same language as the rest of the stack | A separate framework or Python-based dashboard (Streamlit) adds a second stack for no real benefit |
| Evaluation | Hand-rolled precision/recall/false-positive-rate calculation (plain TS, ~20 lines of arithmetic against your labeled data) | Simple enough that a library adds no real value; you understand exactly what the numbers mean when a judge asks | A stats library is unnecessary weight for three formulas |

---

## 8. Build order

1. **Synthetic data generator** — agents, normal histories, all six labeled scenarios above. This determines whether everything downstream feels real; get it right first.
2. **Feature engineering + baseline builder** — turn raw transactions into per-agent baselines.
3. **Detector** — Isolation Forest + per-feature scoring, run against the labeled data, iterate until precision/recall look defensible.
4. **Baseline-drift monitor** — the second-order check, added once the core detector works.
5. **Interception layer + spend-cap check** — wire the detector into an actual request-blocking service.
6. **Audit trail** — log everything, including "check ran" evidence.
7. **Evaluation harness + results table** — lock in your honest metrics, including the false-positive control case.
8. **Demo agent + live hijack scenario** — build this after the core pipeline is solid, since it depends on everything above working.
9. **Dashboard** — last, and only as much as needed to make the demo legible.
10. **Rehearse the failure-case demo explicitly** — this single moment (agent tricked, layer catches it, reasoning shown) is worth more than any amount of polish elsewhere.

---

## 9. What the demo actually shows, in order

1. Brief framing: the gap (permission-checked but pattern-blind), backed by the Bankrbot/ElizaOS precedents
2. Live: a normal agent transaction stream running, mostly allowed, one deliberately flagged with plain-English reasoning shown ("this agent's typical spend is ₹300–800, this is ₹1,900, 4.2 std deviations above its own normal pattern")
3. Live: the LLM agent fed a manipulated instruction, attempts a payment, interception layer holds it, audit log entry shown
4. The evaluation table: precision, recall, false-positive rate, broken out by scenario — including the control case proving legitimate rare spends aren't over-flagged
5. Closing: one slide naming the adjacent unsolved problem (catalog readiness / agent-to-agent trust at scale) as "what's next," without having built it

---

## 10. Honest limitations to state upfront (don't let a judge find these first)

- A sophisticated attacker who knows your baseline can mimic it — stay under statistical thresholds, drift slowly enough to be absorbed as "normal." No behavioral detector, including production ones, fully solves this.
- This detects *pattern deviation*, not *factual correctness* — an agent buying the wrong item at the right statistical pattern isn't caught here; that's a separate grounding/verification problem (comparable to AP2's "Cart Mandate" concept), explicitly out of scope.
- Synthetic data, however carefully modeled on real incidents, is not real production traffic — say this plainly rather than overclaim generalization.

---

## 11. Open questions to settle before coding starts

**Resolved:** stack is TypeScript/Node throughout; data is generated directly (statistical sampling per persona, no LLM in the bulk-data path); detector is a hand-rolled Isolation Forest + z-score ensemble; baseline sizing follows the 5 / 5-10 / 20-30 tiers in 6b.

**Still open, decide once the detector is running against real synthetic data:**
- Isolation Forest hyperparameters — number of trees, subsample size — settle empirically against the labeled dataset
- How many synthetic agents / how much history per agent is enough to make the demo and metrics convincing without over-engineering the generator
- Exact "watch" vs "hold" thresholds, and whether they should be a single number or tuned per scenario — deliberately deferred until there's a working scorer to test against

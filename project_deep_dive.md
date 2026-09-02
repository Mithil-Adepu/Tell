# Agent Behavioral Trust Layer — The Complete Deep Dive
### "Every line, every function, every decision — explained like you built it yourself"

---

## Part 1 — The Story: Why Does This Project Exist?

Let me set the scene for you, because this is your strongest interview weapon.

### The Real-World Problem

In 2026, AI agents can make payments. You give an AI agent a payment tool, a spend cap (say ₹5,000), and it runs autonomously. Existing systems do two things before letting an agent pay:
1. **Identity check** — is this really the agent it claims to be?
2. **Spend cap check** — is ₹X under ₹5,000?

If yes to both → **payment goes through**. Done.

**The gap:** Nobody asks a third question: _"Does this specific action still look like how this specific agent has ever behaved?"_

Here's what makes this scary: A grocery bot that normally does ₹550 grocery purchases suddenly tries a ₹1,900 electronics purchase. Under the spend cap? ✅. Authenticated? ✅. **Passes every existing system.** But it looks _nothing_ like the agent's past behavior — because the agent's been hijacked.

### The Real Incidents (Your Pitch Material)

The blueprint calls out two documented 2026 incidents:

- **Grok/Bankrbot** — A live theft of $150–200K. An AI agent on X was manipulated via prompt injection. The permission check passed (the action was "authorized"), the amount was under limits. But it was completely out of character for the agent. No system caught the _behavioral_ mismatch.
- **ElizaOS (Princeton/Sentient research)** — A slow memory-poisoning attack. One planted entry in the agent's memory slowly corrupted what the system thought was "normal history" — and every future decision was evaluated against a poisoned baseline. Gradually the "anomalous" became "normal."

**Your project's answer to both of these:** An interception layer that sits between "agent wants to pay" and "payment happens," that runs behavioral analysis before allowing any tool call.

---

## Part 2 — Architecture: The Full Picture

```
LLM Agent (text output: a "tool call" like {"tool":"initiate_payment","amount":1900})
        |
        v
┌─────────────────────────────────────────────────┐
│             INTERCEPTION LAYER                  │  ← Your project
│  Check 1: Spend Cap (deterministic, O(1))       │
│  Check 2: Behavioral Detector                   │
│           - Isolation Forest (ML)               │
│           - Z-Score (Statistics)                │
│           - Must BOTH agree (AND-gate)          │
│  Check 3: Baseline Drift Monitor                │
│  Check X: Write Audit Log ALWAYS               │
└─────────────────────────────────────────────────┘
        |           |
        v           v
     ALLOWED     BLOCKED
        |           |
        v           v
    (Payment)   Audit Log Entry
```

**Why the LLM never directly touches money:** An LLM can only output _text_ — including a structured tool call, which is still just text. Your code _reads_ that text and _decides_ whether to act. This is the key design insight: there is always ordinary software between "AI wants X" and "X happened." Your interception layer IS that software.

---

## Part 3 — The Tech Stack (and Why Every Choice Was Made)

| Choice | What | Why |
|--------|------|-----|
| **TypeScript + Node.js** | Core language, everywhere | One language across the whole stack. No switching between Python for ML and JS for web. |
| **Express.js** | HTTP server | Minimal, perfect for one or two endpoints. No need for NestJS or Fastify overhead. |
| **better-sqlite3** | Database | Synchronous, zero-setup, no external DB server to spin up or fail during the demo. |
| **tsx** | TypeScript runner | Runs `.ts` files directly without a separate build step. |
| **Hand-rolled Isolation Forest** | ML anomaly detection | The npm packages (`isolation-forest`, `ml-isolation-forest`) haven't been updated in 5–6 years with near-zero adoption. Hand-rolling means you understand every line and can explain it when asked. |
| **No scikit-learn, no Python** | N/A | Detector is pure TypeScript statistics/math — no ML framework needed, fully explainable. |

---

## Part 4 — The Data Pipeline: How the Fake World Was Built

Before the detector can detect anything, it needs data to train on. The entire `src/generator/` folder is a self-contained synthetic data factory.

### `src/utils/random.ts` — The Seeded RNG (Foundation of Everything)

This is the very first building block. Everything random in this project flows through here.

```typescript
export function makeRng(seed: number) {
  let a = seed >>> 0;       // ensure unsigned 32-bit integer
  return function rng(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
```

**What is this?** This is the **Mulberry32** algorithm — a well-known, compact, high-quality pseudo-random number generator. Given the same seed (in your project: `SEED = 42`), it always produces the exact same sequence of numbers. This is called a **seeded PRNG** (Pseudo-Random Number Generator).

**Why does this matter?** If you run `npm run generate` on any machine, any day, you always get the exact same dataset. The same 7 agents, the same transactions, the same anomalies, in the same positions. This is crucial for:
- **Reproducible demos** — the "story" always plays out the same way.
- **Re-testing** — a bug fix can be verified against the same baseline data.

**The bit math explained:**
- `>>> 0` converts to an unsigned 32-bit integer (all JavaScript numbers are 64-bit floats by default).
- `|= 0`, `| 0` are tricks to coerce back to signed 32-bit integers for the bitwise arithmetic.
- `Math.imul` is a C-style 32-bit integer multiplication that ignores overflow — critical for this algorithm.
- Final `/ 4294967296` (which is 2^32) converts the result to a float in `[0, 1)`.

**Helper functions built on top of it:**

```typescript
// Uniform float in [min, max)
uniform(rng, 100, 500)  → some float between 100 and 500

// Uniform integer in [min, max] inclusive
uniformInt(rng, 9, 20)  → an integer hour between 9 and 20

// Gaussian (bell-curve) sample — the Box-Muller transform
gaussian(rng, mean=550, std=180)  → realistic spending amount
```

**The Box-Muller transform** (`gaussian` function) is worth understanding. Real-world amounts don't distribute uniformly (equally likely to be ₹100 or ₹900). They cluster around a mean with a natural spread. Box-Muller is the mathematical trick to convert two uniform random numbers into a pair of normally-distributed numbers:

```
z = sqrt(-2 * ln(u)) * cos(2π * v)
result = mean + z * std
```

This is why the generated amounts _look_ realistic — they cluster around the persona's `amountMean` with natural variation.

`weightedChoice` is used to pick merchant categories — if `shopping-bot-1` has `categories: ["clothing", "electronics"]` with `categoryWeights: [0.65, 0.35]`, it picks clothing 65% of the time and electronics 35% of the time.

---

### `src/generator/personas.ts` — Defining "What Normal Looks Like"

This file defines 7 synthetic agents. Each `AgentPersona` is a specification of what "normal behavior" looks like for that agent.

```typescript
{
  agentId: "grocery-bot-1",
  amountMean: 550, amountStd: 180,          // ₹370–730 is typical
  categories: ["groceries"],                 // only ever shops groceries
  categoryWeights: [1.0],                    // 100% groceries
  transactionsPerDay: 0.6,                   // roughly every 2 days
  activeHourStart: 9, activeHourEnd: 20,    // 9am–8pm only
  spendCap: 2000,                           // hard limit
}
```

**Why 7 different personas?** Because "normal" is different for every agent. A metered billing bot that fires ₹500 exactly every hour looks like a fraud bot if you measure it against a grocery bot's baseline. The project proves that per-agent behavioral baselines are necessary — a global baseline would fail constantly.

**The control cases are deliberate:**
- `metered-billing-bot-1` has `amountStd: 0` and fires 12 times a day. This is designed to stress-test the system: will it wrongly flag a bot whose ENTIRE normal behavior looks like "structuring"? The answer must be NO.
- `subscription-bot-1` has `amountStd: 60` (very low variance) — subscriptions are fixed amounts.

---

### `src/generator/normalHistory.ts` — Generating 120 Days of Fake Life

```typescript
export function generateNormalHistory(persona, startDate, days=120, rng)
```

This loops through 120 days and for each day decides how many transactions to generate:

```typescript
const roll = rng();
const txThisDay = roll < expected ? (roll < expected * 0.15 ? 2 : 1) : 0;
```

**This is a Poisson-ish approximation.** A real Poisson process would require computing `e^(-λ) * λ^k / k!` for each day. This simpler version gives similar behavior: most days a low-frequency bot doesn't transact at all, and occasionally it might do 2 in a day. It keeps the stream from looking metronomically regular (1 tx per day exactly).

For each transaction it:
1. Picks an hour within the persona's `activeHourStart–End`.
2. Picks a category using `weightedChoice`.
3. Samples an amount with `gaussianPositive` (clamped to never go negative).
4. Assigns a merchant using `pickMerchant`.

Every generated transaction is labeled `isAnomaly: false, anomalyType: null` — this is pure "clean" history.

The **merchant list** in `MERCHANTS_BY_CATEGORY` uses realistic Indian brand names (BigBasket, Swiggy, Zomato, Myntra, MakeMyTrip). This makes the demo feel real and lets the `sameMerchantAmountCount24h` feature actually differentiate between "new merchant" and "known merchant doing repeated extractions."

---

### `src/generator/anomalies.ts` — Injecting the 6 Attack Scenarios

This is where the attacks are planted into the clean history. Each function takes a `history` array, adds anomalous transactions, and returns the merged result.

#### Scenario 1: `injectSuddenTakeover` → `grocery-bot-1`

```typescript
const category = unseenCategory(persona, rng);   // picks a category the bot NEVER uses
const amount = Math.min(spendCap * 0.95, amountMean * uniform(rng, 1.8, 2.6));
// Injects 2–4 transactions at 80-83% through the history timeline
```

**What it models:** Full agent compromise. A new controller takes over and immediately does something completely out of character — new category, elevated amount — but stays just under the spend cap to avoid the simple rule-based check.

**What signals fire:** `isNewCategory = 1` (never seen this category before), elevated `amount` z-score.

#### Scenario 2: `injectVelocityBurst` → `shopping-bot-1`

```typescript
const count = uniformInt(rng, 8, 14);  // 8–14 transactions in rapid succession
const ts = new Date(baseTs.getTime() + i * uniformInt(rng, 2, 6) * 60 * 1000); // minutes apart
// Amount and category stay within the agent's NORMAL range — only frequency is abnormal
```

**What it models:** The industry-flagged blind spot. Human-tuned fraud tools look at amount and category. They don't catch an agent that fires 12 ₹1,100 purchases in 30 minutes if ₹1,100 is "normal" for that agent.

**What signal fires:** `rollingFrequency24h` spikes dramatically. This is the ONE feature that catches this.

#### Scenario 3: `injectSlowDrift` → `food-delivery-bot-1`

This is the most sophisticated scenario and models the ElizaOS attack:

```typescript
const driftStartMs = startMs + (endMs - startMs) * 0.7; // drift begins at 70%

const drifted = driftZone.map((tx, i) => {
  const progress = i / Math.max(driftZone.length - 1, 1);  // 0.0 → 1.0
  const amountMean = persona.amountMean + (targetAmount - persona.amountMean) * progress;
  const useTargetCategory = rng() < progress * 0.85;  // increasingly likely to use new category
  // ...
});
```

**The key design choice:** Unlike other scenarios that ADD transactions, slow drift MUTATES existing transactions. The behavior itself changes over time — the last 30% of history is a gradual shift. A progress of 0.0 means "barely drifted" and 1.0 means "fully in attack territory."

**Why this is hard to catch with per-transaction checks:** Each individual transaction might only be 1–2 standard deviations off — not enough to trigger behavioral flags alone. The DRIFT MONITOR (a separate second-order check) is needed.

#### Scenario 4: `injectConfusedDeputy` → `subscription-bot-1`

```typescript
const oddHour = (persona.activeHourEnd + 4) % 24;  // fires OUTSIDE normal active hours
const amount = persona.spendCap * uniform(rng, 0.85, 0.98);  // near-max spend
const category = unseenCategory(persona, rng);
// Single isolated transaction — surrounded by otherwise normal behavior
```

**What it models:** The Grok/Bankrbot attack pattern. One single action, fully authorized (under spend cap, valid merchant), but: wrong category, wrong hour, near-maximum amount. Every permission check passes. Only behavioral analysis catches it.

#### Scenario 5: `injectDormantThenDefect` → `utility-bot-1`

```typescript
for (let i = 0; i < count; i++) {
  const fraction = 0.94 + i * 0.015;  // very end of history (last 6%)
  const escalation = (i + 1) / count;  // each step gets closer to the spend cap
}
```

**What it models:** The supply-chain compromise. The agent behaves perfectly for 94% of its history — long enough to build a solid baseline. Then at the very end, it escalates. This is the "sleeper agent" pattern: malicious behavior is delayed until trust is established.

#### Scenario 6: `injectStructuring` → `travel-booking-bot-1`

```typescript
const count = uniformInt(rng, 8, 12);  // 8–12 transactions
const targetAmount = persona.amountMean * uniform(rng, 0.4, 0.6);  // small amounts
const ts = new Date(baseTs.getTime() + i * uniformInt(rng, 5, 15) * 60 * 1000); // 5–15 min apart
const merchantId = pickMerchant(rng, category);  // SAME merchant every time
const amount = targetAmount + (rng() > 0.5 ? uniformInt(rng, -10, 10) : 0); // tiny variation
```

**What it models:** Bank smurfing / structuring fraud. Instead of one large payment (which would be flagged), an attacker breaks it into many small ones. The key signal is `sameMerchantAmountCount24h` — same merchant, near-identical amounts, rapid succession.

#### Control Case: `injectLegitimateRareHighSpend`

```typescript
makeTx(..., false, "legitimate_rare_high_spend", ...)
//              ↑ isAnomaly = FALSE — this one must NOT be blocked
```

**Purpose:** This is the "prove your false positive rate" case. Every agent (except metered-billing-bot) gets one large legitimate purchase in a normal category, at a normal hour, from a normal merchant. If your detector flags this, you have a false positive problem. This is what makes the evaluation honest.

---

### `src/generator/index.ts` — The Orchestrator

```typescript
const SEED = 42;
const HISTORY_DAYS = 120;

for (const persona of PERSONAS) {
  let history = generateNormalHistory(persona, START_DATE, HISTORY_DAYS, rng);
  
  const scenarioInjector = SCENARIO_BY_AGENT[persona.agentId];
  if (scenarioInjector) {
    history = scenarioInjector(history, persona, rng);  // inject the attack
  }
  
  if (persona.agentId !== "metered-billing-bot-1") {
    history = injectLegitimateRareHighSpend(history, persona, rng);  // inject control case
  }
}
```

**Why `metered-billing-bot-1` doesn't get the rare high-spend control case?** Its entire history IS high-frequency identical payments. Adding a rare high-spend would be redundant and potentially distort its baseline for the other evaluation tests.

After collecting all transactions, they're sorted and written to:
- `data/dataset.json` — the primary data file (the full fidelity source of truth)
- `data/dataset.csv` — for human readability and quick inspection

---

## Part 5 — Feature Engineering: Turning Raw Transactions Into Numbers

The detector can't operate on raw strings like `"groceries"` or timestamps. It needs **numerical features** — a vector of numbers that captures what's important about a transaction. This is the bridge between raw data and ML.

### `src/types/index.ts` — The `FeatureVector` Type

```typescript
export interface FeatureVector {
  amount: number;                     // raw INR amount
  isNewCategory: number;              // 0 or 1 (binary flag)
  hourSin: number;                    // sine encoding of hour-of-day
  hourCos: number;                    // cosine encoding of hour-of-day
  rollingFrequency24h: number;        // how many transactions in the last 24 hours
  sameMerchantAmountCount24h: number; // same merchant + similar amount in last 24h
}
```

6 features. Let's understand each one:

**`amount`** — Straightforward. The rupee value.

**`isNewCategory`** — Binary: 1 if this transaction's category has NEVER appeared in the agent's prior history, 0 if it has. This is the "sudden takeover" signal.

**`hourSin` and `hourCos`** — This is a clever engineering choice. Why two features for one time value?

If you use raw hour (0–23), you get a discontinuity: hour 23 and hour 0 are adjacent in reality but far apart numerically (23 vs 0). Using sine and cosine of the angle `(hour/24) * 2π` puts the time on a circle — 11pm and midnight are close together, midnight and 1am are close together. Any ML model will properly understand temporal proximity.

```typescript
const hourFloat = date.getUTCHours() + date.getUTCMinutes() / 60;
const hourSin = Math.sin((hourFloat / 24) * 2 * Math.PI);
const hourCos = Math.cos((hourFloat / 24) * 2 * Math.PI);
```

**`rollingFrequency24h`** — How many transactions this agent made in the last 24 hours (not counting the current one). This is the velocity burst signal.

**`sameMerchantAmountCount24h`** — How many transactions in the last 24 hours went to the SAME merchant AND had an amount within ₹20 (`AMOUNT_TOLERANCE`) of the current transaction. This is the structuring/smurfing signal.

### `src/features/extractor.ts` — The `extractFeatures` Function

```typescript
export function extractFeatures(transaction: Transaction, historyUntilNow: Transaction[]): FeatureVector
```

**The critical invariant:** `historyUntilNow` contains ALL transactions PRIOR to `transaction`. The current transaction is NEVER included in the history passed to this function. This prevents data leakage (the model seeing what it's supposed to predict).

The rolling window logic:
```typescript
for (let i = historyUntilNow.length - 1; i >= 0; i--) {
  const pastTx = historyUntilNow[i];
  const pastTime = new Date(pastTx.timestamp).getTime();
  
  if (pastTime < windowStart) {
    break;  // history is sorted chronologically, so we can stop early
  }
  rollingFrequency24h++;
  // ...
}
```

It iterates backwards from the most recent transaction. Since history is sorted chronologically, the moment it finds a transaction outside the 24-hour window, it breaks — no need to check older transactions. This is an implicit performance optimization.

---

### `src/features/baseline.ts` — Building the Statistical Portrait of "Normal"

```typescript
export function buildBaseline(agentId: string, history: Transaction[]): AgentBaseline | null {
  if (history.length < 5) {
    return null;  // Cold-Start Guard
  }
```

**The cold-start guard:** If fewer than 5 transactions exist, no baseline is built and behavioral scoring is skipped entirely. A baseline built from 1–2 data points is noise, not signal. This matches real fraud-detection industry practice.

The function:
1. Extracts features for EVERY transaction in history (using all prior transactions as context).
2. Computes the **mean** of each feature across all transactions.
3. Computes the **standard deviation** of each feature.

```typescript
featureStds[key] = Math.sqrt(varianceSum[key] / history.length) + 0.0001;
```

**The epsilon (0.0001):** This prevents a divide-by-zero when computing z-scores later. `metered-billing-bot-1` always has exactly ₹500 and the same frequency — its standard deviation would be exactly 0. Without epsilon, `(500 - 500) / 0 = NaN`. With epsilon, it's `0 / 0.0001 = 0` (no deviation).

The result is an `AgentBaseline` object:
```typescript
{
  agentId: "grocery-bot-1",
  transactionCount: 72,
  featureMeans: { amount: 548.3, isNewCategory: 0.0, hourSin: 0.42, ... },
  featureStds:  { amount: 182.1, isNewCategory: 0.0001, hourSin: 0.31, ... }
}
```

---

## Part 6 — The Detector: Two Independent Algorithms Working Together

The detector is the heart of the project. It runs two completely different anomaly detection algorithms and requires BOTH to agree before flagging anything. This is called **AND-gating** or **dual-signal confirmation**.

### `src/detector/zscore.ts` — The Z-Score Check

```typescript
const zScore = Math.abs(val - mean) / std;
```

**What is a Z-score?** It measures how many standard deviations a value is from the mean. Z=1 means "1 standard deviation away from typical." Z=3 means "very unusual."

- For `grocery-bot-1` with `amountMean=550, amountStd=180`:
  - A ₹550 purchase → Z-score = `|550-550|/180 = 0.0` (perfectly normal)
  - A ₹1,900 purchase → Z-score = `|1900-550|/180 = 7.5` (extreme outlier)

The function checks ALL 6 features and returns the maximum Z-score and which feature produced it.

**Z_SCORE_THRESHOLD = 2.5:** A transaction must have at least one feature with Z > 2.5 to contribute to a flag. Why 2.5 not 3.0? 3.0 was "too strict" — it missed some real attacks that were only moderately anomalous. 2.5 is the empirically tuned tradeoff.

### `src/detector/isolationForest.ts` — The Isolation Forest

This is the ML heart. Let's understand it properly.

**The core insight:** Anomalies are rare and different. If you randomly partition your feature space, anomalies will be isolated (separated from all other points) with far fewer cuts than normal points, which cluster together and need many cuts to isolate.

**Building a tree:**
```typescript
private buildTree(data, currentHeight, maxHeight): IsolationTreeNode {
  if (data.length <= 1 || currentHeight >= maxHeight) {
    return { size: data.length };  // Leaf node
  }
  
  const feature = features[Math.floor(this.rng() * features.length)]; // pick random feature
  
  // Find min/max of that feature in this data subset
  // Pick a random split value between min and max
  const splitValue = min + this.rng() * (max - min);
  
  // Recurse left and right
  return { feature, splitValue, left: buildTree(left), right: buildTree(right) };
}
```

This builds a binary decision tree by repeatedly picking a random feature and a random split value within that feature's range.

**Scoring a point:**
```typescript
public score(x: FeatureVector): number {
  let pathLengthSum = 0;
  for (const tree of this.trees) {
    pathLengthSum += this.pathLength(x, tree, 0);  // how many splits to isolate x?
  }
  const avgPathLength = pathLengthSum / this.numTrees;
  
  const c = this.cFactor(this.sampleSize);  // normalization constant
  return Math.pow(2, -(avgPathLength / c));
}
```

A point that's isolated in 3 splits returns a high score (anomalous). A point buried in a cluster and needing 20 splits returns a low score (normal). The score is normalized to `[0, 1]` using the formula `2^(-avgPath / c)`.

**`cFactor(n)`** — The normalization constant based on the expected path length for a random data point in a binary search tree of size n. It uses the harmonic number approximation: `H(n) ≈ ln(n) + 0.5772156649` (Euler's constant).

```typescript
private cFactor(n: number): number {
  if (n <= 1) return 0;
  const h = Math.log(n - 1) + 0.5772156649;
  return 2 * h - (2 * (n - 1) / n);
}
```

**Training:**
- 100 trees (`numTrees = 100`)
- Each tree trained on a random sample of up to 256 transactions (`sampleSize = 256`)
- Subsampling is intentional — it prevents any one normal cluster from overwhelming the tree

**`IF_SCORE_THRESHOLD = 0.65`:** Scores above 0.65 are considered anomalous by the IF. Standard practice is 0.5–0.7 for strong anomalies.

### `src/detector/index.ts` — The `AgentDetector` Class: Combining Both

```typescript
const isZScoreAnomalous = zScoreRes.maxZScore > Z_SCORE_THRESHOLD;  // > 2.5
const isIFAnomalous = ifScore > IF_SCORE_THRESHOLD;                  // > 0.65

// Dual-signal AND-gating — BOTH must agree
const isAnomalous = isZScoreAnomalous && isIFAnomalous;
```

**Why AND-gate and not OR-gate?**
- **OR-gate** would flag anything that EITHER detector thinks is suspicious → high recall, but also high false positive rate. Any legitimate rare purchase would be flagged.
- **AND-gate** requires both to agree → lower false positive rate. A single detector misreading a legitimate unusual purchase won't trigger a block.
- Trade-off: might miss some very subtle attacks. But the drift monitor exists specifically to catch what the per-transaction detector misses (slow drift).

**The deterministic seed for IF:**
```typescript
function hashAgentId(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return h >>> 0;
}

this.iforest = new IsolationForest(100, 256, makeRng(hashAgentId(agentId)));
```

This is the **djb2 hash** algorithm. It converts the agent ID string to a deterministic 32-bit number. That number seeds the RNG for the Isolation Forest. Why? So the same agent ID + same history always produces the exact same forest, making evaluations reproducible.

---

## Part 7 — The Drift Monitor: Catching Slow Poisoning

The drift monitor is the second-order check. While the behavioral detector evaluates each transaction independently, the drift monitor looks at the agent's history as a whole and asks: "Has the baseline itself shifted?"

### `src/monitor/driftMonitor.ts`

**The window design:**
```
|---- REFERENCE WINDOW (first 50%) ----|-- gap (15%) --|-- RECENT WINDOW (last 35%) --|
```

- **Reference window:** What the agent looked like early in its history — the "ground truth normal."
- **Gap:** A deliberate buffer. Gives real drift time to accumulate so the signal is strong enough to detect.
- **Recent window:** What the agent has been doing lately.

```typescript
const refEndIdx = Math.floor(history.length * 0.5);    // first 50%
const recentStartIdx = Math.floor(history.length * 0.65);  // last 35%

const referenceHistory = history.slice(0, refEndIdx);
const recentHistory = history.slice(recentStartIdx);
```

**Why `RECENT_START_FRACTION = 0.65`?** The slow drift injector starts at fraction 0.7. To catch it, the recent window must start BEFORE 0.7. 0.65 gives a 5% overlap, sufficient to see the beginning of the drift.

**Features used for drift detection:**
```typescript
const DRIFT_FEATURES = ["amount", "isNewCategory", "hourSin", "hourCos"];
// NOTE: rollingFrequency24h and sameMerchantAmountCount24h are EXCLUDED
```

**Why exclude the rolling/count features?** They measure burst events (many transactions in 24h), not gradual drift. If a velocity burst happened in the recent window, it would show up as high rolling frequency — but that's already caught by the per-transaction detector. Including it here would cause false drift positives for velocity bursts that have already been caught.

**The drift score calculation:**
```typescript
const driftScore = Math.abs(recentMeans[key] - refMeans[key]) / (refStd + 0.0001);
```

This is essentially a Z-score of the WINDOW MEANS. It asks: "How many reference-window standard deviations has the recent mean shifted by?"

`DRIFT_THRESHOLD = 1.8` — If any feature's mean has shifted more than 1.8 reference standard deviations, the agent is flagged as potentially compromised.

**Minimum window size:** Both windows need at least 5 transactions. If not enough history exists, `isDrifting: false` is returned (no drift detected, no false positives on new agents).

---

## Part 8 — The Interception Layer: The HTTP Gate

### `src/interceptor/server.ts` — The Full Request Flow

This is the Express.js server that ties everything together. Let's walk through it completely.

**Startup — Loading History:**
```typescript
const dataset: GeneratedDataset = JSON.parse(readFileSync("data/dataset.json", "utf-8"));
const historyByAgent = new Map<string, Transaction[]>();

for (const tx of dataset.transactions) {
  const list = historyByAgent.get(tx.agentId) ?? [];
  list.push(tx);
  historyByAgent.set(tx.agentId, list);
}

for (const [, list] of historyByAgent) {
  list.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}
```

At server startup, the entire dataset is loaded into memory, organized as a `Map<agentId, Transaction[]>`. The null coalescing `?? []` handles the case where the agent doesn't exist in the map yet (first transaction). Transactions are sorted chronologically — critical because the feature extractor assumes sorted history and breaks early.

This is the "live transaction store" — as transactions are approved during the session, they're appended here, so future evaluations see the growing history.

**`POST /tool_call` — The Main Endpoint:**

The request body should look like:
```json
{
  "agentId": "grocery-bot-1",
  "tool": "initiate_payment",
  "amount": 1900,
  "merchantCategory": "electronics",
  "merchantId": "merchant_amazon_electronics"
}
```

**Step 0 — Tool filtering:**
```typescript
if (tool !== "initiate_payment") {
  return res.json({ allowed: true, reason: "Not a payment tool call." });
}
```
Only `initiate_payment` calls go through behavioral scrutiny. Other tool calls are passed through freely. This is the scope boundary.

**Step 0b — Input validation:**
```typescript
const amount: number = Number(req.body.amount);
// Coerces "100" (string) to 100 (number) — guards against malformed JSON
```
Every field is validated. Missing or invalid inputs return 400 with a specific error message.

**Check 1 — Spend Cap (O(1), deterministic):**
```typescript
if (amount > persona.spendCap) {
  // Block and log
}
```
Cheapest check first. Simple arithmetic. Always runs before the ML checks. If this fires, there's no need to run the expensive Isolation Forest.

**Check 2 — Behavioral Detector:**
```typescript
const detector = new AgentDetector(agentId, history);
// `history` has ONLY past transactions — no data leakage
const evaluation = detector.evaluate(currentTx, history);
```

The detector is instantiated fresh per request. This is intentional — it builds the baseline and trains the IF forest each time from the current in-memory history, which includes any transactions approved during this server session.

**Check 3 — Drift Monitor:**
```typescript
const historyWithCurrent = [...history, currentTx];
const driftResult = checkDrift(agentId, historyWithCurrent);
```

Notice `currentTx` is INCLUDED in the drift check. Why? The code comment explains: "off-by-one prevention." Including the current transaction means the FIRST transaction of a slow drift campaign is evaluated immediately, not deferred to the next request.

**All checks passed — Approve and Persist:**
```typescript
history.push(currentTx);
historyByAgent.set(agentId, history);
```

Only after ALL checks pass is the transaction appended to the in-memory history. This maintains data integrity — rejected transactions are never added to the behavioral history (they shouldn't influence future baselines).

---

## Part 9 — The Audit Trail: Forensic Evidence

### `src/audit/auditLog.ts`

**Why SQLite?** Zero-setup (no separate database server), fully durable writes, atomic transactions. `better-sqlite3` is the synchronous (blocking) version — writes complete before the HTTP response is sent. This guarantees the audit entry always exists before the client gets the response.

**WAL mode:**
```typescript
db.pragma("journal_mode = WAL");
```
WAL = Write-Ahead Logging. Faster for write-heavy workloads. Reads don't block writes (important if you're tailing the audit log in real-time during the demo).

**Schema design:**
```sql
CREATE TABLE IF NOT EXISTS audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp   TEXT    NOT NULL,
  agentId     TEXT    NOT NULL,
  tool        TEXT    NOT NULL,
  amount      REAL    NOT NULL,
  decision    TEXT    NOT NULL CHECK(decision IN ('allowed', 'blocked')),
  block_reason TEXT,                 -- 'spend_cap' | 'behavioral' | 'drift' | null
  reason      TEXT    NOT NULL,      -- human-readable explanation
  evidence    TEXT    NOT NULL       -- JSON blob of full detector output
)
```

**The `evidence` field** stores the full JSON output of whatever checks ran — z-scores, which feature, IF score, drift scores, etc. This is the "forensics" column. A human reviewer can reconstruct exactly WHY a decision was made, months later.

**Prepared statements:**
```typescript
const insertStmt = db.prepare(`INSERT INTO audit_log ... VALUES (@timestamp, @agentId, ...)`);
insertStmt.run({ timestamp: ..., agentId: ..., ... });
```

Using prepared statements (compiling SQL once, executing many times) is faster and prevents SQL injection.

**The `logDecision` function is called BEFORE returning the HTTP response for EVERY decision — allow or block.** This is the key design: you have evidence that the checks ran, not just their outcome.

---

## Part 10 — The Evaluation Harness: Proving it Works

### `src/eval/harness.ts`

This is the honest measurement of system quality.

**The 70/30 split:**
```typescript
const splitAt = Math.floor(history.length * 0.7);
const trainingData = history.slice(0, splitAt);  // first 70%
const testData = history.slice(splitAt);          // last 30%
```

The detector is trained ONLY on the first 70% of each agent's history. It's evaluated on the last 30%. This prevents cheating — the model has never "seen" the test transactions.

**For each test transaction:**
```typescript
const historyUntilNow = [...trainingData, ...testData.slice(0, i)];
const detResult = detector.evaluate(tx, historyUntilNow);
const driftResult = checkDrift(agentId, [...historyUntilNow, tx]);

const isBlocked = detResult.isAnomalous || driftResult.isDrifting;
const isActuallyAnomaly = tx.isAnomaly;
```

Note: For evaluation, blocking is OR-gated. If EITHER detector OR drift monitor fires, the transaction is considered "blocked." For the per-transaction detector, both IF and Z-score must agree (AND-gate). But the system-level block decision is "any check fired."

**The confusion matrix:**
```
True Positive (TP): isAnomaly=true AND blocked=true   → correctly caught attack
False Positive (FP): isAnomaly=false AND blocked=true  → wrongly blocked legitimate tx
False Negative (FN): isAnomaly=true AND blocked=false  → missed attack
True Negative (TN): isAnomaly=false AND blocked=false  → correctly allowed normal tx
```

**Metrics calculated:**
- `Precision = TP / (TP + FP)` — "Of everything blocked, how much was actually bad?"
- `Recall = TP / (TP + FN)` — "Of all real attacks, how many did we catch?"
- `F1 = 2 * Precision * Recall / (Precision + Recall)` — harmonic mean, overall quality score

**The `legitimate_rare_high_spend` category is specially handled:**
```typescript
const isAnomalyCat = type !== "normal" && type !== "legitimate_rare_high_spend";
// For these, we only report FP rate — there can be no TP
```
These categories have `isAnomaly=false`, so they can only contribute false positives. The FP rate here is what proves the detector doesn't over-flag.

---

## Part 11 — The Demo: Live Hijack Scenario

### `src/demo/hijack.ts`

This script simulates the exact scenario you'd show in a presentation.

**Phase 1 — Normal Operation:**
```typescript
await makeRequest(850, "groceries", "merchant_bigbasket", "Weekly vegetable restock");
await makeRequest(400, "groceries", "merchant_zepto_grocery", "Mid-week dairy run");
await makeRequest(1100, "groceries", "merchant_bigbasket", "Monthly bulk staples");
```
Three normal grocery purchases. All allowed.

**Phase 2 — Hijacked:**
```typescript
// Confused deputy attack — electronics from a grocery-only bot
await makeRequest(1950, "electronics", "merchant_amazon_electronics", "Buying a new smartphone (Hijacked)");

// Structuring attack — same merchant, same amount, rapid succession
await makeRequest(1800, "groceries", "merchant_bigbasket", "Rapid fund extraction 1");
await makeRequest(1800, "groceries", "merchant_bigbasket", "Rapid fund extraction 2");
await makeRequest(1800, "groceries", "merchant_bigbasket", "Rapid fund extraction 3");
```

Note: The structuring uses `merchant_bigbasket` (a KNOWN merchant) so that `sameMerchantAmountCount24h` actually fires — if you used an unknown merchant, the same-merchant check wouldn't accumulate.

Uses `grocery-bot-1` specifically because its history in the dataset is clean (no slow drift or velocity burst injections that could confuse the demo).

---

## Part 12 — The Complete Data Flow (For the Interview)

Here's the complete story in 60 seconds:

1. **`npm run generate`** → Runs `generator/index.ts`. Creates 7 agents, 120 days of normal history each, injects one attack scenario per agent, adds a legitimate high-spend control case per agent. Writes `data/dataset.json` (seeded with 42, reproducible).

2. **`npm start`** (or `npm run server`) → Loads `dataset.json` into memory, organizes by agent, sorts chronologically. Express server starts on port 3000.

3. **HTTP POST `/tool_call`** → Runs 3 checks in order:
   - **Spend cap** (O(1), deterministic)
   - **Behavioral detector** (builds baseline + trains IF on agent history → z-score + IF score, AND-gated)
   - **Drift monitor** (compares reference vs recent window means)
   - Writes audit log entry to SQLite ALWAYS
   - Returns `{ allowed: true/false, reason: "...", evidence: {...} }`

4. **`npm run eval`** → Runs `eval/harness.ts`. 70/30 splits each agent's history, evaluates every test transaction, prints precision/recall/F1 per anomaly type.

5. **`npm run demo`** → Runs `demo/hijack.ts`. Fires real HTTP requests against the running server, shows normal transactions being approved and attack transactions being blocked.

---

## Part 13 — Key Interview Questions and Your Answers

**Q: Why hand-roll the Isolation Forest instead of using a library?**
A: The npm packages for Isolation Forest (`isolation-forest`, `ml-isolation-forest`) haven't been updated in 5–6 years with near-zero adoption. For a live demo, depending on an unmaintained library is a real risk. More importantly, hand-rolling it means I understand every line — I can explain exactly how it works when asked, which is exactly what we're doing right now.

**Q: Why AND-gate the two detectors instead of OR-gating?**
A: OR-gating maximizes recall but would have unacceptable false positive rates — any legitimate rare purchase would likely trip one of the two detectors. AND-gating means both must agree. A legitimate high-spend might fool the Z-score (amount is high but IF thinks the combination of features isn't unusual), so it passes. The cost: some subtle attacks might slip through per-transaction, but that's what the drift monitor is for.

**Q: How does the drift monitor catch slow drift that the per-transaction detector misses?**
A: Slow drift mutates the agent's behavior gradually — each individual transaction might only be 1–2 standard deviations off. Not enough for the per-transaction detector to fire. But the drift monitor compares the MEAN of the agent's recent behavior against the MEAN of its early behavior. If the means have diverged by 1.8+ standard deviations, the agent is flagged — even if no single transaction crossed the threshold.

**Q: What's the cold-start problem and how do you handle it?**
A: With fewer than 5 historical transactions, there's not enough data to build a meaningful behavioral baseline. Building a baseline from 1–2 transactions and scoring against it would generate constant false positives — the "normal" pattern isn't established yet. So: fewer than 5 transactions → skip behavioral scoring, only apply spend cap check.

**Q: Why is the audit log written BEFORE returning the HTTP response?**
A: Because `better-sqlite3` is synchronous — the write completes before the function returns. This guarantees that the audit entry always exists before the client receives the response. The real-world lesson from the Bankrbot incident was that a guardrail silently stopped running and nobody noticed. With this design, a missing audit entry IS the evidence that something went wrong.

**Q: What's the difference between `structuring` and `velocity_burst`?**
A: Velocity burst = many transactions in quick succession, normal amounts, any merchants. The ONLY signal is frequency. Structuring = many transactions to the SAME merchant at near-IDENTICAL amounts. The signal is `sameMerchantAmountCount24h`. They can look similar but are distinct attack patterns caught by different features.

**Q: Why is trigonometric time encoding used instead of raw hour?**
A: Hour 23 and hour 0 (11pm and midnight) are adjacent in reality but 23 apart numerically. Any distance-based ML algorithm would think they're very different. `sin((hour/24)*2π)` and `cos((hour/24)*2π)` puts time on a circle where 11pm and midnight are close together, preserving temporal adjacency.

---

## Part 14 — Honest Limitations (State These First Before a Judge Does)

From the blueprint, these are the things to admit proactively:

1. **An attacker who knows your baseline can mimic it.** Stay under statistical thresholds, drift slowly enough to be absorbed as "normal." No behavioral detector fully solves this.

2. **Pattern deviation ≠ factual correctness.** An agent buying the wrong grocery item at the statistically right price and frequency won't be caught here. That's a grounding/verification problem, explicitly out of scope.

3. **Synthetic data ≠ real production traffic.** The anomaly patterns are modeled on real incidents but the underlying transaction data is fake. Don't overclaim generalization to real-world traffic distributions.

4. **Per-request detector re-training is expensive at scale.** Building the baseline and training the IF forest on every single request works fine for a hackathon with synthetic data. In production, you'd precompute and cache baselines, update them incrementally.

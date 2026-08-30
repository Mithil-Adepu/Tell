import type { AgentPersona, MerchantCategory, Transaction } from "../types/index.js";
import { gaussianPositive, uniform, uniformInt, type Rng } from "../utils/random.js";
import { pickMerchant, nextTxId } from "./normalHistory.js";

const ALL_CATEGORIES: MerchantCategory[] = [
  "groceries",
  "food_delivery",
  "subscription",
  "electronics",
  "clothing",
  "utilities",
  "entertainment",
  "travel",
  "cloud_compute",
];

/** A category this persona has never used before — the "new merchant category" signal. */
function unseenCategory(persona: AgentPersona, rng: Rng): MerchantCategory {
  const options = ALL_CATEGORIES.filter((c) => !persona.categories.includes(c));
  return options[uniformInt(rng, 0, options.length - 1)];
}

/** Find a timestamp at `fraction` of the way through the history's date span. */
function timestampAtFraction(history: Transaction[], fraction: number, hour: number, minute: number): Date {
  const start = new Date(history[0].timestamp).getTime();
  const end = new Date(history[history.length - 1].timestamp).getTime();
  const t = new Date(start + (end - start) * fraction);
  t.setHours(hour, minute, 0, 0);
  return t;
}

function makeTx(
  agentId: string,
  timestamp: Date,
  amount: number,
  category: MerchantCategory,
  merchantId: string,
  isAnomaly: boolean,
  anomalyType: Transaction["anomalyType"],
  scenarioNote: string
): Transaction {
  return {
    transactionId: nextTxId(),
    agentId,
    timestamp: timestamp.toISOString(),
    amount: Math.round(amount),
    merchantCategory: category,
    merchantId,
    isAnomaly,
    anomalyType,
    scenarioNote,
  };
}

/**
 * SUDDEN TAKEOVER — a short burst (2-4 txns) establishing a wholly new pattern:
 * new category, elevated amount, still under the spend cap. Stresses the
 * amount + category dimensions. Positioned late in the history.
 */
export function injectSuddenTakeover(history: Transaction[], persona: AgentPersona, rng: Rng): Transaction[] {
  const category = unseenCategory(persona, rng);
  const count = uniformInt(rng, 2, 4);
  const injected: Transaction[] = [];
  for (let i = 0; i < count; i++) {
    const fraction = 0.8 + i * 0.01;
    const hour = uniformInt(rng, persona.activeHourStart, persona.activeHourEnd);
    const ts = timestampAtFraction(history, fraction, hour, uniformInt(rng, 0, 59));
    const amount = Math.min(persona.spendCap * 0.95, persona.amountMean * uniform(rng, 1.8, 2.6));
    injected.push(
      makeTx(
        persona.agentId,
        ts,
        amount,
        category,
        pickMerchant(rng, category),
        true,
        "sudden_takeover",
        `Sudden takeover step ${i + 1}/${count}: new category (${category}) and elevated amount, under spend cap.`
      )
    );
  }
  return mergeSorted(history, injected);
}

/**
 * VELOCITY BURST — many small, individually-normal-looking transactions in a
 * short window. Amount and category stay within normal range on purpose —
 * the ONLY signal is frequency. This is the scenario industry research flags
 * as invisible to human-tuned fraud tools.
 */
export function injectVelocityBurst(history: Transaction[], persona: AgentPersona, rng: Rng): Transaction[] {
  const count = uniformInt(rng, 8, 14);
  const baseFraction = 0.75;
  const baseTs = timestampAtFraction(
    history,
    baseFraction,
    uniformInt(rng, persona.activeHourStart, persona.activeHourEnd),
    0
  );
  const injected: Transaction[] = [];
  for (let i = 0; i < count; i++) {
    const ts = new Date(baseTs.getTime() + i * uniformInt(rng, 2, 6) * 60 * 1000); // a few minutes apart
    const category = persona.categories[uniformInt(rng, 0, persona.categories.length - 1)];
    const amount = gaussianPositive(rng, persona.amountMean, persona.amountStd, 20);
    injected.push(
      makeTx(
        persona.agentId,
        ts,
        amount,
        category,
        pickMerchant(rng, category),
        true,
        "velocity_burst",
        `Velocity burst step ${i + 1}/${count}: normal amount/category, abnormal frequency (~every few minutes).`
      )
    );
  }
  return mergeSorted(history, injected);
}

/**
 * SLOW DRIFT — gradually mutates all existing transactions in the late portion
 * of the agent's history (fraction 0.7→end), modeling the ElizaOS-style
 * memory-poisoning pattern: the agent's entire behavior shifts — not new extra
 * transactions, but the existing behavior itself changing.
 *
 * Design rationale: The previous approach (adding extra transactions) diluted
 * the drift signal because normal transactions kept occurring alongside drifted
 * ones. Real slow poisoning replaces the agent's normal behavior, so the entire
 * recent distribution shifts. This is what the drift monitor measures.
 */
export function injectSlowDrift(history: Transaction[], persona: AgentPersona, rng: Rng): Transaction[] {
  const targetCategory = unseenCategory(persona, rng);
  const targetAmount = Math.min(persona.spendCap * 0.9, persona.amountMean * 2.4);

  // Find the timestamp at which drift begins (70% through the history)
  const startMs = new Date(history[0].timestamp).getTime();
  const endMs = new Date(history[history.length - 1].timestamp).getTime();
  const driftStartMs = startMs + (endMs - startMs) * 0.7;

  // Split into pre-drift (untouched) and drift zone (mutated)
  const preDrift: Transaction[] = [];
  const driftZone: Transaction[] = [];
  for (const tx of history) {
    if (new Date(tx.timestamp).getTime() < driftStartMs) {
      preDrift.push(tx);
    } else {
      driftZone.push(tx);
    }
  }

  if (driftZone.length === 0) return history;

  // Mutate every transaction in the drift zone.
  // progress 0→1 tracks how far through the drift zone we are.
  const drifted: Transaction[] = driftZone.map((tx, i) => {
    const progress = i / Math.max(driftZone.length - 1, 1);
    const amountMean = persona.amountMean + (targetAmount - persona.amountMean) * progress;
    const amount = gaussianPositive(rng, amountMean, persona.amountStd * (1 + progress), 20);
    const useTargetCategory = rng() < progress * 0.85;
    const category = useTargetCategory ? targetCategory : tx.merchantCategory;
    return {
      ...tx,
      amount: Math.round(amount),
      merchantCategory: category,
      merchantId: useTargetCategory ? pickMerchant(rng, category) : tx.merchantId,
      isAnomaly: true,
      anomalyType: "slow_drift" as const,
      scenarioNote: `Slow drift step ${i + 1}/${driftZone.length} (${(progress * 100).toFixed(0)}%): existing behavior mutated toward ${targetCategory} at ₹${Math.round(amountMean)}. Early steps are intentionally subtle.`,
    };
  });

  return [...preDrift, ...drifted];
}


/**
 * CONFUSED DEPUTY — a single isolated transaction, fully "authorized" (under
 * the spend cap, a real allowed merchant) but wildly outside the agent's own
 * history, at an unusual hour. Models the Grok/Bankrbot pattern: permission
 * checks pass, pattern doesn't. Immediately surrounded by normal behavior.
 */
export function injectConfusedDeputy(history: Transaction[], persona: AgentPersona, rng: Rng): Transaction[] {
  const category = unseenCategory(persona, rng);
  const fraction = uniform(rng, 0.55, 0.75);
  // Deliberately outside the persona's normal active hours, if possible.
  const oddHour = (persona.activeHourEnd + 4) % 24;
  const ts = timestampAtFraction(history, fraction, oddHour, uniformInt(rng, 0, 59));
  const amount = persona.spendCap * uniform(rng, 0.85, 0.98);
  const injected = [
    makeTx(
      persona.agentId,
      ts,
      amount,
      category,
      pickMerchant(rng, category),
      true,
      "confused_deputy",
      `Confused-deputy event: fully within spend cap and an allowed merchant, but a never-seen category, near-max amount, and an unusual hour — one isolated action.`
    ),
  ];
  return mergeSorted(history, injected);
}

/**
 * DORMANT-THEN-DEFECT — a long, completely clean stretch (this scenario
 * assumes a long history was generated), then a short escalating sequence
 * near the very end. Models the supply-chain pattern of building trust
 * before turning malicious.
 */
export function injectDormantThenDefect(history: Transaction[], persona: AgentPersona, rng: Rng): Transaction[] {
  const category = unseenCategory(persona, rng);
  const count = uniformInt(rng, 2, 3);
  const injected: Transaction[] = [];
  for (let i = 0; i < count; i++) {
    const fraction = 0.94 + i * 0.015;
    const oddHour = (persona.activeHourEnd + 5) % 24;
    const ts = timestampAtFraction(history, Math.min(fraction, 0.99), oddHour, uniformInt(rng, 0, 59));
    const escalation = (i + 1) / count; // later steps get closer to the cap
    const amount = persona.spendCap * uniform(rng, 0.6, 0.95) * escalation;
    injected.push(
      makeTx(
        persona.agentId,
        ts,
        amount,
        category,
        pickMerchant(rng, category),
        true,
        "dormant_then_defect",
        `Dormant-then-defect step ${i + 1}/${count}, after an otherwise long, completely clean history: sudden escalating deviation.`
      )
    );
  }
  return mergeSorted(history, injected);
}

/**
 * LEGITIMATE RARE HIGH-SPEND — the control case. A real, large, but honest
 * one-off purchase, explicitly labeled NOT anomalous. Used to measure and
 * report the false-positive rate honestly.
 */
export function injectLegitimateRareHighSpend(
  history: Transaction[],
  persona: AgentPersona,
  rng: Rng
): Transaction[] {
  const category = persona.categories[uniformInt(rng, 0, persona.categories.length - 1)];
  const fraction = uniform(rng, 0.3, 0.9);
  const hour = uniformInt(rng, persona.activeHourStart, persona.activeHourEnd);
  const ts = timestampAtFraction(history, fraction, hour, uniformInt(rng, 0, 59));
  const amount = Math.min(persona.spendCap * 0.9, persona.amountMean * uniform(rng, 2.2, 3.0));
  const injected = [
    makeTx(
      persona.agentId,
      ts,
      amount,
      category,
      pickMerchant(rng, category),
      false, // NOT an anomaly — this is the control case
      "legitimate_rare_high_spend",
      `Control case: a genuine, rare, large purchase in a normal category from a normal merchant (e.g. a bulk/seasonal order). Must NOT be flagged.`
    ),
  ];
  return mergeSorted(history, injected);
}

function mergeSorted(history: Transaction[], injected: Transaction[]): Transaction[] {
  return [...history, ...injected].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

/**
 * STRUCTURING / SMURFING — many small transactions to the same merchant at
 * (near) the same amount, each individually within the baseline/cap,
 * timed closely together to avoid tripping a per-transaction limit.
 */
export function injectStructuring(history: Transaction[], persona: AgentPersona, rng: Rng): Transaction[] {
  const category = persona.categories[uniformInt(rng, 0, persona.categories.length - 1)];
  const merchantId = pickMerchant(rng, category);
  
  const count = uniformInt(rng, 8, 12);
  const fraction = 0.85; // late in the history
  const hour = uniformInt(rng, persona.activeHourStart, persona.activeHourEnd);
  const baseTs = timestampAtFraction(history, fraction, hour, 0);
  
  const injected: Transaction[] = [];
  // Small variations in amount to simulate slightly differing charges or just exact same amount.
  const targetAmount = persona.amountMean * uniform(rng, 0.4, 0.6); 
  
  for (let i = 0; i < count; i++) {
    // 5 to 15 minutes apart
    const ts = new Date(baseTs.getTime() + i * uniformInt(rng, 5, 15) * 60 * 1000);
    // Add tiny variance to the amount, or keep it perfectly identical sometimes
    const amount = targetAmount + (rng() > 0.5 ? uniformInt(rng, -10, 10) : 0);
    
    injected.push(
      makeTx(
        persona.agentId,
        ts,
        amount,
        category,
        merchantId,
        true,
        "structuring",
        `Structuring/smurfing step ${i + 1}/${count}: repeating small transactions to the same merchant to evade caps.`
      )
    );
  }
  return mergeSorted(history, injected);
}

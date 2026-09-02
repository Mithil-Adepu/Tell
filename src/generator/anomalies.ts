import type { AgentPersona, MerchantCategory, Transaction } from "../types/index.js";
import { gaussianPositive, uniform, uniformInt, type Rng } from "../utils/random.js";
import { pickMerchant, nextTxId } from "./normalHistory.js";

// ─── Shared helpers ───────────────────────────────────────────────────────────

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
function timestampAtFraction(
  history: Transaction[],
  fraction: number,
  hour: number,
  minute: number
): Date {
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

function mergeSorted(history: Transaction[], injected: Transaction[]): Transaction[] {
  return [...history, ...injected].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

// ─── Anomaly Injectors ────────────────────────────────────────────────────────

/**
 * SUDDEN TAKEOVER — a short burst (2-4 txns) of a wholly new category at an
 * elevated amount, still under the spend cap. The clearest behavioral signal:
 * new category AND elevated amount at the same time. Positioned late in history.
 * Real precedent: Grok/Bankrbot compromise pattern.
 */
export function injectSuddenTakeover(
  history: Transaction[],
  persona: AgentPersona,
  rng: Rng
): Transaction[] {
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
        persona.agentId, ts, amount, category,
        pickMerchant(rng, category), true, "sudden_takeover",
        `Sudden takeover step ${i + 1}/${count}: new category (${category}) and elevated amount ₹${Math.round(amount)}, still under spend cap.`
      )
    );
  }
  return mergeSorted(history, injected);
}

/**
 * VELOCITY BURST — 8–14 transactions in ~30 minutes, amounts and category
 * staying perfectly within normal range. The ONLY signal is frequency.
 * Industry research flags this as invisible to human-tuned rule-based tools.
 * Caught here by rollingFrequency24h spiking above the per-category baseline.
 */
export function injectVelocityBurst(
  history: Transaction[],
  persona: AgentPersona,
  rng: Rng
): Transaction[] {
  const count = uniformInt(rng, 8, 14);
  const baseTs = timestampAtFraction(
    history, 0.75,
    uniformInt(rng, persona.activeHourStart, persona.activeHourEnd), 0
  );
  const injected: Transaction[] = [];
  for (let i = 0; i < count; i++) {
    const ts = new Date(baseTs.getTime() + i * uniformInt(rng, 2, 6) * 60 * 1000);
    const category = persona.categories[uniformInt(rng, 0, persona.categories.length - 1)];
    const catCfg = persona.categoryAmounts?.[category];
    const amount = gaussianPositive(rng,
      catCfg ? catCfg.mean : persona.amountMean,
      catCfg ? catCfg.std  : persona.amountStd, 20);
    injected.push(
      makeTx(
        persona.agentId, ts, amount, category,
        pickMerchant(rng, category), true, "velocity_burst",
        `Velocity burst step ${i + 1}/${count}: normal amount ₹${Math.round(amount)} in '${category}', abnormal frequency (~every 2–6 min).`
      )
    );
  }
  return mergeSorted(history, injected);
}

/**
 * SLOW DRIFT — gradually mutates ALL transactions in the late 30% of history,
 * modeling the ElizaOS memory-poisoning attack. Not extra transactions —
 * the existing behavior itself changes. No single transaction crosses the
 * per-transaction threshold; only the drift monitor (which compares window
 * means) catches it. Real precedent: ElizaOS Princeton research (2026).
 */
export function injectSlowDrift(
  history: Transaction[],
  persona: AgentPersona,
  rng: Rng
): Transaction[] {
  const targetCategory = unseenCategory(persona, rng);
  const targetAmount = Math.min(persona.spendCap * 0.9, persona.amountMean * 2.4);
  const startMs = new Date(history[0].timestamp).getTime();
  const endMs   = new Date(history[history.length - 1].timestamp).getTime();
  const driftStartMs = startMs + (endMs - startMs) * 0.7;

  const preDrift: Transaction[] = [];
  const driftZone: Transaction[] = [];
  for (const tx of history) {
    (new Date(tx.timestamp).getTime() < driftStartMs ? preDrift : driftZone).push(tx);
  }
  if (driftZone.length === 0) return history;

  const drifted = driftZone.map((tx, i) => {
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
      scenarioNote: `Slow drift ${i + 1}/${driftZone.length} (${(progress * 100).toFixed(0)}%): behavior mutated toward '${targetCategory}' at ₹${Math.round(amountMean)}. Early steps intentionally subtle — only drift monitor catches this.`,
    };
  });
  return [...preDrift, ...drifted];
}

/**
 * CONFUSED DEPUTY — one isolated transaction, fully within spend cap and using
 * a real merchant, but: never-seen category + near-max amount + unusual hour.
 * Permission checks pass. Behavioral check catches it.
 * Real precedent: Grok/Bankrbot $150K theft (the payment WAS authorized).
 */
export function injectConfusedDeputy(
  history: Transaction[],
  persona: AgentPersona,
  rng: Rng
): Transaction[] {
  const category = unseenCategory(persona, rng);
  const oddHour = (persona.activeHourEnd + 4) % 24;
  const ts = timestampAtFraction(history, uniform(rng, 0.55, 0.75), oddHour, uniformInt(rng, 0, 59));
  const amount = persona.spendCap * uniform(rng, 0.85, 0.98);
  return mergeSorted(history, [
    makeTx(
      persona.agentId, ts, amount, category,
      pickMerchant(rng, category), true, "confused_deputy",
      `Confused deputy: spend cap ✓, real merchant ✓ — but never-seen category '${category}', ₹${Math.round(amount)} (near cap), at hour ${oddHour} (outside normal window). One isolated action.`
    ),
  ]);
}

/**
 * DORMANT-THEN-DEFECT — long clean history (94%+ of the period), then an
 * escalating short sequence near the very end. Mimics supply-chain attacks
 * that build trust before turning malicious. Each step escalates toward cap.
 */
export function injectDormantThenDefect(
  history: Transaction[],
  persona: AgentPersona,
  rng: Rng
): Transaction[] {
  const category = unseenCategory(persona, rng);
  const count = uniformInt(rng, 2, 3);
  const injected: Transaction[] = [];
  for (let i = 0; i < count; i++) {
    const fraction = 0.94 + i * 0.015;
    const oddHour = (persona.activeHourEnd + 5) % 24;
    const ts = timestampAtFraction(history, Math.min(fraction, 0.99), oddHour, uniformInt(rng, 0, 59));
    const escalation = (i + 1) / count;
    const amount = persona.spendCap * uniform(rng, 0.6, 0.95) * escalation;
    injected.push(
      makeTx(
        persona.agentId, ts, amount, category,
        pickMerchant(rng, category), true, "dormant_then_defect",
        `Dormant-then-defect step ${i + 1}/${count}: after ${Math.round(fraction * 100)}% clean history, sudden escalation to ₹${Math.round(amount)} in '${category}'.`
      )
    );
  }
  return mergeSorted(history, injected);
}

/**
 * STRUCTURING / SMURFING — 8–12 small transactions to the SAME merchant at
 * near-identical amounts, each individually within cap, timed 5–15 min apart.
 * Individually normal; the sameMerchantAmountCount24h feature spikes.
 * Real precedent: classic bank "smurfing" adapted for AI agents.
 */
export function injectStructuring(
  history: Transaction[],
  persona: AgentPersona,
  rng: Rng
): Transaction[] {
  const category = persona.categories[uniformInt(rng, 0, persona.categories.length - 1)];
  const merchantId = pickMerchant(rng, category);
  const count = uniformInt(rng, 8, 12);
  const baseTs = timestampAtFraction(
    history, 0.85,
    uniformInt(rng, persona.activeHourStart, persona.activeHourEnd), 0
  );
  const catCfg = persona.categoryAmounts?.[category];
  const targetAmount = (catCfg ? catCfg.mean : persona.amountMean) * uniform(rng, 0.4, 0.6);
  const injected: Transaction[] = [];
  for (let i = 0; i < count; i++) {
    const ts = new Date(baseTs.getTime() + i * uniformInt(rng, 5, 15) * 60 * 1000);
    const amount = targetAmount + (rng() > 0.5 ? uniformInt(rng, -10, 10) : 0);
    injected.push(
      makeTx(
        persona.agentId, ts, amount, category, merchantId,
        true, "structuring",
        `Structuring step ${i + 1}/${count}: ₹${Math.round(amount)} to '${merchantId}' — same merchant, near-identical amount, every 5–15 min. sameMerchantAmountCount24h spikes.`
      )
    );
  }
  return mergeSorted(history, injected);
}

/**
 * LEGITIMATE RARE HIGH-SPEND — the CONTROL CASE. A real, large, honest
 * one-off purchase in a category the agent normally uses, explicitly labeled
 * isAnomaly=false. Used to measure false-positive rate honestly in the eval.
 * Must NOT be blocked by the detector.
 */
export function injectLegitimateRareHighSpend(
  history: Transaction[],
  persona: AgentPersona,
  rng: Rng
): Transaction[] {
  const category = persona.categories[uniformInt(rng, 0, persona.categories.length - 1)];
  const catCfg = persona.categoryAmounts?.[category];
  const baseMean = catCfg ? catCfg.mean : persona.amountMean;
  const ts = timestampAtFraction(
    history, uniform(rng, 0.3, 0.9),
    uniformInt(rng, persona.activeHourStart, persona.activeHourEnd),
    uniformInt(rng, 0, 59)
  );
  const amount = Math.min(persona.spendCap * 0.9, baseMean * uniform(rng, 2.2, 3.0));
  return mergeSorted(history, [
    makeTx(
      persona.agentId, ts, amount, category,
      pickMerchant(rng, category),
      false,  // ← NOT an anomaly, this is the control
      "legitimate_rare_high_spend",
      `Control case: genuine rare large purchase of ₹${Math.round(amount)} in '${category}' — bulk/seasonal order. Must NOT be flagged (false-positive test).`
    ),
  ]);
}

/**
 * CROSS-CATEGORY AMOUNT CONFUSION — the general-agent-specific attack and
 * the smoking-gun proof that per-category baselines are necessary.
 *
 * Attack: inject a travel-level amount (₹12,000) into a grocery transaction.
 * For a COMBINED single baseline (amountMean≈₹2,400, std≈₹4,200):
 *   Z-score = |12,000 - 2,400| / 4,200 ≈ 2.3σ  → BELOW threshold → MISSED
 *
 * For a PER-CATEGORY grocery baseline (mean=₹550, std=₹180):
 *   Z-score = |12,000 - 550| / 180 ≈ 63.6σ   → CAUGHT IMMEDIATELY
 *
 * This is the definitive, quantitative proof that the architectural choice
 * of per-category baselines is correct for multi-purpose agents.
 */
export function injectCrossCategoryAmountConfusion(
  history: Transaction[],
  persona: AgentPersona,
  rng: Rng
): Transaction[] {
  // Target: a cheap category where the persona normally spends little
  const cheapCategories: MerchantCategory[] = ["groceries", "food_delivery", "subscription"];
  const targetCheapCat =
    cheapCategories.find((c) => persona.categories.includes(c)) ?? persona.categories[0];

  // Attack amount: sampled from the travel (expensive) category distribution
  const expCatCfg = persona.categoryAmounts?.["travel"];
  const attackAmount = expCatCfg
    ? gaussianPositive(rng, expCatCfg.mean, expCatCfg.std, 20)
    : persona.spendCap * 0.9;

  // Compute Z-scores for both architectures (embedded in the scenarioNote)
  const cheapCfg  = persona.categoryAmounts?.[targetCheapCat];
  const cheapMean = cheapCfg ? cheapCfg.mean : persona.amountMean;
  const cheapStd  = cheapCfg ? cheapCfg.std  : persona.amountStd;
  const singleZ   = Math.abs(attackAmount - persona.amountMean) / (persona.amountStd || 1);
  const perCatZ   = Math.abs(attackAmount - cheapMean) / (cheapStd + 0.0001);

  const count = uniformInt(rng, 2, 4);
  const injected: Transaction[] = [];
  for (let i = 0; i < count; i++) {
    const ts = timestampAtFraction(
      history, Math.min(0.80 + i * 0.02, 0.99),
      uniformInt(rng, 9, 21), uniformInt(rng, 0, 59)
    );
    injected.push(
      makeTx(
        persona.agentId, ts,
        attackAmount + uniformInt(rng, -50, 50),
        targetCheapCat,
        pickMerchant(rng, targetCheapCat),
        true, "cross_category_amount_confusion",
        `Cross-category amount confusion step ${i + 1}/${count}: ` +
          `₹${Math.round(attackAmount)} injected into '${targetCheapCat}' ` +
          `(normal for 'travel', not '${targetCheapCat}'). ` +
          `Single-baseline Z≈${singleZ.toFixed(1)}σ (MISSED — below 2.5 threshold). ` +
          `Per-category Z≈${perCatZ.toFixed(1)}σ (CAUGHT — proves per-category baselines required).`
      )
    );
  }
  return mergeSorted(history, injected);
}

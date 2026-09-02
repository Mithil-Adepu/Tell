import type { AgentPersona, Transaction } from "../types/index.js";
import { gaussianPositive, uniform, uniformInt, weightedChoice, type Rng } from "../utils/random.js";

let txCounter = 0;
function nextTxId(): string {
  txCounter += 1;
  return `tx_${txCounter.toString().padStart(6, "0")}`;
}

/**
 * A handful of plausible merchant IDs per category, so "new merchant category
 * for this agent" and "brand new merchant, never-seen-before" are distinguishable
 * signals later in feature engineering.
 */
const MERCHANTS_BY_CATEGORY: Record<string, string[]> = {
  groceries: ["merchant_bigbasket", "merchant_zepto_grocery", "merchant_local_kirana"],
  food_delivery: ["merchant_swiggy", "merchant_zomato"],
  subscription: ["merchant_netflix", "merchant_spotify", "merchant_hotstar"],
  electronics: ["merchant_amazon_electronics", "merchant_croma"],
  clothing: ["merchant_myntra", "merchant_ajio"],
  utilities: ["merchant_electricity_board", "merchant_water_board", "merchant_isp"],
  entertainment: ["merchant_bookmyshow"],
  cloud_compute: ["merchant_cloud_aws", "merchant_cloud_gcp", "merchant_cloud_azure"],
  travel: ["merchant_makemytrip", "merchant_cleartrip", "merchant_goibibo"],
};

function pickMerchant(rng: Rng, category: string): string {
  const options = MERCHANTS_BY_CATEGORY[category] ?? ["merchant_generic"];
  return options[uniformInt(rng, 0, options.length - 1)];
}

/**
 * Generates `days` worth of normal transaction history for one persona,
 * starting at `startDate`. Every transaction here is unlabeled as normal
 * (isAnomaly: false, anomalyType: null) — this is the "nothing's wrong" data
 * the baseline is built from.
 */
export function generateNormalHistory(
  persona: AgentPersona,
  startDate: Date,
  days: number,
  rng: Rng
): Transaction[] {
  const transactions: Transaction[] = [];

  for (let day = 0; day < days; day++) {
    // Poisson-ish: use the persona's average rate, but let the actual count
    // per day wobble, so the stream doesn't look artificially metronomic.
    const expected = persona.transactionsPerDay;
    const roll = rng();
    const txThisDay = roll < expected ? (roll < expected * 0.15 ? 2 : 1) : 0;

    for (let i = 0; i < txThisDay; i++) {
      const hour = uniformInt(rng, persona.activeHourStart, persona.activeHourEnd);
      const minute = uniformInt(rng, 0, 59);
      const timestamp = new Date(startDate);
      timestamp.setDate(timestamp.getDate() + day);
      timestamp.setHours(hour, minute, 0, 0);

      const category = weightedChoice(rng, persona.categories, persona.categoryWeights);
      // Use per-category amount config if defined (for multi-purpose agents),
      // otherwise fall back to the global persona-level mean/std.
      const catAmountCfg = persona.categoryAmounts?.[category];
      const amtMean = catAmountCfg ? catAmountCfg.mean : persona.amountMean;
      const amtStd  = catAmountCfg ? catAmountCfg.std  : persona.amountStd;
      const amount = Math.round(gaussianPositive(rng, amtMean, amtStd, 20));

      transactions.push({
        transactionId: nextTxId(),
        agentId: persona.agentId,
        timestamp: timestamp.toISOString(),
        amount,
        merchantCategory: category,
        merchantId: pickMerchant(rng, category),
        isAnomaly: false,
        anomalyType: null,
        scenarioNote: null,
      });
    }
  }

  // keep chronological order
  transactions.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  return transactions;
}

export { pickMerchant, nextTxId };

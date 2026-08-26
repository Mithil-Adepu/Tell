import type { Transaction, FeatureVector } from "../types/index.js";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const AMOUNT_TOLERANCE = 20; // INR tolerance for "near-identical" amount

/**
 * Extracts raw numerical features for a single transaction.
 * @param transaction The transaction to extract features for.
 * @param historyUntilNow All transactions for this agent PRIOR to the current transaction.
 */
export function extractFeatures(transaction: Transaction, historyUntilNow: Transaction[]): FeatureVector {
  // 1. Amount
  const amount = transaction.amount;

  // 2. New Category Novelty
  const seenCategories = new Set(historyUntilNow.map(t => t.merchantCategory));
  const isNewCategory = seenCategories.has(transaction.merchantCategory) ? 0 : 1;

  // 3. Time of day deviation (Trigonometric encoding)
  const date = new Date(transaction.timestamp);
  const hourFloat = date.getUTCHours() + date.getUTCMinutes() / 60;
  const hourSin = Math.sin((hourFloat / 24) * 2 * Math.PI);
  const hourCos = Math.cos((hourFloat / 24) * 2 * Math.PI);

  // 4 & 5. Rolling frequencies (Last 24 hours)
  const txTime = date.getTime();
  const windowStart = txTime - ONE_DAY_MS;
  
  let rollingFrequency24h = 0;
  let sameMerchantAmountCount24h = 0;

  // Since history is chronological, we could optimize, but a simple loop is fine for this scale
  for (let i = historyUntilNow.length - 1; i >= 0; i--) {
    const pastTx = historyUntilNow[i];
    const pastTime = new Date(pastTx.timestamp).getTime();
    
    if (pastTime < windowStart) {
      break; // Outside the 24h window
    }

    rollingFrequency24h++;

    // Check same-merchant / similar-amount
    if (pastTx.merchantId === transaction.merchantId) {
      if (Math.abs(pastTx.amount - transaction.amount) <= AMOUNT_TOLERANCE) {
        sameMerchantAmountCount24h++;
      }
    }
  }

  return {
    amount,
    isNewCategory,
    hourSin,
    hourCos,
    rollingFrequency24h,
    sameMerchantAmountCount24h,
  };
}

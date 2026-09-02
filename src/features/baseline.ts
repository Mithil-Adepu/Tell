import type { Transaction, AgentBaseline, FeatureVector, MerchantCategory } from "../types/index.js";
import { extractFeatures } from "./extractor.js";

/**
 * Minimum number of transactions in a category before we trust a baseline.
 * Below this, we have cold-start for that category.
 */
const MIN_CATEGORY_HISTORY = 5;

/**
 * Builds a behavioral baseline for one specific (agentId, category) pair.
 *
 * Key design change from the original single-agent baseline:
 * `categoryHistory` must already be filtered to a single merchant category.
 * Feature extraction also uses only same-category prior transactions as context,
 * so `rollingFrequency24h` becomes category-specific velocity (not total agent
 * activity). This means a multi-purpose agent buying groceries is compared
 * only against its own grocery history — not polluted by electronics or travel
 * purchases which would widen the distribution and blind the detector.
 *
 * Returns null if there are fewer than MIN_CATEGORY_HISTORY transactions in
 * this category (Cold-Start Guard per category).
 */
export function buildCategoryBaseline(
  agentId: string,
  category: MerchantCategory,
  categoryHistory: Transaction[]
): AgentBaseline | null {
  if (categoryHistory.length < MIN_CATEGORY_HISTORY) return null;

  const featuresList: FeatureVector[] = [];

  // Extract features for every transaction, using only same-category prior
  // transactions as context. This ensures the baseline reflects category-specific
  // patterns, not the agent's full mixed-category activity.
  for (let i = 0; i < categoryHistory.length; i++) {
    const tx = categoryHistory[i];
    const historyUntilNow = categoryHistory.slice(0, i);
    featuresList.push(extractFeatures(tx, historyUntilNow));
  }

  // ── Compute per-feature means ────────────────────────────────────────────
  const sum: Record<keyof FeatureVector, number> = {
    amount: 0,
    isNewCategory: 0,
    hourSin: 0,
    hourCos: 0,
    rollingFrequency24h: 0,
    sameMerchantAmountCount24h: 0,
  };

  for (const fv of featuresList) {
    for (const key of Object.keys(sum) as Array<keyof FeatureVector>) {
      sum[key] += fv[key];
    }
  }

  const featureMeans: any = {};
  for (const key of Object.keys(sum) as Array<keyof FeatureVector>) {
    featureMeans[key] = sum[key] / featuresList.length;
  }

  // ── Compute per-feature standard deviations ──────────────────────────────
  const varianceSum: Record<keyof FeatureVector, number> = {
    amount: 0,
    isNewCategory: 0,
    hourSin: 0,
    hourCos: 0,
    rollingFrequency24h: 0,
    sameMerchantAmountCount24h: 0,
  };

  for (const fv of featuresList) {
    for (const key of Object.keys(varianceSum) as Array<keyof FeatureVector>) {
      varianceSum[key] += Math.pow(fv[key] - featureMeans[key], 2);
    }
  }

  const featureStds: any = {};
  for (const key of Object.keys(varianceSum) as Array<keyof FeatureVector>) {
    // Add epsilon (0.0001) to prevent std = 0 (e.g. if every transaction in
    // this category has the exact same amount — common for subscriptions).
    featureStds[key] = Math.sqrt(varianceSum[key] / categoryHistory.length) + 0.0001;
  }

  return {
    agentId,
    category,
    transactionCount: categoryHistory.length,
    featureMeans: featureMeans as FeatureVector,
    featureStds: featureStds as FeatureVector,
  };
}

/**
 * Groups an agent's full history by merchant category and builds one baseline
 * per category. Only categories with >= MIN_CATEGORY_HISTORY transactions get a
 * baseline — categories with too few transactions are treated as cold-start for
 * that specific category.
 *
 * This is the top-level entry point used by AgentDetector.
 */
export function buildAllCategoryBaselines(
  agentId: string,
  history: Transaction[]
): Map<MerchantCategory, AgentBaseline> {
  // Group by category, preserving chronological order within each group
  const byCategory = new Map<MerchantCategory, Transaction[]>();
  for (const tx of history) {
    const list = byCategory.get(tx.merchantCategory) ?? [];
    list.push(tx);
    byCategory.set(tx.merchantCategory, list);
  }

  const result = new Map<MerchantCategory, AgentBaseline>();
  for (const [category, catHistory] of byCategory) {
    const baseline = buildCategoryBaseline(agentId, category, catHistory);
    if (baseline) result.set(category, baseline);
  }
  return result;
}

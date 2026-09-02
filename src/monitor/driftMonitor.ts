import { extractFeatures } from "../features/extractor.js";
import type { Transaction, FeatureVector, DriftResult, MerchantCategory } from "../types/index.js";

/**
 * Drift detection works by splitting an agent's per-category history into two
 * non-overlapping windows:
 *
 *  |---- REFERENCE WINDOW (50%) ----|-- gap (15%) --|-- RECENT WINDOW (35%) --|
 *
 * The reference window defines what "true normal" looked like for that category.
 * The recent window shows what the agent has been doing in that category lately.
 * The gap lets real drift accumulate before we measure it.
 *
 * KEY UPGRADE FROM v1: Drift is now checked per merchant category, not across
 * the agent's full mixed history. For a multi-purpose agent, the overall amount
 * distribution is wide (₹200 groceries + ₹12,000 travel = high std), making a
 * single-mean drift check nearly blind. Per-category drift is sharp: if the
 * grocery average drifts from ₹550 to ₹1,800, that's caught immediately even
 * if the travel category is perfectly stable.
 *
 * We compute the mean feature vector for each window, then measure how far the
 * recent mean has drifted from the reference mean, in units of the reference
 * window's standard deviation (a second-order Z-score). The worst-drifting
 * category's result is returned.
 */

const DRIFT_THRESHOLD = 1.8;

/**
 * Only these features are used for drift detection.
 * Rolling/count features (rollingFrequency24h, sameMerchantAmountCount24h) are
 * deliberately excluded: they measure burst events, not gradual behavioral drift.
 * Those burst events are already caught by the per-transaction detector (Check 2).
 * Drift is best measured on stable, slowly-changing features.
 */
const DRIFT_FEATURES: Array<keyof FeatureVector> = ["amount", "isNewCategory", "hourSin", "hourCos"];

/** The fraction of (per-category) history to use as the reference (early) window. */
const REFERENCE_END_FRACTION = 0.5;

/**
 * The fraction from which the recent window starts.
 * Must be > REFERENCE_END_FRACTION (to create a gap).
 * The slow_drift injector starts at fraction 0.7 of the FULL history, which
 * maps to a similar fraction within the food_delivery category history.
 * 0.65 gives a 15% gap, sufficient to let drift accumulate.
 */
const RECENT_START_FRACTION = 0.65;

/** Minimum transactions required in each window for a meaningful drift measurement. */
const MIN_WINDOW_SIZE = 5;

/**
 * Checks for behavioral drift in each merchant category separately, then
 * returns the result for the worst (most-drifted) category.
 *
 * The public signature is unchanged — callers still pass full history.
 * The per-category split is handled internally.
 */
export function checkDrift(agentId: string, history: Transaction[]): DriftResult {
  const nullResult: DriftResult = {
    agentId,
    isDrifting: false,
    maxDriftFeature: null,
    maxDriftScore: 0,
    featureDriftScores: {},
    driftingCategory: null,
  };

  if (history.length === 0) return nullResult;

  // ── Group by category ────────────────────────────────────────────────────
  const byCategory = new Map<MerchantCategory, Transaction[]>();
  for (const tx of history) {
    const list = byCategory.get(tx.merchantCategory) ?? [];
    list.push(tx);
    byCategory.set(tx.merchantCategory, list);
  }

  // ── Check drift per category; keep the worst result ──────────────────────
  let worstResult = nullResult;
  for (const [category, catHistory] of byCategory) {
    const result = checkCategoryDrift(agentId, category, catHistory);
    if (result.maxDriftScore > worstResult.maxDriftScore) {
      worstResult = result;
    }
  }

  return worstResult;
}

/**
 * Drift detection for a single (agent, category) pair.
 * Uses the same reference/gap/recent window design as the original,
 * but applied to category-filtered history only.
 */
function checkCategoryDrift(
  agentId: string,
  category: MerchantCategory,
  history: Transaction[]
): DriftResult {
  const nullResult: DriftResult = {
    agentId,
    isDrifting: false,
    maxDriftFeature: null,
    maxDriftScore: 0,
    featureDriftScores: {},
    driftingCategory: null,
  };

  const refEndIdx = Math.floor(history.length * REFERENCE_END_FRACTION);
  const recentStartIdx = Math.floor(history.length * RECENT_START_FRACTION);

  const referenceHistory = history.slice(0, refEndIdx);
  const recentHistory = history.slice(recentStartIdx);

  // Need a minimum number of transactions in each window for a meaningful baseline
  if (referenceHistory.length < MIN_WINDOW_SIZE || recentHistory.length < MIN_WINDOW_SIZE) {
    return nullResult;
  }

  // Compute feature vectors for every transaction in each window.
  // Context for each transaction is limited to prior transactions within the
  // same window (self-contained, no look-ahead).
  const refFeatures = extractWindowFeatures(referenceHistory);
  const recentFeatures = extractWindowFeatures(recentHistory);

  // Compute mean and std for the reference window across each feature dimension
  const refMeans = computeMeans(refFeatures);
  const refStds = computeStds(refFeatures, refMeans);

  // Compute mean for the recent window
  const recentMeans = computeMeans(recentFeatures);

  // Compute per-feature drift score: |recent_mean - ref_mean| / ref_std
  const driftScores: Partial<Record<keyof FeatureVector, number>> = {};
  let maxDriftScore = 0;
  let maxDriftFeature: keyof FeatureVector | null = null;

  for (const key of DRIFT_FEATURES) {
    const refStd = refStds[key];
    // epsilon prevents divide-by-zero; if reference std is 0, ANY change is infinite drift
    const driftScore = Math.abs(recentMeans[key] - refMeans[key]) / (refStd + 0.0001);
    driftScores[key] = driftScore;

    if (driftScore > maxDriftScore) {
      maxDriftScore = driftScore;
      maxDriftFeature = key;
    }
  }

  const isDrifting = maxDriftScore > DRIFT_THRESHOLD;

  return {
    agentId,
    isDrifting,
    maxDriftFeature,
    maxDriftScore,
    featureDriftScores: driftScores,
    driftingCategory: isDrifting ? category : null,
  };
}

/**
 * Extracts feature vectors for every transaction in a window,
 * using only prior transactions within that same window as context.
 * This keeps the context window self-contained.
 */
function extractWindowFeatures(window: Transaction[]): FeatureVector[] {
  const result: FeatureVector[] = [];
  for (let i = 0; i < window.length; i++) {
    result.push(extractFeatures(window[i], window.slice(0, i)));
  }
  return result;
}

function computeMeans(features: FeatureVector[]): Record<keyof FeatureVector, number> {
  const keys = Object.keys(features[0]) as Array<keyof FeatureVector>;
  const sums: any = {};
  for (const k of keys) sums[k] = 0;
  for (const fv of features) {
    for (const k of keys) sums[k] += fv[k];
  }
  const means: any = {};
  for (const k of keys) means[k] = sums[k] / features.length;
  return means;
}

function computeStds(
  features: FeatureVector[],
  means: Record<keyof FeatureVector, number>
): Record<keyof FeatureVector, number> {
  const keys = Object.keys(means) as Array<keyof FeatureVector>;
  const varSums: any = {};
  for (const k of keys) varSums[k] = 0;
  for (const fv of features) {
    for (const k of keys) varSums[k] += Math.pow(fv[k] - means[k], 2);
  }
  const stds: any = {};
  for (const k of keys) stds[k] = Math.sqrt(varSums[k] / features.length);
  return stds;
}

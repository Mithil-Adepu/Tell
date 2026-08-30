import { extractFeatures } from "../features/extractor.js";
import type { Transaction, FeatureVector, DriftResult } from "../types/index.js";

/**
 * Drift detection works by splitting an agent's history into two non-overlapping windows:
 *
 *  |---- REFERENCE WINDOW (50%) ----|-- gap (20%) --|-- RECENT WINDOW (30%) --|
 *
 * The reference window defines what "true normal" looked like early on.
 * The recent window shows what the agent has been doing lately.
 * The gap lets real drift accumulate before we measure it.
 *
 * We compute the mean feature vector for each window, then measure how far
 * the recent mean has drifted from the reference mean, in units of the
 * reference window's standard deviation (i.e., a second-order Z-score).
 *
 * If any feature has drifted more than DRIFT_THRESHOLD standard deviations,
 * we flag the agent as potentially being slowly poisoned.
 */

const DRIFT_THRESHOLD = 1.8;

/**
 * Only these features are used for drift detection.
 * Rolling/count features (rollingFrequency24h, sameMerchantAmountCount24h) are
 * deliberately excluded: they measure *burst events*, not gradual behavioral drift.
 * A velocity burst in the recent window would cause a false drift positive.
 * Those burst events are already caught by the per-transaction detector (Step 3).
 * Drift is best measured on stable, slowly-changing features.
 */
const DRIFT_FEATURES: Array<keyof FeatureVector> = ["amount", "isNewCategory", "hourSin", "hourCos"];


/** The fraction of history to use as the reference (early) window. */
const REFERENCE_END_FRACTION = 0.5;

/**
 * The fraction of history from which the recent window starts.
 * Must be > REFERENCE_END_FRACTION (to create a gap).
 * The slow_drift injector starts at fraction 0.7, so this must be below 0.98
 * to ensure recent window captures drifted transactions.
 * 0.65 gives a 15% gap, which is sufficient to let drift accumulate.
 */
const RECENT_START_FRACTION = 0.65;

export function checkDrift(agentId: string, history: Transaction[]): DriftResult {
  const refEndIdx = Math.floor(history.length * REFERENCE_END_FRACTION);
  const recentStartIdx = Math.floor(history.length * RECENT_START_FRACTION);

  const referenceHistory = history.slice(0, refEndIdx);
  const recentHistory = history.slice(recentStartIdx);

  const nullResult: DriftResult = {
    agentId,
    isDrifting: false,
    maxDriftFeature: null,
    maxDriftScore: 0,
    featureDriftScores: {},
  };

  // Need a minimum of 5 transactions in each window to get a meaningful baseline
  if (referenceHistory.length < 5 || recentHistory.length < 5) {
    return nullResult;
  }

  // Compute feature vectors for every transaction in each window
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

  // Only score features that are stable trend indicators (see DRIFT_FEATURES comment above)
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

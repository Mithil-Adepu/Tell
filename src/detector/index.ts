import { buildAllCategoryBaselines } from "../features/baseline.js";
import { extractFeatures } from "../features/extractor.js";
import { IsolationForest } from "./isolationForest.js";
import { evaluateZScore } from "./zscore.js";
import { makeRng } from "../utils/random.js";
import type { Transaction, AgentBaseline, FeatureVector, MerchantCategory } from "../types/index.js";

/**
 * Deterministic hash of a string → 32-bit unsigned integer seed.
 * We include the category in the string so each (agent, category) pair
 * gets a reproducibly different RNG seed for its Isolation Forest,
 * ensuring independent randomness across categories.
 */
function hashString(s: string): number {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  }
  return h >>> 0; // convert to unsigned 32-bit
}

export interface EvaluationResult {
  isAnomalous: boolean;
  reason: string | null;
  zScoreMax: number;
  zScoreFeature: keyof FeatureVector | null;
  isolationForestScore: number;
  /** Which category was evaluated (null if cold-start with no baselines at all). */
  evaluatedCategory: MerchantCategory | null;
}

// Combined with IF, 2.5 is the right tradeoff (3.0 was too strict)
const Z_SCORE_THRESHOLD = 2.5;
// Standard IF threshold is > 0.5, often 0.6–0.7 for strong anomalies
const IF_SCORE_THRESHOLD = 0.65;

export class AgentDetector {
  /**
   * One baseline per merchant category that the agent has established history in.
   * e.g. { "groceries" → baseline, "food_delivery" → baseline }
   */
  private baselines: Map<MerchantCategory, AgentBaseline> = new Map();

  /**
   * One Isolation Forest per merchant category, trained on that category's
   * feature vectors only. This keeps each forest's decision boundary tight
   * around what's normal for that specific type of transaction.
   */
  private forests: Map<MerchantCategory, IsolationForest> = new Map();

  /**
   * Initializes the detector by building one category-specific baseline and
   * Isolation Forest for every merchant category that has enough history.
   */
  constructor(private agentId: string, trainingHistory: Transaction[]) {
    const allBaselines = buildAllCategoryBaselines(agentId, trainingHistory);

    for (const [category, baseline] of allBaselines) {
      this.baselines.set(category, baseline);

      // Filter training history to this category only; use same-category prior
      // context for feature extraction (mirrors how the baseline was built).
      const catHistory = trainingHistory.filter((tx) => tx.merchantCategory === category);
      const trainingFeatures: FeatureVector[] = [];
      for (let i = 0; i < catHistory.length; i++) {
        trainingFeatures.push(extractFeatures(catHistory[i], catHistory.slice(0, i)));
      }

      // Seed includes category string so grocery-IF and electronics-IF are
      // independently random (different trees, different splits).
      const forest = new IsolationForest(
        100,
        256,
        makeRng(hashString(`${agentId}:${category}`))
      );
      forest.train(trainingFeatures);
      this.forests.set(category, forest);
    }
  }

  /**
   * Evaluates a new transaction against the per-category baseline and forest.
   *
   * Three possible outcomes:
   *   1. Cold-start (no baselines built for ANY category) → pass through.
   *   2. Unknown category (agent has never / rarely used this category) → block.
   *      This catches the "confused deputy" / sudden takeover pattern at the
   *      architecture level, before even running ML scoring.
   *   3. Known category → run Z-score + IF, require BOTH to agree (AND-gate).
   */
  public evaluate(transaction: Transaction, historyUntilNow: Transaction[]): EvaluationResult {
    const category = transaction.merchantCategory;

    // ── Case 1: Cold-start — no baselines for any category yet ─────────────
    if (this.baselines.size === 0) {
      return {
        isAnomalous: false,
        reason: "Cold start (insufficient baseline for any category)",
        zScoreMax: 0,
        zScoreFeature: null,
        isolationForestScore: 0,
        evaluatedCategory: null,
      };
    }

    // ── Case 2: Unknown category — never (or rarely) used before ───────────
    // The agent doesn't have an established baseline for this merchant category.
    // A grocery-only agent suddenly attempting an electronics purchase has NO
    // established electronics baseline, so we flag it immediately without needing
    // ML scoring. This is stronger than the old isNewCategory binary feature.
    const baseline = this.baselines.get(category);
    const forest = this.forests.get(category);
    if (!baseline || !forest) {
      return {
        isAnomalous: true,
        reason: `Unknown category '${category}' — agent '${this.agentId}' has no established baseline for it (never used or too few prior transactions)`,
        zScoreMax: 0,
        zScoreFeature: null,
        isolationForestScore: 0,
        evaluatedCategory: category,
      };
    }

    // ── Case 3: Known category — evaluate against category-specific baseline ─
    // Use only same-category prior transactions as context, matching how the
    // baseline and forest were built. This makes rollingFrequency24h a
    // category-specific velocity signal (not total agent busyness).
    const catHistoryUntilNow = historyUntilNow.filter((tx) => tx.merchantCategory === category);
    const features = extractFeatures(transaction, catHistoryUntilNow);

    const zScoreRes = evaluateZScore(features, baseline);
    const ifScore = forest.score(features);

    const isZScoreAnomalous = zScoreRes.maxZScore > Z_SCORE_THRESHOLD;
    const isIFAnomalous = ifScore > IF_SCORE_THRESHOLD;

    // Dual-signal AND-gating: require both detectors to agree.
    // A single-detector trigger on a genuine rare-but-legitimate purchase is
    // enough to suppress it; requiring both keeps the false-positive rate low.
    const isAnomalous = isZScoreAnomalous && isIFAnomalous;

    let reason = null;
    if (isAnomalous) {
      reason = `[${category}] IF Score ${ifScore.toFixed(2)} > ${IF_SCORE_THRESHOLD} AND Feature '${zScoreRes.maxFeature}' Z-Score ${zScoreRes.maxZScore.toFixed(2)} > ${Z_SCORE_THRESHOLD}`;
    }

    return {
      isAnomalous,
      reason,
      zScoreMax: zScoreRes.maxZScore,
      zScoreFeature: zScoreRes.maxFeature,
      isolationForestScore: ifScore,
      evaluatedCategory: category,
    };
  }
}

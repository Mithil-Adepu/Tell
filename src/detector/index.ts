import { buildBaseline } from "../features/baseline.js";
import { extractFeatures } from "../features/extractor.js";
import { IsolationForest } from "./isolationForest.js";
import { evaluateZScore } from "./zscore.js";
import type { Transaction, AgentBaseline, FeatureVector } from "../types/index.js";

export interface EvaluationResult {
  isAnomalous: boolean;
  reason: string | null;
  zScoreMax: number;
  zScoreFeature: keyof FeatureVector | null;
  isolationForestScore: number;
}

const Z_SCORE_THRESHOLD = 2.5;  // Combined with IF, 2.5 is the right tradeoff (3.0 was too strict)
const IF_SCORE_THRESHOLD = 0.65; // standard IF threshold is > 0.5, often 0.6 to 0.7 for strong anomalies

export class AgentDetector {
  private baseline: AgentBaseline | null = null;
  private iforest: IsolationForest | null = null;

  /**
   * Initializes the detector by building the statistical baseline 
   * and training the Isolation Forest on the agent's history.
   */
  constructor(private agentId: string, private trainingHistory: Transaction[]) {
    this.baseline = buildBaseline(agentId, trainingHistory);

    if (this.baseline) {
      // Extract features for all training transactions to train the forest
      const trainingFeatures: FeatureVector[] = [];
      for (let i = 0; i < trainingHistory.length; i++) {
        trainingFeatures.push(extractFeatures(trainingHistory[i], trainingHistory.slice(0, i)));
      }

      this.iforest = new IsolationForest(100, 256);
      this.iforest.train(trainingFeatures);
    }
  }

  /**
   * Evaluates a new transaction against the learned baseline and forest.
   * A transaction is anomalous if and only if BOTH detectors agree.
   */
  public evaluate(transaction: Transaction, historyUntilNow: Transaction[]): EvaluationResult {
    if (!this.baseline || !this.iforest) {
      // Cold-Start Guard
      return {
        isAnomalous: false,
        reason: "Cold start (insufficient baseline)",
        zScoreMax: 0,
        zScoreFeature: null,
        isolationForestScore: 0,
      };
    }

    const features = extractFeatures(transaction, historyUntilNow);
    
    const zScoreRes = evaluateZScore(features, this.baseline);
    const ifScore = this.iforest.score(features);

    const isZScoreAnomalous = zScoreRes.maxZScore > Z_SCORE_THRESHOLD;
    const isIFAnomalous = ifScore > IF_SCORE_THRESHOLD;

    // Dual-signal AND-gating
    const isAnomalous = isZScoreAnomalous && isIFAnomalous;

    let reason = null;
    if (isAnomalous) {
      reason = `Isolation Forest Score ${ifScore.toFixed(2)} > ${IF_SCORE_THRESHOLD} AND Feature '${zScoreRes.maxFeature}' Z-Score ${zScoreRes.maxZScore.toFixed(2)} > ${Z_SCORE_THRESHOLD}`;
    }

    return {
      isAnomalous,
      reason,
      zScoreMax: zScoreRes.maxZScore,
      zScoreFeature: zScoreRes.maxFeature,
      isolationForestScore: ifScore,
    };
  }
}

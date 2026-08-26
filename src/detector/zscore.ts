import type { FeatureVector, AgentBaseline } from "../types/index.js";

export interface ZScoreResult {
  maxZScore: number;
  maxFeature: keyof FeatureVector;
  features: Record<keyof FeatureVector, number>;
}

export function evaluateZScore(features: FeatureVector, baseline: AgentBaseline): ZScoreResult {
  let maxZScore = 0;
  let maxFeature: keyof FeatureVector = "amount";
  const scores: Partial<Record<keyof FeatureVector, number>> = {};

  const keys = Object.keys(features) as Array<keyof FeatureVector>;
  
  for (const key of keys) {
    const val = features[key];
    const mean = baseline.featureMeans[key];
    const std = baseline.featureStds[key];
    
    // Calculate z-score. We use Math.abs to check for magnitude of deviation.
    // std is guaranteed to be > 0 due to epsilon in baseline.ts
    const zScore = Math.abs(val - mean) / std;
    scores[key] = zScore;

    if (zScore > maxZScore) {
      maxZScore = zScore;
      maxFeature = key;
    }
  }

  return {
    maxZScore,
    maxFeature,
    features: scores as Record<keyof FeatureVector, number>
  };
}

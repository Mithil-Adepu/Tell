import type { Transaction, AgentBaseline, FeatureVector } from "../types/index.js";
import { extractFeatures } from "./extractor.js";

/**
 * Builds a behavioral baseline from an agent's historical transactions.
 * If the agent has fewer than 5 transactions, returns null (Cold-Start Guard).
 */
export function buildBaseline(agentId: string, history: Transaction[]): AgentBaseline | null {
  if (history.length < 5) {
    return null;
  }

  const featuresList: FeatureVector[] = [];

  // Extract features for every transaction in the history, 
  // using all preceding transactions as context.
  for (let i = 0; i < history.length; i++) {
    const tx = history[i];
    const historyUntilNow = history.slice(0, i);
    const fv = extractFeatures(tx, historyUntilNow);
    featuresList.push(fv);
  }

  // Initialize accumulators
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
    // Add a tiny epsilon (0.0001) to prevent a standard deviation of EXACTLY 0.
    // e.g. for metered-billing-bot-1 which always has identical amount and frequency.
    featureStds[key] = Math.sqrt(varianceSum[key] / history.length) + 0.0001;
  }

  return {
    agentId,
    transactionCount: history.length,
    featureMeans: featureMeans as FeatureVector,
    featureStds: featureStds as FeatureVector,
  };
}

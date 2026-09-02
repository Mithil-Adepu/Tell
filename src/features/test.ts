import { readFileSync } from "node:fs";
import { buildAllCategoryBaselines } from "./baseline.js";
import { extractFeatures } from "./extractor.js";
import type { GeneratedDataset, Transaction, MerchantCategory } from "../types/index.js";

function main() {
  const data: GeneratedDataset = JSON.parse(readFileSync("data/dataset.json", "utf-8"));
  
  // Group transactions by agent
  const byAgent = new Map<string, Transaction[]>();
  for (const tx of data.transactions) {
    const list = byAgent.get(tx.agentId) ?? [];
    list.push(tx);
    byAgent.set(tx.agentId, list);
  }

  const BASELINE_WINDOW = 5; // Use first 5 transactions per category for the baseline

  for (const [agentId, history] of byAgent) {
    if (history.length < BASELINE_WINDOW) continue;

    const trainingData = history.slice(0, Math.floor(history.length * 0.7));
    const testData = history.slice(Math.floor(history.length * 0.7));

    const baselines = buildAllCategoryBaselines(agentId, trainingData);
    if (baselines.size === 0) continue;

    console.log(`\n=== Testing Agent: ${agentId} (${baselines.size} category baseline(s)) ===`);
    for (const [cat, bl] of baselines) {
      console.log(`  [${cat}] sameMerchantAmountCount24h → Mean: ${bl.featureMeans.sameMerchantAmountCount24h.toFixed(2)}, Std: ${bl.featureStds.sameMerchantAmountCount24h.toFixed(2)}`);
    }

    let maxStructuringZ = 0;
    let maxNormalZ = 0;

    for (let i = 0; i < testData.length; i++) {
      const tx = testData[i];
      const category = tx.merchantCategory as MerchantCategory;
      const baseline = baselines.get(category);
      if (!baseline) continue; // cold-start for this category in test split

      // Use category-filtered history as context (matches new baseline logic)
      const catHistoryUntilNow = [...trainingData, ...testData.slice(0, i)]
        .filter(t => t.merchantCategory === category);

      const features = extractFeatures(tx, catHistoryUntilNow);

      // Calculate z-score for sameMerchantAmountCount24h
      const val = features.sameMerchantAmountCount24h;
      const mean = baseline.featureMeans.sameMerchantAmountCount24h;
      const std = baseline.featureStds.sameMerchantAmountCount24h;

      const zScore = Math.abs(val - mean) / std;

      if (tx.isAnomaly && tx.anomalyType === "structuring") {
        if (zScore > maxStructuringZ) maxStructuringZ = zScore;
      } else if (!tx.isAnomaly) {
        if (zScore > maxNormalZ) maxNormalZ = zScore;
      }
    }

    if (agentId === "travel-booking-bot-1") {
      console.log(`  Max Z-Score for structuring anomaly: ${maxStructuringZ.toFixed(2)} (EXPECT HIGH)`);
      console.log(`  Max Z-Score for normal txns: ${maxNormalZ.toFixed(2)}`);
    } else if (agentId === "metered-billing-bot-1") {
      console.log(`  Max Z-Score for normal identical txns: ${maxNormalZ.toFixed(2)} (EXPECT LOW, meaning NO false positives)`);
    }
  }
}

main();

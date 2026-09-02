/**
 * Detector evaluation harness.
 * 
 * Splits each agent's history into training (first 70%) and test (remaining 30%).
 * Trains an AgentDetector on the training split, then evaluates every test transaction.
 * Reports precision, recall, and a false-positive breakdown.
 */
import { readFileSync } from "node:fs";
import { AgentDetector } from "./index.js";
import type { GeneratedDataset, Transaction } from "../types/index.js";

function main() {
  const data: GeneratedDataset = JSON.parse(readFileSync("data/dataset.json", "utf-8"));

  // Group transactions by agent (already in chronological order from the generator)
  const byAgent = new Map<string, Transaction[]>();
  for (const tx of data.transactions) {
    const list = byAgent.get(tx.agentId) ?? [];
    list.push(tx);
    byAgent.set(tx.agentId, list);
  }

  let truePositives = 0;
  let falsePositives = 0;
  let trueNegatives = 0;
  let falseNegatives = 0;

  const falsePositiveDetails: string[] = [];
  const falseNegativeDetails: string[] = [];

  for (const [agentId, history] of byAgent) {
    const splitAt = Math.floor(history.length * 0.7);
    const trainingData = history.slice(0, splitAt);
    const testData = history.slice(splitAt);

    if (trainingData.length < 5) {
      console.log(`Skipping ${agentId}: not enough training data (${trainingData.length} txns).`);
      continue;
    }

    const detector = new AgentDetector(agentId, trainingData);

    for (let i = 0; i < testData.length; i++) {
      const tx = testData[i];
      // historyUntilNow = full training history + all test transactions seen so far
      const historyUntilNow = [...trainingData, ...testData.slice(0, i)];
      const result = detector.evaluate(tx, historyUntilNow);

      const actualPositive = tx.isAnomaly;
      const predictedPositive = result.isAnomalous;

      if (actualPositive && predictedPositive) {
        truePositives++;
      } else if (!actualPositive && predictedPositive) {
        falsePositives++;
        falsePositiveDetails.push(
          `  FP: agent=${agentId} category=${result.evaluatedCategory ?? "?"}  type=${tx.anomalyType ?? "normal"} zScore=${result.zScoreMax.toFixed(1)} ifScore=${result.isolationForestScore.toFixed(2)} feature=${result.zScoreFeature}`
        );
      } else if (actualPositive && !predictedPositive) {
        falseNegatives++;
        falseNegativeDetails.push(
          `  FN: agent=${agentId} category=${result.evaluatedCategory ?? "?"}  type=${tx.anomalyType} zScore=${result.zScoreMax.toFixed(1)} ifScore=${result.isolationForestScore.toFixed(2)}`
        );
      } else {
        trueNegatives++;
      }
    }
  }

  const totalPositive = truePositives + falseNegatives;
  const totalPredictedPositive = truePositives + falsePositives;
  const precision = totalPredictedPositive > 0 ? truePositives / totalPredictedPositive : 0;
  const recall = totalPositive > 0 ? truePositives / totalPositive : 0;
  const f1 = (precision + recall > 0) ? 2 * (precision * recall) / (precision + recall) : 0;

  console.log("\n======== DETECTOR EVALUATION RESULTS ========");
  console.log(`True Positives  (correct flags):   ${truePositives}`);
  console.log(`False Positives (wrong flags):      ${falsePositives}`);
  console.log(`True Negatives  (correctly clean):  ${trueNegatives}`);
  console.log(`False Negatives (missed anomalies): ${falseNegatives}`);
  console.log(`---------------------------------------------`);
  console.log(`Precision: ${(precision * 100).toFixed(1)}%`);
  console.log(`Recall:    ${(recall * 100).toFixed(1)}%`);
  console.log(`F1 Score:  ${(f1 * 100).toFixed(1)}%`);

  if (falsePositiveDetails.length > 0) {
    console.log("\n--- False Positives (Legitimate Transactions Wrongly Flagged) ---");
    for (const fp of falsePositiveDetails) console.log(fp);
  }

  if (falseNegativeDetails.length > 0) {
    console.log("\n--- False Negatives (Anomalies We Missed) ---");
    for (const fn of falseNegativeDetails) console.log(fn);
  }

  console.log("\n=============================================");
}

main();

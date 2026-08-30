/**
 * Full Evaluation Harness (Step 7)
 * 
 * Runs the combined detection system (AgentDetector + Drift Monitor) over
 * the 30% test split of the dataset.
 * 
 * Outputs a detailed Markdown table broken down by anomaly type, calculating:
 * - True Positives, False Positives, False Negatives, True Negatives
 * - Precision, Recall, F1 Score
 */

import { readFileSync } from "node:fs";
import { AgentDetector } from "../detector/index.js";
import { checkDrift } from "../monitor/driftMonitor.js";
import type { GeneratedDataset, Transaction, AnomalyType } from "../types/index.js";

function main() {
  const data: GeneratedDataset = JSON.parse(readFileSync("data/dataset.json", "utf-8"));

  const byAgent = new Map<string, Transaction[]>();
  for (const tx of data.transactions) {
    const list = byAgent.get(tx.agentId) ?? [];
    list.push(tx);
    byAgent.set(tx.agentId, list);
  }

  // We want to track metrics per anomaly type, plus the overall normal transactions.
  const metrics: Record<string, { tp: number; fp: number; fn: number; tn: number; count: number }> = {};
  
  const initMetrics = (type: string) => {
    if (!metrics[type]) {
      metrics[type] = { tp: 0, fp: 0, fn: 0, tn: 0, count: 0 };
    }
  };

  initMetrics("normal"); // For false positives on normal transactions

  for (const [agentId, history] of byAgent) {
    const splitAt = Math.floor(history.length * 0.7);
    const trainingData = history.slice(0, splitAt);
    const testData = history.slice(splitAt);

    if (trainingData.length < 5) continue;

    const detector = new AgentDetector(agentId, trainingData);

    for (let i = 0; i < testData.length; i++) {
      const tx = testData[i];
      const historyUntilNow = [...trainingData, ...testData.slice(0, i)];
      const historyWithCurrent = [...historyUntilNow, tx];

      // 1. Evaluate per-transaction detector
      const detResult = detector.evaluate(tx, historyUntilNow);
      
      // 2. Evaluate drift monitor
      const driftResult = checkDrift(agentId, historyWithCurrent);

      const isBlocked = detResult.isAnomalous || driftResult.isDrifting;
      const isActuallyAnomaly = tx.isAnomaly;
      const label = tx.anomalyType || "normal";
      
      initMetrics(label);
      metrics[label].count++;

      if (isActuallyAnomaly && isBlocked) {
        metrics[label].tp++;
      } else if (!isActuallyAnomaly && isBlocked) {
        metrics[label].fp++;
      } else if (isActuallyAnomaly && !isBlocked) {
        metrics[label].fn++;
      } else if (!isActuallyAnomaly && !isBlocked) {
        metrics[label].tn++;
      }
    }
  }

  console.log("## Full System Evaluation Results\n");
  console.log("| Category | Count | True Positives | False Positives | False Negatives | Precision | Recall | F1 Score |");
  console.log("|---|---|---|---|---|---|---|---|");

  let totalTp = 0, totalFp = 0, totalFn = 0, totalCount = 0;

  for (const [type, m] of Object.entries(metrics)) {
    if (m.count === 0) continue;
    
    // Only anomaly categories can have true positives/false negatives
    // Normal / legitimate_rare_high_spend categories can only have false positives/true negatives
    const isAnomalyCat = type !== "normal" && type !== "legitimate_rare_high_spend";
    
    if (isAnomalyCat) {
      totalTp += m.tp;
      totalFn += m.fn;
    }
    totalFp += m.fp;
    totalCount += m.count;

    const precision = (m.tp + m.fp > 0) ? (m.tp / (m.tp + m.fp)) : 0;
    const recall = (m.tp + m.fn > 0) ? (m.tp / (m.tp + m.fn)) : 0;
    const f1 = (precision + recall > 0) ? (2 * precision * recall) / (precision + recall) : 0;

    const pStr = isAnomalyCat ? (precision * 100).toFixed(1) + "%" : "N/A";
    const rStr = isAnomalyCat ? (recall * 100).toFixed(1) + "%" : "N/A";
    const f1Str = isAnomalyCat ? (f1 * 100).toFixed(1) + "%" : "N/A";
    
    // For normal/control cases, precision doesn't make sense (TP is always 0), so we just show FP rate or counts
    if (!isAnomalyCat) {
      const fpRate = ((m.fp / m.count) * 100).toFixed(1) + "%";
      console.log(`| \`${type}\` | ${m.count} | - | ${m.fp} (FP Rate: ${fpRate}) | - | - | - | - |`);
    } else {
      console.log(`| \`${type}\` | ${m.count} | ${m.tp} | ${m.fp} | ${m.fn} | ${pStr} | ${rStr} | ${f1Str} |`);
    }
  }

  const overallPrecision = (totalTp + totalFp > 0) ? (totalTp / (totalTp + totalFp)) : 0;
  const overallRecall = (totalTp + totalFn > 0) ? (totalTp / (totalTp + totalFn)) : 0;
  const overallF1 = (overallPrecision + overallRecall > 0) ? (2 * overallPrecision * overallRecall) / (overallPrecision + overallRecall) : 0;

  console.log("|---|---|---|---|---|---|---|---|");
  console.log(`| **TOTAL OVERALL** | **${totalCount}** | **${totalTp}** | **${totalFp}** | **${totalFn}** | **${(overallPrecision * 100).toFixed(1)}%** | **${(overallRecall * 100).toFixed(1)}%** | **${(overallF1 * 100).toFixed(1)}%** |`);

  console.log("\n### Summary");
  console.log(`- **Overall Precision**: ${(overallPrecision * 100).toFixed(1)}%`);
  console.log(`- **Overall Recall**: ${(overallRecall * 100).toFixed(1)}%`);
  console.log(`- **Overall F1 Score**: ${(overallF1 * 100).toFixed(1)}%`);
  
}

main();

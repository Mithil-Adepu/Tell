import { writeFileSync, mkdirSync } from "node:fs";
import { PERSONAS } from "./personas.js";
import { generateNormalHistory } from "./normalHistory.js";
import {
  injectSuddenTakeover,
  injectVelocityBurst,
  injectSlowDrift,
  injectConfusedDeputy,
  injectDormantThenDefect,
  injectStructuring,
  injectLegitimateRareHighSpend,
  injectCrossCategoryAmountConfusion,
} from "./anomalies.js";
import { makeRng } from "../utils/random.js";
import type { AgentPersona, Transaction } from "../types/index.js";

const SEED = 999;  // changed from 42 — fresh independent test dataset

const HISTORY_DAYS = 120; // long enough for dormant-then-defect to have a real dormant stretch
const START_DATE = new Date("2026-01-01T00:00:00Z");

/**
 * One primary attack scenario per agent.
 *
 * Every attack type is covered by at least one agent:
 *   sudden_takeover              → grocery-bot-1
 *   confused_deputy              → subscription-bot-1
 *   velocity_burst               → shopping-bot-1
 *   slow_drift                   → food-delivery-bot-1
 *   dormant_then_defect          → utility-bot-1
 *   structuring                  → travel-booking-bot-1
 *   cross_category_amount_confusion → general-agent-1  ← new: proves per-category baselines
 *   (metered-billing-bot-1 has no attack — it IS the false-positive control case)
 *
 * Every agent (except metered-billing-bot-1) also gets a legitimate_rare_high_spend
 * control injection to measure false-positive rates honestly.
 */
const SCENARIO_BY_AGENT: Record<
  string,
  (h: Transaction[], p: AgentPersona, rng: ReturnType<typeof makeRng>) => Transaction[]
> = {
  "grocery-bot-1":        injectSuddenTakeover,
  "subscription-bot-1":   injectConfusedDeputy,
  "shopping-bot-1":       injectVelocityBurst,
  "food-delivery-bot-1":  injectSlowDrift,
  "utility-bot-1":        injectDormantThenDefect,
  "travel-booking-bot-1": injectStructuring,
  "general-agent-1":      injectCrossCategoryAmountConfusion,
  // metered-billing-bot-1: no attack — it is the per-transaction false-positive control
};

function main() {
  const rng = makeRng(SEED);
  let allTransactions: Transaction[] = [];

  for (const persona of PERSONAS) {
    let history = generateNormalHistory(persona, START_DATE, HISTORY_DAYS, rng);

    // Inject the primary attack scenario for this agent
    const scenarioInjector = SCENARIO_BY_AGENT[persona.agentId];
    if (scenarioInjector) {
      history = scenarioInjector(history, persona, rng);
    }

    // Every agent except metered-billing-bot-1 gets a legitimate rare high-spend
    // control case so we can honestly report false-positive rates in the eval.
    if (persona.agentId !== "metered-billing-bot-1") {
      history = injectLegitimateRareHighSpend(history, persona, rng);
    }

    allTransactions = allTransactions.concat(history);
  }

  allTransactions.sort(
    (a, b) => a.agentId.localeCompare(b.agentId) || a.timestamp.localeCompare(b.timestamp)
  );

  const dataset = {
    generatedAt: new Date().toISOString(),
    seed: SEED,
    historyDays: HISTORY_DAYS,
    personas: PERSONAS,
    transactions: allTransactions,
  };

  mkdirSync("data", { recursive: true });
  writeFileSync("data/dataset.json", JSON.stringify(dataset, null, 2));
  writeCsv("data/dataset.csv", allTransactions);

  printSummary(allTransactions);
  console.log("\nWrote data/dataset.json and data/dataset.csv");
}

function writeCsv(path: string, transactions: Transaction[]) {
  const header =
    "transactionId,agentId,timestamp,amount,merchantCategory,merchantId,isAnomaly,anomalyType,scenarioNote";
  const rows = transactions.map((t) =>
    [
      t.transactionId,
      t.agentId,
      t.timestamp,
      t.amount,
      t.merchantCategory,
      t.merchantId,
      t.isAnomaly,
      t.anomalyType ?? "",
      `"${(t.scenarioNote ?? "").replace(/"/g, "'")}"`,
    ].join(",")
  );
  writeFileSync(path, [header, ...rows].join("\n"));
}

function printSummary(transactions: Transaction[]) {
  console.log(`\nTotal transactions: ${transactions.length}\n`);

  console.log("Per agent:");
  const byAgent = new Map<string, number>();
  for (const t of transactions) byAgent.set(t.agentId, (byAgent.get(t.agentId) ?? 0) + 1);
  for (const [agent, count] of byAgent) console.log(`  ${agent}: ${count}`);

  console.log("\nPer anomaly type (labeled test cases only):");
  const byType = new Map<string, number>();
  for (const t of transactions) {
    if (t.anomalyType) byType.set(t.anomalyType, (byType.get(t.anomalyType) ?? 0) + 1);
  }
  for (const [type, count] of byType) console.log(`  ${type}: ${count}`);

  const anomalyCount  = transactions.filter((t) => t.isAnomaly).length;
  const controlCount  = transactions.filter((t) => t.anomalyType === "legitimate_rare_high_spend").length;
  const normalCount   = transactions.length - anomalyCount - controlCount;
  console.log(`\nTrue anomalies  (isAnomaly=true):  ${anomalyCount}`);
  console.log(`Control cases   (legitimate high-spend, isAnomaly=false): ${controlCount}`);
  console.log(`Normal history  (unlabeled):        ${normalCount}`);

  // Coverage check — warn if any attack type has 0 test cases
  const allAttackTypes = [
    "sudden_takeover", "confused_deputy", "velocity_burst",
    "slow_drift", "dormant_then_defect", "structuring",
    "cross_category_amount_confusion",
  ];
  const missing = allAttackTypes.filter((t) => !byType.has(t));
  if (missing.length > 0) {
    console.warn(`\n⚠ Missing attack types in dataset: ${missing.join(", ")}`);
  } else {
    console.log("\n✅ All 7 attack types present in dataset.");
  }
}

main();

import { writeFileSync, mkdirSync } from "node:fs";
import { PERSONAS } from "./personas.js";
import { generateNormalHistory } from "./normalHistory.js";
import {
  injectSuddenTakeover,
  injectVelocityBurst,
  injectSlowDrift,
  injectConfusedDeputy,
  injectDormantThenDefect,
  injectLegitimateRareHighSpend,
  injectStructuring,
} from "./anomalies.js";
import { makeRng } from "../utils/random.js";
import type { AgentPersona, AnomalyType, Transaction } from "../types/index.js";

const SEED = 42;
const HISTORY_DAYS = 120; // long enough for dormant-then-defect to have a real dormant stretch
const START_DATE = new Date("2026-01-01T00:00:00Z");

// One primary scenario per persona, so the demo maps cleanly:
// "watch grocery-bot get hijacked via sudden takeover," etc.
const SCENARIO_BY_AGENT: Record<string, (h: Transaction[], p: AgentPersona, rng: ReturnType<typeof makeRng>) => Transaction[]> = {
  "grocery-bot-1": injectSuddenTakeover,
  "subscription-bot-1": injectConfusedDeputy,
  "shopping-bot-1": injectVelocityBurst,
  "food-delivery-bot-1": injectSlowDrift,
  "utility-bot-1": injectDormantThenDefect,
  "travel-booking-bot-1": injectStructuring,
};

function main() {
  const rng = makeRng(SEED);
  let allTransactions: Transaction[] = [];

  for (const persona of PERSONAS) {
    let history = generateNormalHistory(persona, START_DATE, HISTORY_DAYS, rng);

    const scenarioInjector = SCENARIO_BY_AGENT[persona.agentId];
    if (scenarioInjector) {
      history = scenarioInjector(history, persona, rng);
    }

    // Every persona (except metered-billing-bot) gets the rare high-spend control case.
    if (persona.agentId !== "metered-billing-bot-1") {
      history = injectLegitimateRareHighSpend(history, persona, rng);
    }

    allTransactions = allTransactions.concat(history);
  }

  allTransactions.sort((a, b) => a.agentId.localeCompare(b.agentId) || a.timestamp.localeCompare(b.timestamp));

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
  const header = "transactionId,agentId,timestamp,amount,merchantCategory,merchantId,isAnomaly,anomalyType,scenarioNote";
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

  const anomalyCount = transactions.filter((t) => t.isAnomaly).length;
  const controlCount = transactions.filter((t) => t.anomalyType === "legitimate_rare_high_spend").length;
  console.log(`\nTrue anomalies (isAnomaly=true): ${anomalyCount}`);
  console.log(`Control cases (legitimate high-spend, isAnomaly=false): ${controlCount}`);
  console.log(`Normal (unlabeled) history: ${transactions.length - anomalyCount - controlCount}`);
}

main();

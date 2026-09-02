import { readFileSync } from "node:fs";
import { checkDrift } from "./driftMonitor.js";
import type { GeneratedDataset, Transaction } from "../types/index.js";

function main() {
  const data: GeneratedDataset = JSON.parse(readFileSync("data/dataset.json", "utf-8"));

  const byAgent = new Map<string, Transaction[]>();
  for (const tx of data.transactions) {
    const list = byAgent.get(tx.agentId) ?? [];
    list.push(tx);
    byAgent.set(tx.agentId, list);
  }

  console.log("\n======== DRIFT MONITOR RESULTS ========");
  console.log("(Reference=first 50%, gap 20-70%, Recent=last 30%)\n");

  const driftingAgents: string[] = [];
  const cleanAgents: string[] = [];

  for (const [agentId, history] of byAgent) {
    const result = checkDrift(agentId, history);

    const driftStr = result.isDrifting ? "⚠  DRIFTING" : "✅ Clean";
    const featStr = result.maxDriftFeature ?? "n/a";
    const catStr = result.driftingCategory ? ` [category: ${result.driftingCategory}]` : "";
    console.log(
      `${driftStr}  ${agentId.padEnd(28)} maxDrift=${result.maxDriftScore.toFixed(2)} feature=${featStr}${catStr}`
    );

    if (result.isDrifting) {
      driftingAgents.push(agentId);
    } else {
      cleanAgents.push(agentId);
    }
  }

  console.log("\n--- Summary ---");
  console.log(`Drifting agents: ${driftingAgents.join(", ") || "none"}`);
  console.log(`Clean agents:    ${cleanAgents.join(", ")}`);
  console.log("\nExpected drifting: food-delivery-bot-1 (has slow_drift injected)");
  console.log("Expected clean:    metered-billing-bot-1, grocery-bot-1, etc.");
  console.log("=======================================\n");
}

main();

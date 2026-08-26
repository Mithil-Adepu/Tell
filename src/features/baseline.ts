import type { Transaction, AgentBaseline } from "../types/index.js";

/**
 * Builds a behavioral baseline from an agent's historical transactions.
 * If the agent has fewer than 5 transactions, returns null (Cold-Start Guard).
 */
export function buildBaseline(agentId: string, history: Transaction[]): AgentBaseline | null {
  if (history.length < 5) {
    return null;
  }

  let totalAmount = 0;
  const seenCategories = new Set<Transaction["merchantCategory"]>();
  const merchantAmountHistory = new Map<string, number[]>();

  for (const tx of history) {
    totalAmount += tx.amount;
    seenCategories.add(tx.merchantCategory);

    const amounts = merchantAmountHistory.get(tx.merchantId) ?? [];
    amounts.push(tx.amount);
    merchantAmountHistory.set(tx.merchantId, amounts);
  }

  const amountMean = totalAmount / history.length;

  let varianceSum = 0;
  for (const tx of history) {
    varianceSum += Math.pow(tx.amount - amountMean, 2);
  }
  // Add a tiny epsilon (0.0001) to prevent a standard deviation of EXACTLY 0.
  // E.g. for metered-billing-bot-1 which always pays exactly 500.
  const amountStd = Math.sqrt(varianceSum / history.length) + 0.0001;

  return {
    agentId,
    transactionCount: history.length,
    amountMean,
    amountStd,
    seenCategories,
    merchantAmountHistory,
  };
}

import type { AgentPersona } from "../types/index.js";

/**
 * Seven specialized personas PLUS one general-purpose agent that imports all
 * seven roles into a single agent.
 *
 * The specialized agents (grocery-bot-1 … metered-billing-bot-1) each have
 * a narrow, unimodal behavioral pattern — ideal for demonstrating the detector
 * under clean conditions.
 *
 * general-agent-1 is the real-world stress test: one agent that does everything.
 * Its global amountMean would be ~₹2,400 with std ~₹4,200 if we used a single
 * baseline — wide enough to make a ₹12,000 grocery attack invisible (0.9σ).
 * With per-category baselines (the architectural fix in this project), each
 * category keeps its own tight distribution and the attack is caught at ~64σ.
 */
export const PERSONAS: AgentPersona[] = [
  {
    agentId: "grocery-bot-1",
    description: "Reorders household groceries when stock runs low",
    amountMean: 550,
    amountStd: 180,
    categories: ["groceries"],
    categoryWeights: [1.0],
    transactionsPerDay: 0.6,
    activeHourStart: 9,
    activeHourEnd: 20,
    spendCap: 2000,
  },
  {
    agentId: "subscription-bot-1",
    description: "Pays recurring subscriptions on their renewal dates",
    amountMean: 450,
    amountStd: 60,
    categories: ["subscription"],
    categoryWeights: [1.0],
    transactionsPerDay: 0.13,
    activeHourStart: 0,
    activeHourEnd: 23,
    spendCap: 1500,
  },
  {
    agentId: "shopping-bot-1",
    description: "General shopping assistant — clothing and electronics",
    amountMean: 1200,
    amountStd: 700,
    categories: ["clothing", "electronics"],
    categoryWeights: [0.65, 0.35],
    transactionsPerDay: 0.4,
    activeHourStart: 10,
    activeHourEnd: 22,
    spendCap: 5000,
  },
  {
    agentId: "food-delivery-bot-1",
    description: "Orders lunch and dinner on a near-daily basis",
    amountMean: 280,
    amountStd: 90,
    categories: ["food_delivery"],
    categoryWeights: [1.0],
    transactionsPerDay: 1.4,
    activeHourStart: 11,
    activeHourEnd: 22,
    spendCap: 1000,
  },
  {
    agentId: "utility-bot-1",
    description: "Pays electricity/water/internet bills on fixed dates",
    amountMean: 1800,
    amountStd: 250,
    categories: ["utilities"],
    categoryWeights: [1.0],
    transactionsPerDay: 0.1,
    activeHourStart: 0,
    activeHourEnd: 23,
    spendCap: 4000,
  },
  {
    agentId: "travel-booking-bot-1",
    description: "Occasional varied travel bookings",
    amountMean: 12000,
    amountStd: 4000,
    categories: ["travel"],
    categoryWeights: [1.0],
    transactionsPerDay: 0.05,
    activeHourStart: 8,
    activeHourEnd: 22,
    spendCap: 20000,
  },
  {
    agentId: "metered-billing-bot-1",
    description: "Frequent identical hourly/daily payments (e.g., cloud compute)",
    amountMean: 500,
    amountStd: 0, // variance is exactly 0 — the control case for false positives
    categories: ["cloud_compute"],
    categoryWeights: [1.0],
    transactionsPerDay: 12,
    activeHourStart: 0,
    activeHourEnd: 23,
    spendCap: 10000,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // general-agent-1: one agent that handles ALL the tasks the 7 specialized
  // bots handle. This is the real-world scenario — one personal AI assistant
  // rather than seven separate domain bots.
  //
  // KEY: categoryAmounts gives each category its own tight distribution.
  // Without it, the global amountMean would be ~₹2,400, std ~₹4,200,
  // making the detector nearly blind to category-specific amount anomalies.
  // With per-category baselines (the architectural fix in this project), a
  // ₹12,000 grocery purchase is caught at ~64σ even for this multi-purpose agent.
  // ─────────────────────────────────────────────────────────────────────────
  {
    agentId: "general-agent-1",
    description:
      "A single general-purpose assistant handling groceries, food, subscriptions, " +
      "shopping, utilities, and occasional travel — all the tasks the 7 specialized " +
      "bots handle, but in one agent. Demonstrates why per-category baselines are " +
      "necessary for realistic multi-purpose agents.",
    // Global fallback values (unused — all categories define explicit overrides)
    amountMean: 2400,
    amountStd: 4200,
    categories: [
      "groceries",
      "food_delivery",
      "subscription",
      "clothing",
      "electronics",
      "utilities",
      "travel",
      "cloud_compute",
    ],
    // Weights reflect realistic daily frequency: groceries/food most common,
    // travel/cloud least common.
    categoryWeights: [0.25, 0.22, 0.10, 0.10, 0.08, 0.10, 0.05, 0.10],
    // Per-category amount distributions — mirroring the specialized agents,
    // so the general agent's per-category behavior is directly comparable.
    categoryAmounts: {
      groceries:     { mean: 550,   std: 180  },
      food_delivery: { mean: 280,   std: 90   },
      subscription:  { mean: 450,   std: 60   },
      clothing:      { mean: 900,   std: 400  },
      electronics:   { mean: 1500,  std: 700  },
      utilities:     { mean: 1800,  std: 250  },
      travel:        { mean: 12000, std: 4000 },
      cloud_compute: { mean: 500,   std: 0    },
    },
    transactionsPerDay: 3.5, // active across many categories every day
    activeHourStart: 0,
    activeHourEnd: 23,       // no single domain's schedule — active all hours
    spendCap: 20000,         // covers the highest category (travel)
  },
];

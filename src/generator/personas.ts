import type { AgentPersona } from "../types/index.js";

/**
 * Seven personas with deliberately different shapes of "normal," so the
 * dataset (and the demo) shows the detector working across different
 * behavior patterns, not just one.
 */
export const PERSONAS: AgentPersona[] = [
  {
    agentId: "grocery-bot-1",
    description: "Reorders household groceries when stock runs low",
    amountMean: 550,
    amountStd: 180,
    categories: ["groceries"],
    categoryWeights: [1.0],
    transactionsPerDay: 0.6, // roughly every other day
    activeHourStart: 9,
    activeHourEnd: 20,
    spendCap: 2000,
  },
  {
    agentId: "subscription-bot-1",
    description: "Pays recurring subscriptions on their renewal dates",
    amountMean: 450,
    amountStd: 60, // subscriptions are much more fixed than groceries
    categories: ["subscription"],
    categoryWeights: [1.0],
    transactionsPerDay: 0.13, // roughly once a week across a few services
    activeHourStart: 0,
    activeHourEnd: 23, // renewals fire at any hour, not human-driven
    spendCap: 1500,
  },
  {
    agentId: "shopping-bot-1",
    description: "General shopping assistant — clothing and electronics",
    amountMean: 1200,
    amountStd: 700, // wide spread: a t-shirt and a gadget look very different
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
    transactionsPerDay: 1.4, // most days, sometimes twice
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
    transactionsPerDay: 0.1, // a handful of bills a month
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
    transactionsPerDay: 0.05, // very infrequent
    activeHourStart: 8,
    activeHourEnd: 22,
    spendCap: 20000,
  },
  {
    agentId: "metered-billing-bot-1",
    description: "Frequent identical hourly/daily payments (e.g., cloud compute)",
    amountMean: 500,
    amountStd: 0, // variance is exactly 0 for this control case
    categories: ["cloud_compute"],
    categoryWeights: [1.0],
    transactionsPerDay: 12, // extremely frequent (e.g., twice an hour or every few hours)
    activeHourStart: 0,
    activeHourEnd: 23,
    spendCap: 10000,
  },
];

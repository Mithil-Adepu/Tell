// Core types shared across the generator, detector, and interception layer.

export type MerchantCategory =
  | "groceries"
  | "food_delivery"
  | "subscription"
  | "electronics"
  | "clothing"
  | "utilities"
  | "entertainment"
  | "travel"
  | "cloud_compute";

/**
 * The six labeled scenarios from the blueprint's anomaly taxonomy.
 * `null` on a Transaction means "this is normal history, not a test case at all."
 * `legitimate_rare_high_spend` is the control case: isAnomaly is FALSE even though
 * it's labeled, because it exists specifically to test false positives.
 */
export type AnomalyType =
  | "sudden_takeover"
  | "velocity_burst"
  | "slow_drift"
  | "confused_deputy"
  | "dormant_then_defect"
  | "structuring"
  | "legitimate_rare_high_spend"
  /**
   * The general-agent-specific attack: an amount that is perfectly normal for
   * one of the agent's categories (e.g. ₹12,000 travel) but injected into
   * a different, cheaper category (e.g. groceries). A single-baseline detector
   * would miss it (₹12k is within the combined std). A per-category baseline
   * catches it immediately (₹12k is 64 sigma above grocery mean).
   */
  | "cross_category_amount_confusion";

/**
 * A persona defines what "normal" looks like for one synthetic agent.
 * These parameters are what the generator samples from — they are NOT
 * visible to the detector at runtime, only used to produce realistic data.
 */
export interface AgentPersona {
  agentId: string;
  description: string;
  /** INR. Mean and std of a typical transaction amount for this agent. */
  amountMean: number;
  amountStd: number;
  /**
   * Optional per-category amount overrides. If a category is listed here, its
   * mean/std are used for transaction generation instead of the global
   * amountMean/amountStd. This is what makes a multi-purpose general agent
   * realistic: groceries cluster at ₹550 while travel clusters at ₹12,000.
   */
  categoryAmounts?: Partial<Record<MerchantCategory, { mean: number; std: number }>>;
  /** Categories this agent normally uses, with matching probabilities (must sum to 1). */
  categories: MerchantCategory[];
  categoryWeights: number[];
  /** Roughly how many transactions this agent makes per day, on average. */
  transactionsPerDay: number;
  /** The agent is only "normally" active within this hour range (24h clock). */
  activeHourStart: number;
  activeHourEnd: number;
  /** Deterministic hard cap — the rule-engine check, independent of behavioral scoring. */
  spendCap: number;
}

export interface Transaction {
  transactionId: string;
  agentId: string;
  /** ISO timestamp */
  timestamp: string;
  amount: number;
  merchantCategory: MerchantCategory;
  merchantId: string;

  // --- Ground-truth labels, used ONLY by the evaluation harness, never by the detector ---
  isAnomaly: boolean;
  anomalyType: AnomalyType | null;
  /** Free-text note on why this row was constructed this way — useful for debugging + the pitch. */
  scenarioNote: string | null;
}

export interface GeneratedDataset {
  generatedAt: string;
  seed: number;
  personas: AgentPersona[];
  transactions: Transaction[];
}

export interface FeatureVector {
  amount: number;
  isNewCategory: number; // 0 or 1
  hourSin: number;
  hourCos: number;
  rollingFrequency24h: number;
  sameMerchantAmountCount24h: number;
}

export interface AgentBaseline {
  agentId: string;
  /** The merchant category this baseline covers. Each (agent, category) pair gets its own baseline. */
  category: MerchantCategory;
  transactionCount: number;
  featureMeans: FeatureVector;
  featureStds: FeatureVector;
}

export interface DriftResult {
  agentId: string;
  isDrifting: boolean;
  /** The feature with the largest shift between reference and recent windows */
  maxDriftFeature: keyof FeatureVector | null;
  /** How many reference-window standard deviations the recent mean has moved */
  maxDriftScore: number;
  /** Per-feature drift scores */
  featureDriftScores: Partial<Record<keyof FeatureVector, number>>;
  /** Which merchant category triggered the drift flag (null if no drift detected) */
  driftingCategory: MerchantCategory | null;
}

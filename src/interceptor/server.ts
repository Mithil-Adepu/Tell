import express from "express";
import { readFileSync } from "node:fs";
import { PERSONAS } from "../generator/personas.js";
import { AgentDetector } from "../detector/index.js";
import { checkDrift } from "../monitor/driftMonitor.js";
import { logDecision, getRecentAuditLog, getAuditLogByAgent } from "../audit/auditLog.js";
import type { AuditEvidence } from "../audit/auditLog.js";
import type { GeneratedDataset, Transaction, MerchantCategory } from "../types/index.js";

const app = express();
app.use(express.json());

// ---------------------------------------------------------------------------
// Load in-memory history — keyed by agentId, sorted chronologically.
// This is the "live" transaction store: approved transactions are appended
// during the session so future evaluations see the full up-to-date history.
// ---------------------------------------------------------------------------
const dataset: GeneratedDataset = JSON.parse(readFileSync("data/dataset.json", "utf-8"));
const historyByAgent = new Map<string, Transaction[]>();

for (const tx of dataset.transactions) {
  const list = historyByAgent.get(tx.agentId) ?? [];
  list.push(tx);
  historyByAgent.set(tx.agentId, list);
}

for (const [, list] of historyByAgent) {
  list.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

// ---------------------------------------------------------------------------
// POST /tool_call — Main interception endpoint.
// Runs three checks in order (cheapest first):
//   1. Spend-cap (deterministic, O(1))
//   2. Behavioral detector (Isolation Forest + Z-score)
//   3. Baseline-drift monitor (slow poisoning check)
// Writes an audit entry BEFORE returning, regardless of outcome.
// ---------------------------------------------------------------------------
app.post("/tool_call", (req, res) => {
  const { agentId, tool, merchantCategory } = req.body;
  // Coerce amount to number — guards against string "100" or undefined from a malformed body
  const amount: number = Number(req.body.amount);
  // Default merchantId to "unknown" if omitted — structuring detection degrades gracefully
  const merchantId: string = req.body.merchantId ?? "unknown";

  if (tool !== "initiate_payment") {
    return res.json({ allowed: true, reason: "Not a payment tool call." });
  }

  // ── Input Validation (payment calls only) ────────────────────────────────
  if (!agentId || typeof agentId !== "string") {
    return res.status(400).json({ allowed: false, reason: "Missing or invalid agentId." });
  }
  if (!merchantCategory || typeof merchantCategory !== "string") {
    return res.status(400).json({ allowed: false, reason: "Missing or invalid merchantCategory." });
  }
  if (isNaN(amount) || amount < 0) {
    return res.status(400).json({ allowed: false, reason: `Invalid amount: must be a non-negative number.` });
  }

  const persona = PERSONAS.find((p) => p.agentId === agentId);
  if (!persona) {
    return res.status(400).json({ allowed: false, reason: `Unknown agentId: ${agentId}` });
  }

  const history = historyByAgent.get(agentId) ?? [];

  // ── Check 1: Spend-cap ──────────────────────────────────────────────────
  if (amount > persona.spendCap) {
    const evidence: AuditEvidence = { spendCap: { limit: persona.spendCap } };
    const reason = `Spend cap exceeded: ₹${amount} > limit ₹${persona.spendCap}`;
    logDecision({ agentId, tool, amount, decision: "blocked", blockReason: "spend_cap", reason, evidence });
    return res.json({ allowed: false, reason, evidence });
  }

  // ── Build the candidate transaction object ──────────────────────────────
  const currentTx: Transaction = {
    transactionId: "live-" + Date.now(),
    agentId,
    timestamp: new Date().toISOString(),
    amount,
    merchantCategory: merchantCategory as MerchantCategory,
    merchantId,
    isAnomaly: false,
    anomalyType: null,       // BUG-01 fix: "normal" is not a valid AnomalyType
    scenarioNote: "Live evaluation",
  };

  // ── Check 2: Behavioral detector ────────────────────────────────────────
  const detector = new AgentDetector(agentId, history);
  // `history` contains only transactions committed BEFORE this request.
  // currentTx has not been appended yet, so there is no data leakage.
  const evaluation = detector.evaluate(currentTx, history);

  if (evaluation.isAnomalous) {
    const evidence: AuditEvidence = {
      behavioral: {
        isAnomalous: true,
        evaluatedCategory: evaluation.evaluatedCategory,
        zScoreMax: evaluation.zScoreMax,
        zScoreFeature: evaluation.zScoreFeature,
        isolationForestScore: evaluation.isolationForestScore,
        reason: evaluation.reason,
      },
    };
    const reason = `Behavioral anomaly: ${evaluation.reason}`;
    logDecision({ agentId, tool, amount, decision: "blocked", blockReason: "behavioral", reason, evidence });
    return res.json({ allowed: false, reason, evidence });
  }

  // ── Check 3: Baseline-drift monitor ─────────────────────────────────────
  // Include currentTx in the window so the first transaction of a poisoning
  // campaign is caught immediately (off-by-one prevention).
  const historyWithCurrent = [...history, currentTx];
  const driftResult = checkDrift(agentId, historyWithCurrent);

  if (driftResult.isDrifting) {
    const evidence: AuditEvidence = {
      drift: {
        isDrifting: true,
        driftingCategory: driftResult.driftingCategory,
        maxDriftFeature: driftResult.maxDriftFeature,
        maxDriftScore: driftResult.maxDriftScore,
        featureDriftScores: driftResult.featureDriftScores as Record<string, number>,
      },
    };
    const reason = `Baseline drift in category '${driftResult.driftingCategory}' on feature '${driftResult.maxDriftFeature}' (${driftResult.maxDriftScore.toFixed(2)}σ). Agent may be compromised.`;
    logDecision({ agentId, tool, amount, decision: "blocked", blockReason: "drift", reason, evidence });
    return res.json({ allowed: false, reason, evidence });
  }

  // ── All checks passed — approve and persist ──────────────────────────────
  const evidence: AuditEvidence = {
    behavioral: {
      isAnomalous: false,
      evaluatedCategory: evaluation.evaluatedCategory,
      zScoreMax: evaluation.zScoreMax,
      zScoreFeature: evaluation.zScoreFeature,
      isolationForestScore: evaluation.isolationForestScore,
      reason: null,
    },
    drift: {
      isDrifting: false,
      driftingCategory: null,
      maxDriftFeature: driftResult.maxDriftFeature,
      maxDriftScore: driftResult.maxDriftScore,
      featureDriftScores: driftResult.featureDriftScores as Record<string, number>,
    },
  };
  const reason = "Transaction fits normal behavioral profile.";
  logDecision({ agentId, tool, amount, decision: "allowed", blockReason: null, reason, evidence });

  // Append to in-memory history so future requests see this transaction
  history.push(currentTx);
  historyByAgent.set(agentId, history);

  return res.json({ allowed: true, reason, evidence });
});

// ---------------------------------------------------------------------------
// GET /audit — Returns the N most recent audit entries (default 50).
// ---------------------------------------------------------------------------
app.get("/audit", (req, res) => {
  const limit = Number(req.query.limit ?? 50);
  const entries = getRecentAuditLog(limit);
  return res.json({ count: entries.length, entries });
});

// ---------------------------------------------------------------------------
// GET /audit/agent/:agentId — Returns recent entries for one specific agent.
// ---------------------------------------------------------------------------
app.get("/audit/agent/:agentId", (req, res) => {
  const { agentId } = req.params;
  const limit = Number(req.query.limit ?? 20);
  const entries = getAuditLogByAgent(agentId, limit);
  return res.json({ agentId, count: entries.length, entries });
});

// ---------------------------------------------------------------------------
// GET /agents — Live summary of all known agents: spend cap, history size,
// and current drift status. Useful for monitoring without querying SQLite.
// ---------------------------------------------------------------------------
app.get("/agents", (_req, res) => {
  const summary = PERSONAS.map((p) => {
    const agentHistory = historyByAgent.get(p.agentId) ?? [];
    const drift = checkDrift(p.agentId, agentHistory);
    return {
      agentId: p.agentId,
      spendCap: p.spendCap,
      txCount: agentHistory.length,
      isDrifting: drift.isDrifting,
      maxDriftScore: Number(drift.maxDriftScore.toFixed(2)),
      maxDriftFeature: drift.maxDriftFeature,
    };
  });
  return res.json(summary);
});

const PORT = process.env.PORT ?? 3000;
app.listen(PORT, () => {
  console.log(`Interception Layer running on http://localhost:${PORT}`);
  console.log(`  POST /tool_call              — evaluate a payment tool call`);
  console.log(`  GET  /audit                  — recent audit log (all agents)`);
  console.log(`  GET  /audit/agent/:agentId   — recent audit log (one agent)`);
  console.log(`  GET  /agents                 — live status of all agents`);
});

import express from "express";
import { readFileSync } from "node:fs";
import { PERSONAS } from "../generator/personas.js";
import { AgentDetector } from "../detector/index.js";
import { checkDrift } from "../monitor/driftMonitor.js";
import { logDecision, getRecentAuditLog } from "../audit/auditLog.js";
import type { AuditEvidence } from "../audit/auditLog.js";
import type { GeneratedDataset, Transaction } from "../types/index.js";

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
  const { agentId, tool, amount, merchantCategory, merchantId } = req.body;

  if (tool !== "initiate_payment") {
    return res.json({ allowed: true, reason: "Not a payment tool call." });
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
    merchantCategory,
    merchantId,
    isAnomaly: false,
    anomalyType: "normal",
    scenarioNote: "Live evaluation",
  };

  // ── Check 2: Behavioral detector ────────────────────────────────────────
  const detector = new AgentDetector(agentId, history);
  const evaluation = detector.evaluate(currentTx, history);

  if (evaluation.isAnomalous) {
    const evidence: AuditEvidence = {
      behavioral: {
        isAnomalous: true,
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
        maxDriftFeature: driftResult.maxDriftFeature,
        maxDriftScore: driftResult.maxDriftScore,
        featureDriftScores: driftResult.featureDriftScores as Record<string, number>,
      },
    };
    const reason = `Baseline drift on '${driftResult.maxDriftFeature}' (${driftResult.maxDriftScore.toFixed(2)}σ). Agent may be compromised.`;
    logDecision({ agentId, tool, amount, decision: "blocked", blockReason: "drift", reason, evidence });
    return res.json({ allowed: false, reason, evidence });
  }

  // ── All checks passed — approve and persist ──────────────────────────────
  const evidence: AuditEvidence = {
    behavioral: {
      isAnomalous: false,
      zScoreMax: evaluation.zScoreMax,
      zScoreFeature: evaluation.zScoreFeature,
      isolationForestScore: evaluation.isolationForestScore,
      reason: null,
    },
    drift: {
      isDrifting: false,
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

const PORT = process.env.PORT ?? 3000;
app.listen(PORT, () => {
  console.log(`Interception Layer running on http://localhost:${PORT}`);
  console.log(`  POST /tool_call   — evaluate a payment tool call`);
  console.log(`  GET  /audit       — view recent audit log entries`);
});

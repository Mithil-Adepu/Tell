/**
 * Audit Trail — persistent log of every interception decision.
 *
 * Uses better-sqlite3 (synchronous SQLite) so writes are:
 * - Durable: committed to disk before the HTTP response is sent
 * - Atomic: SQLite transactions prevent half-written rows
 * - Zero-setup: no separate DB process needed
 *
 * Schema:
 *   id           — auto-increment primary key
 *   timestamp    — ISO 8601 string of when the request was received
 *   agentId      — which agent made the request
 *   tool         — which tool call was attempted (e.g. "initiate_payment")
 *   amount       — transaction amount (INR)
 *   decision     — "allowed" or "blocked"
 *   block_reason — which check fired: "spend_cap" | "behavioral" | "drift" | null
 *   reason       — human-readable explanation string
 *   evidence     — JSON blob of the full detector/drift output for forensics
 */

import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";

// Ensure the data directory exists
mkdirSync("data", { recursive: true });

const db = new Database("data/audit.db");

// Enable WAL mode: much faster for write-heavy workloads, reads never block writes
db.pragma("journal_mode = WAL");

// Create the table once on startup — idempotent
db.exec(`
  CREATE TABLE IF NOT EXISTS audit_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp   TEXT    NOT NULL,
    agentId     TEXT    NOT NULL,
    tool        TEXT    NOT NULL,
    amount      REAL    NOT NULL,
    decision    TEXT    NOT NULL CHECK(decision IN ('allowed', 'blocked')),
    block_reason TEXT,
    reason      TEXT    NOT NULL,
    evidence    TEXT    NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_audit_agentId ON audit_log(agentId);
  CREATE INDEX IF NOT EXISTS idx_audit_decision ON audit_log(decision);
`);

/**
 * The structured evidence object stored per entry.
 * Keeps everything needed to reconstruct the full decision later.
 */
export interface AuditEvidence {
  spendCap?: { limit: number };
  behavioral?: {
    isAnomalous: boolean;
    evaluatedCategory: string | null;
    zScoreMax: number;
    zScoreFeature: string | null;
    isolationForestScore: number;
    reason: string | null;
  };
  drift?: {
    isDrifting: boolean;
    driftingCategory: string | null;
    maxDriftFeature: string | null;
    maxDriftScore: number;
    featureDriftScores: Record<string, number>;
  };
}

export type BlockReason = "spend_cap" | "behavioral" | "drift" | null;

const insertStmt = db.prepare(`
  INSERT INTO audit_log
    (timestamp, agentId, tool, amount, decision, block_reason, reason, evidence)
  VALUES
    (@timestamp, @agentId, @tool, @amount, @decision, @block_reason, @reason, @evidence)
`);

/**
 * Writes one audit entry synchronously (SQLite write is committed to disk
 * before this function returns — so the HTTP response is never sent before
 * the log exists).
 */
export function logDecision(params: {
  agentId: string;
  tool: string;
  amount: number;
  decision: "allowed" | "blocked";
  blockReason: BlockReason;
  reason: string;
  evidence: AuditEvidence;
}): void {
  insertStmt.run({
    timestamp: new Date().toISOString(),
    agentId: params.agentId,
    tool: params.tool,
    amount: params.amount,
    decision: params.decision,
    block_reason: params.blockReason ?? null,
    reason: params.reason,
    evidence: JSON.stringify(params.evidence),
  });
}

/**
 * Returns the N most recent audit entries (default 50) for display or export.
 * Used by the /audit endpoint.
 */
export function getRecentAuditLog(limit = 50): object[] {
  const rows = db
    .prepare(
      `SELECT id, timestamp, agentId, tool, amount, decision, block_reason, reason, evidence
       FROM audit_log ORDER BY id DESC LIMIT ?`
    )
    .all(limit) as any[];

  return rows.map((r) => ({
    ...r,
    evidence: JSON.parse(r.evidence),
  }));
}

/**
 * Returns the N most recent audit entries for a specific agent.
 * Used by the GET /audit/agent/:agentId endpoint.
 */
const agentAuditStmt = db.prepare(
  `SELECT id, timestamp, agentId, tool, amount, decision, block_reason, reason, evidence
   FROM audit_log WHERE agentId = ? ORDER BY id DESC LIMIT ?`
);

export function getAuditLogByAgent(agentId: string, limit = 20): object[] {
  const rows = agentAuditStmt.all(agentId, limit) as any[];
  return rows.map((r) => ({
    ...r,
    evidence: JSON.parse(r.evidence),
  }));
}

export { db };

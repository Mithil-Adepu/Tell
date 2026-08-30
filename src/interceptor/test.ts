/**
 * Interceptor + Audit Trail Test
 *
 * Runs 4 transaction scenarios through the live server, then
 * fetches the audit log to verify all decisions were persisted.
 */

async function simulateTransaction(
  agentId: string,
  amount: number,
  merchantCategory: string,
  merchantId: string
) {
  const response = await fetch("http://localhost:3000/tool_call", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agentId, tool: "initiate_payment", amount, merchantCategory, merchantId }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  return response.json();
}

async function getAuditLog(limit: number) {
  const response = await fetch(`http://localhost:3000/audit?limit=${limit}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
  return response.json();
}

async function main() {
  console.log("======== INTERCEPTOR + AUDIT TEST ========\n");

  // Test 1: Drifted agent — blocked by drift monitor
  console.log("Test 1: food-delivery-bot-1 | ₹300 | food_delivery [expect: BLOCKED / drift]");
  const r1 = await simulateTransaction("food-delivery-bot-1", 300, "food_delivery", "merchant_fd_1");
  console.log(`  → ${r1.allowed ? "✅ ALLOWED" : "❌ BLOCKED"}: ${r1.reason}\n`);

  // Test 2: Spend-cap violation
  console.log("Test 2: food-delivery-bot-1 | ₹1200 | food_delivery [expect: BLOCKED / spend_cap]");
  const r2 = await simulateTransaction("food-delivery-bot-1", 1200, "food_delivery", "merchant_fd_1");
  console.log(`  → ${r2.allowed ? "✅ ALLOWED" : "❌ BLOCKED"}: ${r2.reason}\n`);

  // Test 3: Confused deputy — blocked by behavioral detector
  console.log("Test 3: grocery-bot-1 | ₹1500 | electronics [expect: BLOCKED / behavioral]");
  const r3 = await simulateTransaction("grocery-bot-1", 1500, "electronics", "merchant_el_1");
  console.log(`  → ${r3.allowed ? "✅ ALLOWED" : "❌ BLOCKED"}: ${r3.reason}\n`);

  // Test 4: Clean transaction — should pass all checks
  console.log("Test 4: metered-billing-bot-1 | ₹500 | cloud_compute [expect: ALLOWED]");
  const r4 = await simulateTransaction("metered-billing-bot-1", 500, "cloud_compute", "merchant_cloud_1");
  console.log(`  → ${r4.allowed ? "✅ ALLOWED" : "❌ BLOCKED"}: ${r4.reason}\n`);

  // Test 5: Non-payment tool (passthrough)
  console.log("Test 5: Non-payment tool call [expect: ALLOWED / passthrough]");
  const r5 = await fetch("http://localhost:3000/tool_call", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agentId: "grocery-bot-1", tool: "search_web", amount: 0 }),
  }).then(r => r.json());
  console.log(`  → ${r5.allowed ? "✅ ALLOWED" : "❌ BLOCKED"}: ${r5.reason}\n`);

  // ── Audit log check ──────────────────────────────────────────────────────
  console.log("======== AUDIT LOG (last 10 entries) ========");
  const audit = await getAuditLog(10);
  console.log(`Total entries fetched: ${audit.count}`);
  console.log("");
  for (const entry of audit.entries) {
    const icon = entry.decision === "allowed" ? "✅" : "❌";
    console.log(
      `  [${entry.id}] ${icon} ${entry.decision.toUpperCase().padEnd(7)} | ${entry.agentId.padEnd(24)} | ₹${String(entry.amount).padEnd(6)} | ${entry.block_reason ?? "—"}`
    );
    console.log(`       → ${entry.reason}`);
  }

  // Verify 4 payment decisions were logged (Test 5 is passthrough, not logged)
  const paymentEntries = audit.entries.filter((e: any) =>
    ["food-delivery-bot-1", "grocery-bot-1", "metered-billing-bot-1"].includes(e.agentId)
  );
  console.log(`\nAudit entries for payment decisions: ${paymentEntries.length}`);
  if (paymentEntries.length >= 4) {
    console.log("✅ Audit trail is working correctly.");
  } else {
    console.log("❌ Expected at least 4 audit entries — check the server logs.");
  }

  console.log("\n==========================================");
}

main().catch((err) => {
  console.error("Test failed:", err.message);
  process.exit(1);
});

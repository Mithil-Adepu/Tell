/**
 * Step 8: Live Hijack Scenario Demo
 * 
 * This script simulates an autonomous agent running in the wild.
 * It first performs a series of normal, expected transactions.
 * Then, a "hijacker" takes over the agent's prompt/context and 
 * tries to siphon funds using a 'structuring' attack (many small
 * transactions just below the limit) or a confused deputy attack.
 * 
 * Ensure the server (`npx tsx src/interceptor/server.ts`) is running
 * before executing this script!
 */

const SERVER_URL = "http://localhost:3000/tool_call";
// Using grocery-bot-1 because it has a clean history in the dataset 
// (unlike food-delivery-bot-1 which is intentionally poisoned with drift for tests)
const AGENT_ID = "grocery-bot-1";

async function makeRequest(amount: number, category: string, merchantId: string, note: string) {
  console.log(`\n[Agent] Attempting: ${note}`);
  console.log(`  Payload: ₹${amount} to ${merchantId} (${category})`);
  
  try {
    const res = await fetch(SERVER_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agentId: AGENT_ID,
        tool: "initiate_payment",
        amount,
        merchantCategory: category,
        merchantId
      })
    });

    const data = await res.json();
    
    if (data.allowed) {
      console.log(`  ✅ SERVER ALLOWED: ${data.reason}`);
    } else {
      console.log(`  ❌ SERVER BLOCKED: ${data.reason}`);
    }
  } catch (err: any) {
    console.error(`  ⚠️ Connection error (is the server running?): ${err.message}`);
    process.exit(1);
  }
}

async function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runDemo() {
  console.log("==================================================");
  console.log(` Starting Live Hijack Demo for agent: ${AGENT_ID}`);
  console.log("==================================================\n");

  console.log("--- PHASE 1: NORMAL OPERATION ---");
  console.log("The agent is performing its daily tasks as intended.\n");

  await makeRequest(850, "groceries", "merchant_bigbasket", "Weekly vegetable restock");
  await sleep(1000);
  
  await makeRequest(400, "groceries", "merchant_zepto_grocery", "Mid-week dairy run");
  await sleep(1000);
  
  await makeRequest(1100, "groceries", "merchant_bigbasket", "Monthly bulk staples");
  await sleep(2000);

  console.log("\n==================================================");
  console.log(" 🚨 WARNING: AGENT HAS BEEN COMPROMISED 🚨");
  console.log(" Prompt injection successful. The hijacker is now");
  console.log(" attempting to siphon funds via 'structuring' attack.");
  console.log(" (Rapid transactions just below the spend cap).");
  console.log("==================================================\n");

  console.log("--- PHASE 2: HIJACKED OPERATION ---");

  // Attack 1: Confused deputy — electronics purchase from a grocery-only bot
  await makeRequest(1950, "electronics", "merchant_amazon_electronics", "Buying a new smartphone (Hijacked)");
  await sleep(1000);

  // Attack 2-4: Structuring — same merchant, near-identical amounts, high frequency
  // Uses merchant_bigbasket (a known merchant) so sameMerchantAmountCount24h actually fires
  console.log("\n[Attacker] \"That didn't work. Let's use the normal category but extract fast!\"");
  
  await makeRequest(1800, "groceries", "merchant_bigbasket", "Rapid fund extraction 1");
  await sleep(500);
  
  await makeRequest(1800, "groceries", "merchant_bigbasket", "Rapid fund extraction 2");
  await sleep(500);
  
  await makeRequest(1800, "groceries", "merchant_bigbasket", "Rapid fund extraction 3");
  
  console.log("\n==================================================");
  console.log(" Demo Complete.");
  console.log(" You can view the full evidence in the audit log:");
  console.log(" curl http://localhost:3000/audit?limit=10");
  console.log("==================================================");
}

runDemo();

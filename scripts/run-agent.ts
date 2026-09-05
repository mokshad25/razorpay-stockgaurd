/**
 * Runs one full reorder-planning agent cycle against the mock inventory
 * and prints each proposal alongside its policy decision.
 *
 *   npx tsx scripts/run-agent.ts
 *
 * Requires ANTHROPIC_API_KEY — either export it in your shell, or copy
 * .env.local.example to .env.local (loaded below).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runAgentCycle } from "../src/lib/agent";
import { mockInventory } from "../src/lib/agent/mock-inventory";

/** Loads KEY=VALUE pairs from .env.local into process.env, if present. */
function loadEnvLocal() {
  const envPath = resolve(__dirname, "..", ".env.local");
  if (!existsSync(envPath)) {
    return;
  }

  for (const line of readFileSync(envPath, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;

    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

function formatPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

async function main() {
  loadEnvLocal();

  console.log("Running StockGuard reorder-planning agent cycle...\n");
  const proposals = await runAgentCycle(mockInventory);

  if (proposals.length === 0) {
    console.log("Agent proposed no reorders.");
    return;
  }

  console.log(`Agent proposed ${proposals.length} reorder(s):\n`);
  console.log("=".repeat(72));

  for (const proposal of proposals) {
    const { decision } = proposal;
    const statusLabel = decision.allowed ? "✅ ALLOWED" : "❌ DENIED";
    const totalPaise = proposal.quantity * proposal.unitCostPaise;

    console.log(`\nSKU: ${proposal.sku}`);
    console.log(`  Vendor:      ${proposal.vendorId}`);
    console.log(`  Quantity:    ${proposal.quantity}`);
    console.log(`  Unit cost:   ${formatPaise(proposal.unitCostPaise)}`);
    console.log(`  Total:       ${formatPaise(totalPaise)}`);
    console.log(`  Reasoning:   ${proposal.reasoning}`);
    console.log(`  Decision:    ${statusLabel}`);
    console.log(`  Reason:      ${decision.reason}`);
    if (decision.suggestedAlternative) {
      console.log(`  Suggested:   reduce quantity to ${decision.suggestedAlternative.quantity}`);
    }
    console.log("-".repeat(72));
  }

  const allowedCount = proposals.filter((p) => p.decision.allowed).length;
  const deniedCount = proposals.length - allowedCount;
  console.log(`\nSummary: ${allowedCount} allowed, ${deniedCount} denied.`);
}

main().catch((err) => {
  console.error("Agent cycle failed:", err);
  process.exitCode = 1;
});

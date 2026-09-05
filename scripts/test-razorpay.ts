/**
 * Manual end-to-end check for the Razorpay wrapper.
 *
 * Creates one test-mode order for ₹500 and prints the result, so the
 * integration can be verified from the terminal:
 *
 *   npx tsx scripts/test-razorpay.ts
 *
 * Requires RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET to be set — either export
 * them in your shell, or copy .env.local.example to .env.local and run
 * with `node --env-file=.env.local` style loading (tsx also honors a
 * .env file automatically as of Node 20.6+'s --env-file, but load it
 * explicitly here to avoid relying on that).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createOrder, getOrderStatus, RazorpayError } from "../src/lib/razorpay";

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

async function main() {
  loadEnvLocal();

  console.log("Creating a ₹500 test order...");

  const order = await createOrder({
    amount: 500,
    currency: "INR",
    vendorId: "test-vendor",
    receipt: `test-receipt-${Date.now()}`,
  });

  console.log("Order created:");
  console.log(order);

  console.log(`\nFetching status for order ${order.id}...`);
  const status = await getOrderStatus(order.id);
  console.log(`Order status: ${status}`);
}

main().catch((err) => {
  if (err instanceof RazorpayError) {
    console.error("Razorpay integration test failed:");
    console.error(`  ${err.message}`);
    if (err.code) console.error(`  code: ${err.code}`);
    if (err.statusCode) console.error(`  statusCode: ${err.statusCode}`);
  } else {
    console.error("Unexpected error:", err);
  }
  process.exitCode = 1;
});

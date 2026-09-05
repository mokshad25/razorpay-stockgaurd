import Razorpay from "razorpay";
import { RazorpayError } from "./errors";

const TEST_KEY_PREFIX = "rzp_test_";

let client: Razorpay | null = null;

/**
 * Lazily builds (and caches) the Razorpay SDK client from
 * `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`.
 *
 * This wrapper is scoped to test-mode use, so it refuses to initialize
 * with a live key (`rzp_live_...`) — that's a deliberate guardrail against
 * accidentally hitting production while testing.
 */
export function getRazorpayClient(): Razorpay {
  if (client) {
    return client;
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    throw new RazorpayError(
      "Missing Razorpay credentials: set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET " +
        "in your environment (see .env.local.example).",
    );
  }

  if (!keyId.startsWith(TEST_KEY_PREFIX)) {
    throw new RazorpayError(
      `RAZORPAY_KEY_ID does not look like a test-mode key (expected it to start with "${TEST_KEY_PREFIX}"). ` +
        "This wrapper is for test-mode orders only — use your test API keys from the Razorpay dashboard.",
    );
  }

  client = new Razorpay({ key_id: keyId, key_secret: keySecret });
  return client;
}

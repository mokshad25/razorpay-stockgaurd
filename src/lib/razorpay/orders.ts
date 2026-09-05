import type { Orders } from "razorpay/dist/types/orders";
import { getRazorpayClient } from "./client";
import { RazorpayError, toRazorpayError } from "./errors";

/** A Razorpay order, as returned by the Orders API. */
export type RazorpayOrder = Orders.RazorpayOrder;

export interface CreateOrderParams {
  /**
   * Order amount in the currency's major unit (e.g. rupees for INR, not
   * paise). Converted to the smallest currency subunit before being sent
   * to Razorpay, matching how amounts are entered on the Razorpay
   * dashboard and checkout UI.
   */
  amount: number;
  /** ISO currency code, e.g. "INR". */
  currency: string;
  /** Internal vendor identifier, recorded on the order's notes for traceability. */
  vendorId: string;
  /** Your internal receipt/reference number. Must be unique, max 40 characters. */
  receipt: string;
}

/**
 * Creates a Razorpay order in test mode.
 *
 * Requires `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` (a test-mode key pair,
 * i.e. `RAZORPAY_KEY_ID` starting with `rzp_test_`) to be set in the
 * environment.
 *
 * @throws {RazorpayError} if credentials are missing/invalid, or the
 * Razorpay API rejects the request.
 */
export async function createOrder(params: CreateOrderParams): Promise<RazorpayOrder> {
  const { amount, currency, vendorId, receipt } = params;

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new RazorpayError(`Invalid order amount: ${amount}. Amount must be a positive number.`);
  }

  const razorpay = getRazorpayClient();

  try {
    return await razorpay.orders.create({
      // Razorpay expects amounts in the smallest currency subunit (e.g.
      // paise for INR).
      amount: Math.round(amount * 100),
      currency,
      receipt,
      notes: {
        vendor_id: vendorId,
      },
    });
  } catch (err) {
    throw toRazorpayError(err, `Failed to create order for vendor "${vendorId}"`);
  }
}

/**
 * Fetches the current status of a Razorpay order.
 *
 * @param orderId - The Razorpay order ID, e.g. "order_EKwxwAgItmmXdp".
 * @throws {RazorpayError} if the order can't be found or the request fails.
 */
export async function getOrderStatus(orderId: string): Promise<RazorpayOrder["status"]> {
  const razorpay = getRazorpayClient();

  try {
    const order = await razorpay.orders.fetch(orderId);
    return order.status;
  } catch (err) {
    throw toRazorpayError(err, `Failed to fetch status for order "${orderId}"`);
  }
}

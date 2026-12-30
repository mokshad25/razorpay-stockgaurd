import { NextResponse } from "next/server";
import { mockPolicy } from "@/lib/agent/mock-policy";
import { getEntryById, getHistory, updateEntry } from "@/lib/audit";
import { evaluatePurchase } from "@/lib/policy";
import { createOrder, RazorpayError } from "@/lib/razorpay";

interface ResolveEntryBody {
  entryId: number;
  action: "approve" | "reject";
}

function isResolveEntryBody(input: unknown): input is ResolveEntryBody {
  if (typeof input !== "object" || input === null) return false;
  const b = input as Record<string, unknown>;
  return (
    typeof b.entryId === "number" &&
    (b.action === "approve" || b.action === "reject")
  );
}

/**
 * Resolves a `pending_approval` audit entry left by the human-in-the-loop
 * approval tier or the reviewer agent.
 *
 * - "approve": re-checks the purchase against policy as of now, creates the
 *   Razorpay order, then updates the entry to `allowed` with the order id
 *   attached. If the re-check fails, responds 409 and leaves it pending.
 * - "reject": updates the entry to `blocked`, no order is created.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }

  if (!isResolveEntryBody(body)) {
    return NextResponse.json(
      { error: 'Request body must be { entryId: number, action: "approve" | "reject" }.' },
      { status: 400 },
    );
  }

  const entry = getEntryById(body.entryId);
  if (!entry) {
    return NextResponse.json({ error: `No audit entry with id ${body.entryId}.` }, { status: 404 });
  }
  if (entry.decision !== "pending_approval") {
    return NextResponse.json(
      { error: `Audit entry ${body.entryId} is not pending approval (decision: "${entry.decision}").` },
      { status: 409 },
    );
  }

  if (body.action === "reject") {
    const updated = updateEntry(entry.id, {
      decision: "blocked",
      razorpayOrderId: null,
      agentReasoning: `[Rejected by human] ${entry.agentReasoning}`,
    });
    return NextResponse.json({ entry: updated });
  }

  // action === "approve". Limits may have been used up since this was proposed,
  // and human approval must not override policy. The entry takes the approval
  // time as its timestamp, so its spend counts in the period it is made.
  const approvedAt = new Date().toISOString();
  const decision = evaluatePurchase(
    {
      sku: entry.sku,
      vendorId: entry.vendorId,
      quantity: entry.quantity,
      unitCostPaise: entry.amountPaise / entry.quantity,
      timestamp: approvedAt,
    },
    mockPolicy,
    getHistory({ excludeId: entry.id }),
  );
  if (!decision.allowed) {
    return NextResponse.json(
      { error: `Policy no longer allows this purchase: ${decision.reason}` },
      { status: 409 },
    );
  }

  try {
    const order = await createOrder({
      amount: entry.amountPaise / 100,
      currency: "INR",
      vendorId: entry.vendorId,
      receipt: `agent-approved-${Date.now()}-${entry.sku}`.slice(0, 40),
    });

    const updated = updateEntry(entry.id, {
      decision: "allowed",
      razorpayOrderId: order.id,
      agentReasoning: `[Approved by human; proposed ${entry.timestamp}] ${entry.agentReasoning}`,
      timestamp: approvedAt,
    });
    return NextResponse.json({ entry: updated });
  } catch (err) {
    const message = err instanceof RazorpayError ? err.message : String(err);
    return NextResponse.json(
      { error: `Approved, but Razorpay order creation failed: ${message}` },
      { status: 502 },
    );
  }
}

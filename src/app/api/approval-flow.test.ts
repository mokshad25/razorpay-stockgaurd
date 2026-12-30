import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { reviewProposals, runAgentCycle, runRetryCycle } from "@/lib/agent";
import {
  getAllEntries,
  getEntryById,
  recordEntry,
  setAuditDbPathForTesting,
  type AuditDecision,
} from "@/lib/audit";
import { createOrder } from "@/lib/razorpay";
import { POST as resolveEntry } from "./resolve-entry/route";
import { POST as runCycle } from "./run-cycle/route";

// The model and Razorpay are faked; policy, routes, and the (in-memory)
// ledger are real. Demo caps: vendor-alpha ₹50,000, vendor-beta ₹30,000.
vi.mock("@/lib/agent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agent")>()),
  runAgentCycle: vi.fn(),
  runRetryCycle: vi.fn(),
  reviewProposals: vi.fn(),
}));
vi.mock("@/lib/razorpay", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/razorpay")>()),
  createOrder: vi.fn(),
}));

const allowed = { allowed: true, reason: "ok", suggestedAlternative: null };

function agentProposes(sku: string, vendorId: string, quantity: number, unitCostPaise: number) {
  vi.mocked(runAgentCycle).mockResolvedValue([
    { sku, vendorId, quantity, unitCostPaise, reasoning: "low stock", decision: allowed },
  ]);
}

function addEntry(vendorId: string, amountPaise: number, decision: AuditDecision, timestamp = new Date().toISOString()) {
  recordEntry({
    timestamp,
    sku: "Item",
    quantity: 1,
    vendorId,
    amountPaise,
    decision,
    reason: "test",
    razorpayOrderId: null,
    agentReasoning: "test",
  });
  return getAllEntries()[0].id;
}

function approve(entryId: number) {
  return resolveEntry(
    new Request("http://localhost/api/resolve-entry", {
      method: "POST",
      body: JSON.stringify({ entryId, action: "approve" }),
    }),
  );
}

beforeEach(() => {
  setAuditDbPathForTesting(":memory:");
  vi.resetAllMocks();
  vi.mocked(createOrder).mockResolvedValue({ id: "order_test" } as Awaited<
    ReturnType<typeof createOrder>
  >);
  vi.mocked(reviewProposals).mockResolvedValue([]);
  vi.mocked(runRetryCycle).mockResolvedValue([]);
});

afterAll(() => setAuditDbPathForTesting(null));

describe("retried purchases", () => {
  it("wait for human approval when they reach 90% of a cap", async () => {
    addEntry("vendor-beta", 2_000_000, "allowed");
    agentProposes("Mouse", "vendor-beta", 20, 60_000);
    vi.mocked(runRetryCycle).mockResolvedValue([{ sku: "Mouse", quantity: 16, reasoning: "less" }]);

    await runCycle();

    expect(getAllEntries()[0]).toMatchObject({ quantity: 16, decision: "pending_approval" });
    expect(createOrder).not.toHaveBeenCalled();
  });

  it("go to the reviewer, and wait for approval if flagged", async () => {
    addEntry("vendor-beta", 1_000_000, "allowed");
    agentProposes("Mouse", "vendor-beta", 40, 60_000);
    vi.mocked(runRetryCycle).mockResolvedValue([{ sku: "Mouse", quantity: 5, reasoning: "less" }]);
    vi.mocked(reviewProposals).mockResolvedValue([
      { sku: "Mouse", flagged: true, flagReason: "unusual" },
    ]);

    await runCycle();

    expect(getAllEntries()[0]).toMatchObject({ quantity: 5, decision: "pending_approval" });
    expect(createOrder).not.toHaveBeenCalled();
  });

  it("are ordered automatically when small and unflagged", async () => {
    addEntry("vendor-beta", 1_000_000, "allowed");
    agentProposes("Mouse", "vendor-beta", 40, 60_000);
    vi.mocked(runRetryCycle).mockResolvedValue([{ sku: "Mouse", quantity: 5, reasoning: "less" }]);

    await runCycle();

    expect(getAllEntries()[0]).toMatchObject({ decision: "allowed", razorpayOrderId: "order_test" });
    expect(createOrder).toHaveBeenCalledTimes(1);
  });
});

describe("pending purchases", () => {
  it("count toward caps in later cycles", async () => {
    addEntry("vendor-alpha", 4_600_000, "pending_approval");
    agentProposes("Bag", "vendor-alpha", 5, 120_000);

    await runCycle();

    expect(getAllEntries()[0].decision).toBe("blocked");
    expect(createOrder).not.toHaveBeenCalled();
  });

  it("can be approved up to the cap, without counting against themselves", async () => {
    const id = addEntry("vendor-alpha", 5_000_000, "pending_approval");

    expect((await approve(id)).status).toBe(200);
    expect(getEntryById(id)).toMatchObject({ decision: "allowed", razorpayOrderId: "order_test" });
  });

  it("stay pending, with no order, if approval would now exceed a cap", async () => {
    const id = addEntry("vendor-alpha", 4_600_000, "pending_approval");
    addEntry("vendor-alpha", 1_000_000, "allowed");

    const res = await approve(id);

    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("vendor monthly cap");
    expect(getEntryById(id)?.decision).toBe("pending_approval");
    expect(createOrder).not.toHaveBeenCalled();
  });

  it("count in the month they are approved, not the month they were proposed", async () => {
    const id = addEntry("vendor-alpha", 4_600_000, "pending_approval", "2020-01-15T00:00:00.000Z");

    expect((await approve(id)).status).toBe(200);
    expect(getEntryById(id)?.timestamp.slice(0, 7)).toBe(new Date().toISOString().slice(0, 7));
  });
});

import { describe, expect, it } from "vitest";
import { requiresApproval } from "./approval";
import { evaluatePurchase } from "./engine";
import type { Policy, PurchaseProposal, PurchaseRecord } from "./types";

const basePolicy: Policy = {
  allowlist: ["vendor-a", "vendor-b"],
  vendorCaps: {
    "vendor-a": 1_000_000, // ₹10,000
    "vendor-b": 5_000_000, // ₹50,000
  },
  globalMonthlyCapPaise: 1_200_000, // ₹12,000
  maxOrdersPerDay: 3,
  approvalThresholdRatio: 0.9,
};

function record(overrides: Partial<PurchaseRecord> = {}): PurchaseRecord {
  return {
    sku: "sku-1",
    vendorId: "vendor-a",
    quantity: 1,
    unitCostPaise: 100_000,
    totalPaise: 100_000,
    timestamp: "2024-01-10T10:00:00Z",
    allowed: true,
    ...overrides,
  };
}

function proposal(overrides: Partial<PurchaseProposal> = {}): PurchaseProposal {
  return {
    sku: "sku-1",
    vendorId: "vendor-a",
    quantity: 2,
    unitCostPaise: 1_000,
    timestamp: "2024-01-15T10:00:00Z",
    ...overrides,
  };
}

describe("requiresApproval", () => {
  it("returns false for an allowed purchase well under any threshold", () => {
    const prop = proposal({ vendorId: "vendor-a", quantity: 2, unitCostPaise: 1_000 });
    const decision = evaluatePurchase(prop, basePolicy, []);

    expect(decision.allowed).toBe(true);
    expect(requiresApproval(decision, prop, basePolicy, [])).toBe(false);
  });

  it("returns true when the purchase would cross the vendor monthly threshold", () => {
    // Vendor-a cap is ₹10,000; 90% threshold is ₹9,000. ₹8,500 already
    // spent, and this purchase adds ₹1,000 -> ₹9,500 spent, ~95% of cap.
    const history: PurchaseRecord[] = [
      record({ vendorId: "vendor-a", totalPaise: 850_000, timestamp: "2024-01-05T10:00:00Z" }),
    ];
    const prop = proposal({
      vendorId: "vendor-a",
      quantity: 1,
      unitCostPaise: 100_000,
      timestamp: "2024-01-15T10:00:00Z",
    });

    const decision = evaluatePurchase(prop, basePolicy, history);
    expect(decision.allowed).toBe(true);
    expect(requiresApproval(decision, prop, basePolicy, history)).toBe(true);
  });

  it("returns true when the purchase would cross the global monthly threshold", () => {
    // Global cap is ₹12,000; 90% threshold is ₹10,800. ₹10,500 already
    // spent globally (under vendor-b's own ₹50,000 cap), and this ₹500
    // purchase pushes global spend to ₹11,000 -> ~91.7% of the global cap.
    const history: PurchaseRecord[] = [
      record({ vendorId: "vendor-a", totalPaise: 1_050_000, timestamp: "2024-01-05T10:00:00Z" }),
    ];
    const prop = proposal({
      vendorId: "vendor-b",
      quantity: 1,
      unitCostPaise: 50_000,
      timestamp: "2024-01-15T10:00:00Z",
    });

    const decision = evaluatePurchase(prop, basePolicy, history);
    expect(decision.allowed).toBe(true);
    expect(requiresApproval(decision, prop, basePolicy, history)).toBe(true);
  });

  it("returns false for a blocked decision regardless of how close to the caps it is", () => {
    // Not on the allowlist at all -> blocked, with ratios that would
    // otherwise trip the approval gate if it were allowed.
    const prop = proposal({ vendorId: "vendor-x", quantity: 100, unitCostPaise: 100_000 });
    const decision = evaluatePurchase(prop, basePolicy, []);

    expect(decision.allowed).toBe(false);
    expect(requiresApproval(decision, prop, basePolicy, [])).toBe(false);
  });
});

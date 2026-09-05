import { describe, expect, it } from "vitest";
import { evaluatePurchase } from "./engine";
import { isRetryEligible } from "./retry-eligibility";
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

describe("isRetryEligible", () => {
  it("returns true for a cap-denial decision (a reduced order could still fit)", () => {
    const history: PurchaseRecord[] = [
      record({ vendorId: "vendor-a", totalPaise: 800_000, timestamp: "2024-01-05T10:00:00Z" }),
    ];
    const decision = evaluatePurchase(
      proposal({ vendorId: "vendor-a", quantity: 5, unitCostPaise: 100_000 }),
      basePolicy,
      history,
    );

    expect(decision.allowed).toBe(false);
    expect(decision.suggestedAlternative).not.toBeNull();
    expect(isRetryEligible(decision)).toBe(true);
  });

  it("returns false for an allowlist-denial decision (nothing a smaller order fixes)", () => {
    const decision = evaluatePurchase(proposal({ vendorId: "vendor-x" }), basePolicy, []);

    expect(decision.allowed).toBe(false);
    expect(decision.suggestedAlternative).toBeNull();
    expect(isRetryEligible(decision)).toBe(false);
  });

  it("returns false for a velocity-denial decision", () => {
    const history: PurchaseRecord[] = [
      record({ timestamp: "2024-01-15T08:00:00Z" }),
      record({ timestamp: "2024-01-15T09:00:00Z" }),
      record({ timestamp: "2024-01-15T10:00:00Z" }),
    ];
    const decision = evaluatePurchase(
      proposal({ timestamp: "2024-01-15T11:00:00Z" }),
      basePolicy,
      history,
    );

    expect(decision.allowed).toBe(false);
    expect(decision.suggestedAlternative).toBeNull();
    expect(isRetryEligible(decision)).toBe(false);
  });

  it("returns false for an approved decision (nothing to retry)", () => {
    const decision = evaluatePurchase(proposal(), basePolicy, []);

    expect(decision.allowed).toBe(true);
    expect(isRetryEligible(decision)).toBe(false);
  });
});

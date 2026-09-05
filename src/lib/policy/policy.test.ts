import { describe, expect, it } from "vitest";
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

describe("evaluatePurchase", () => {
  it("approves a purchase that is within every limit", () => {
    const decision = evaluatePurchase(proposal(), basePolicy, []);

    expect(decision.allowed).toBe(true);
    expect(decision.suggestedAlternative).toBeNull();
    expect(decision.reason).not.toBe("");
    expect(decision.reason.toLowerCase()).not.toContain("denied");
  });

  it("denies a purchase that exceeds the vendor monthly cap and suggests the max affordable quantity", () => {
    const history: PurchaseRecord[] = [
      record({
        vendorId: "vendor-a",
        totalPaise: 800_000, // ₹8,000 already spent this month
        timestamp: "2024-01-05T10:00:00Z",
      }),
    ];

    const prop = proposal({
      vendorId: "vendor-a",
      quantity: 5,
      unitCostPaise: 100_000, // ₹1,000 each -> ₹5,000 total, pushes to ₹13,000
      timestamp: "2024-01-15T10:00:00Z",
    });

    const decision = evaluatePurchase(prop, basePolicy, history);

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("vendor monthly cap");
    expect(decision.reason).toContain("₹10,000");
    expect(decision.reason).toContain("₹8,000");
    // Remaining headroom is ₹2,000 at ₹1,000/unit -> 2 units fit.
    expect(decision.suggestedAlternative).toEqual({ quantity: 2 });
  });

  it("denies a purchase that exceeds the global monthly cap and suggests the max affordable quantity", () => {
    const history: PurchaseRecord[] = [
      record({
        vendorId: "vendor-a",
        totalPaise: 1_100_000, // ₹11,000 spent globally this month, under vendor-a's own ₹10,000...
        timestamp: "2024-01-05T10:00:00Z",
      }),
    ];
    // Note: vendor-a's own cap (₹10,000) is intentionally not what's being
    // tested here, so give vendor-a history under a cap that only trips the
    // global ceiling when combined with the incoming vendor-b proposal.

    const prop = proposal({
      vendorId: "vendor-b",
      quantity: 3,
      unitCostPaise: 50_000, // ₹500 each -> ₹1,500 total
      timestamp: "2024-01-15T10:00:00Z",
    });

    const decision = evaluatePurchase(prop, basePolicy, history);

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("global monthly cap");
    expect(decision.reason).toContain("₹12,000");
    expect(decision.reason).toContain("₹11,000");
    // Remaining headroom is ₹1,000 at ₹500/unit -> 2 units fit.
    expect(decision.suggestedAlternative).toEqual({ quantity: 2 });
  });

  it("denies a purchase from a vendor that is not on the allowlist, with no suggested alternative", () => {
    const prop = proposal({ vendorId: "vendor-x" });

    const decision = evaluatePurchase(prop, basePolicy, []);

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("vendor-x");
    expect(decision.reason.toLowerCase()).toContain("not on the approved");
    expect(decision.suggestedAlternative).toBeNull();
  });

  it("denies a purchase that exceeds the daily velocity limit, with no suggested alternative", () => {
    const history: PurchaseRecord[] = [
      record({ timestamp: "2024-01-15T08:00:00Z", totalPaise: 1_000 }),
      record({ timestamp: "2024-01-15T09:00:00Z", totalPaise: 1_000 }),
      record({ timestamp: "2024-01-15T10:00:00Z", totalPaise: 1_000 }),
    ];

    const prop = proposal({
      vendorId: "vendor-a",
      quantity: 1,
      unitCostPaise: 1_000,
      timestamp: "2024-01-15T11:00:00Z",
    });

    const decision = evaluatePurchase(prop, basePolicy, history);

    expect(decision.allowed).toBe(false);
    expect(decision.reason).toContain("velocity");
    expect(decision.reason).toContain("3");
    expect(decision.suggestedAlternative).toBeNull();
  });

  it("ignores history from a previous calendar month when checking the monthly caps", () => {
    const history: PurchaseRecord[] = [
      // Would blow well past both the vendor and global caps if it counted,
      // but it happened in December, not January.
      record({
        vendorId: "vendor-a",
        totalPaise: 2_000_000, // ₹20,000
        timestamp: "2023-12-31T23:59:00Z",
      }),
    ];

    const prop = proposal({
      vendorId: "vendor-a",
      quantity: 2,
      unitCostPaise: 1_000, // ₹20 total
      timestamp: "2024-01-01T00:00:00Z",
    });

    const decision = evaluatePurchase(prop, basePolicy, history);

    expect(decision.allowed).toBe(true);
    expect(decision.suggestedAlternative).toBeNull();
  });
});

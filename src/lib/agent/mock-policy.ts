import type { Policy, PurchaseRecord } from "@/lib/policy";

/** Seeded merchant policy used by the reorder-planning agent. */
export const mockPolicy: Policy = {
  allowlist: ["vendor-alpha", "vendor-beta", "vendor-delta"],
  vendorCaps: {
    "vendor-alpha": 5000000,
    "vendor-beta": 3000000,
    "vendor-delta": 4000000,
  },
  globalMonthlyCapPaise: 15000000,
  maxOrdersPerDay: 5,
  approvalThresholdRatio: 0.9,
};

/**
 * Seeded purchase history: two allowed vendor-beta orders earlier this
 * month, totaling 2,700,000 paise (₹27,000).
 */
export const mockHistory: PurchaseRecord[] = [
  {
    sku: "Wireless Mouse",
    vendorId: "vendor-beta",
    quantity: 25,
    unitCostPaise: 60000,
    timestamp: "2026-08-03T09:15:00.000Z",
    totalPaise: 1500000,
    allowed: true,
  },
  {
    sku: "Wireless Mouse",
    vendorId: "vendor-beta",
    quantity: 20,
    unitCostPaise: 60000,
    timestamp: "2026-08-12T14:30:00.000Z",
    totalPaise: 1200000,
    allowed: true,
  },
];

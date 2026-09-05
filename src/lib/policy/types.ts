export interface Policy {
  /** Approved vendor IDs. */
  allowlist: string[];
  /** vendorId -> monthly spending cap, in paise. */
  vendorCaps: Record<string, number>;
  /** Ceiling across all vendors combined, in paise. */
  globalMonthlyCapPaise: number;
  /** Velocity limit: max allowed purchases per calendar day. */
  maxOrdersPerDay: number;
  /**
   * Human-in-the-loop approval threshold: an otherwise-allowed purchase is
   * routed to `pending_approval` instead of being placed automatically when
   * it would bring the vendor's or the global monthly spend to at least
   * this fraction of its respective cap. E.g. 0.9 means "flag anything that
   * crosses 90% of a monthly cap for human review."
   */
  approvalThresholdRatio: number;
}

export interface PurchaseProposal {
  sku: string;
  vendorId: string;
  quantity: number;
  unitCostPaise: number;
  /** ISO 8601 timestamp. */
  timestamp: string;
}

export interface PurchaseRecord extends PurchaseProposal {
  totalPaise: number;
  allowed: boolean;
}

export interface PolicyDecision {
  allowed: boolean;
  reason: string;
  suggestedAlternative: { quantity: number } | null;
}

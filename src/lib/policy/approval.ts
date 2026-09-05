import type { Policy, PolicyDecision, PurchaseProposal, PurchaseRecord } from "./types";

/** True if two ISO 8601 timestamps fall in the same UTC calendar month. */
function sameMonth(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getUTCFullYear() === db.getUTCFullYear() && da.getUTCMonth() === db.getUTCMonth();
}

/**
 * Sum of `totalPaise` for allowed history entries matching `predicate`.
 * Mirrors the same helper in `engine.ts` — duplicated here rather than
 * exported from there, since `evaluatePurchase`'s file is off-limits to
 * changes for this feature.
 */
function sumAllowed(
  history: PurchaseRecord[],
  predicate: (record: PurchaseRecord) => boolean,
): number {
  return history
    .filter((record) => record.allowed && predicate(record))
    .reduce((sum, record) => sum + record.totalPaise, 0);
}

/**
 * Human-in-the-loop approval gate. Pure function: no I/O, no side effects.
 *
 * Only ever relevant for a decision the policy engine already allowed —
 * there's nothing to gate on a blocked purchase, so a blocked `decision`
 * always returns `false` regardless of how close to the caps it is.
 *
 * For an allowed decision, returns `true` if applying this proposal would
 * bring either the vendor's monthly spend or the global monthly spend to at
 * least `policy.approvalThresholdRatio` of its respective cap — i.e. the
 * purchase is legitimately within policy, but close enough to a monthly
 * ceiling that a human should sign off before the order is placed.
 */
export function requiresApproval(
  decision: PolicyDecision,
  proposal: PurchaseProposal,
  policy: Policy,
  history: PurchaseRecord[],
): boolean {
  if (!decision.allowed) {
    return false;
  }

  const totalPaise = proposal.quantity * proposal.unitCostPaise;

  const vendorCapPaise = policy.vendorCaps[proposal.vendorId] ?? Infinity;
  const vendorSpentPaise = sumAllowed(
    history,
    (record) => record.vendorId === proposal.vendorId && sameMonth(record.timestamp, proposal.timestamp),
  );
  const vendorRatio =
    vendorCapPaise > 0 && Number.isFinite(vendorCapPaise)
      ? (vendorSpentPaise + totalPaise) / vendorCapPaise
      : 0;
  if (vendorRatio >= policy.approvalThresholdRatio) {
    return true;
  }

  const globalSpentPaise = sumAllowed(history, (record) => sameMonth(record.timestamp, proposal.timestamp));
  const globalRatio =
    policy.globalMonthlyCapPaise > 0
      ? (globalSpentPaise + totalPaise) / policy.globalMonthlyCapPaise
      : 0;
  if (globalRatio >= policy.approvalThresholdRatio) {
    return true;
  }

  return false;
}

import type { Policy, PolicyDecision, PurchaseProposal, PurchaseRecord } from "./types";

/** True if two ISO 8601 timestamps fall in the same UTC calendar month. */
function sameMonth(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getUTCFullYear() === db.getUTCFullYear() && da.getUTCMonth() === db.getUTCMonth();
}

/** True if two ISO 8601 timestamps fall on the same UTC calendar day. */
function sameDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return (
    da.getUTCFullYear() === db.getUTCFullYear() &&
    da.getUTCMonth() === db.getUTCMonth() &&
    da.getUTCDate() === db.getUTCDate()
  );
}

/** Formats an amount in paise as a rupee string, e.g. 1000000 -> "₹10,000". */
function formatPaise(paise: number): string {
  const rupees = paise / 100;
  return `₹${rupees.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/**
 * Sum of `totalPaise` for allowed history entries matching `predicate`.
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
 * The maximum integer quantity of the proposed item that would fit under a
 * cap, given how much has already been spent against that cap this month.
 * Never negative.
 */
function maxQuantityUnderCap(
  capPaise: number,
  alreadySpentPaise: number,
  unitCostPaise: number,
): number {
  const remaining = capPaise - alreadySpentPaise;
  if (remaining <= 0 || unitCostPaise <= 0) {
    return 0;
  }
  return Math.floor(remaining / unitCostPaise);
}

/**
 * Evaluates a purchase proposal against policy. Pure function: no I/O, no
 * side effects, deterministic given its inputs.
 *
 * Checks run in order, short-circuiting on the first failure:
 *   1. Allowlist
 *   2. Vendor monthly cap
 *   3. Global monthly cap
 *   4. Daily velocity limit
 */
export function evaluatePurchase(
  proposal: PurchaseProposal,
  policy: Policy,
  history: PurchaseRecord[],
): PolicyDecision {
  const totalPaise = proposal.quantity * proposal.unitCostPaise;

  // 1. Allowlist check
  if (!policy.allowlist.includes(proposal.vendorId)) {
    return {
      allowed: false,
      reason: `Vendor "${proposal.vendorId}" is not on the approved vendor allowlist.`,
      suggestedAlternative: null,
    };
  }

  // 2. Vendor monthly cap
  const vendorCapPaise = policy.vendorCaps[proposal.vendorId] ?? Infinity;
  const vendorSpentPaise = sumAllowed(
    history,
    (record) => record.vendorId === proposal.vendorId && sameMonth(record.timestamp, proposal.timestamp),
  );
  if (vendorSpentPaise + totalPaise > vendorCapPaise) {
    return {
      allowed: false,
      reason:
        `Exceeds vendor monthly cap of ${formatPaise(vendorCapPaise)} ` +
        `(${formatPaise(vendorSpentPaise)} already spent this month).`,
      suggestedAlternative: {
        quantity: maxQuantityUnderCap(vendorCapPaise, vendorSpentPaise, proposal.unitCostPaise),
      },
    };
  }

  // 3. Global monthly cap
  const globalSpentPaise = sumAllowed(history, (record) => sameMonth(record.timestamp, proposal.timestamp));
  if (globalSpentPaise + totalPaise > policy.globalMonthlyCapPaise) {
    return {
      allowed: false,
      reason:
        `Exceeds global monthly cap of ${formatPaise(policy.globalMonthlyCapPaise)} ` +
        `(${formatPaise(globalSpentPaise)} already spent this month across all vendors).`,
      suggestedAlternative: {
        quantity: maxQuantityUnderCap(
          policy.globalMonthlyCapPaise,
          globalSpentPaise,
          proposal.unitCostPaise,
        ),
      },
    };
  }

  // 4. Daily velocity limit
  const ordersToday = history.filter(
    (record) => record.allowed && sameDay(record.timestamp, proposal.timestamp),
  ).length;
  if (ordersToday >= policy.maxOrdersPerDay) {
    return {
      allowed: false,
      reason:
        `Exceeds daily order velocity limit of ${policy.maxOrdersPerDay} ` +
        `order${policy.maxOrdersPerDay === 1 ? "" : "s"} per day ` +
        `(${ordersToday} already placed today).`,
      suggestedAlternative: null,
    };
  }

  return {
    allowed: true,
    reason: "Purchase approved: within vendor, spending, and velocity limits.",
    suggestedAlternative: null,
  };
}

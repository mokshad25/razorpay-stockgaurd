import { NextResponse } from "next/server";
import {
  AgentError,
  reviewProposals,
  runAgentCycle,
  runRetryCycle,
  type AgentProposal,
  type ReviewFlag,
  type RetryEligibleDenial,
} from "@/lib/agent";
import { mockInventory } from "@/lib/agent/mock-inventory";
import { getHistory, recordEntry, seedIfEmpty } from "@/lib/audit";
import {
  evaluatePurchase,
  isRetryEligible,
  requiresApproval,
  type PolicyDecision,
  type PurchaseProposal,
  type PurchaseRecord,
} from "@/lib/policy";
import { mockPolicy } from "@/lib/agent/mock-policy";
import { createOrder, RazorpayError } from "@/lib/razorpay";

export interface RunCycleResultItem {
  proposal: {
    sku: string;
    quantity: number;
    vendorId: string;
    unitCostPaise: number;
    reasoning: string;
  };
  decision: ReturnType<typeof evaluatePurchase>;
  razorpayOrderId: string | null;
}

export async function POST() {
  seedIfEmpty();

  try {
    return NextResponse.json({ results: await runCycle() });
  } catch (err) {
    // A model/transport failure inside the agent surfaces as AgentError —
    // answer with a clean 503 instead of a raw 500 + stack trace.
    if (err instanceof AgentError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    throw err;
  }
}

async function runCycle(): Promise<RunCycleResultItem[]> {
  const history: PurchaseRecord[] = getHistory();
  const proposals = await runAgentCycle(mockInventory);

  const results: RunCycleResultItem[] = [];

  // A proposal the policy engine allowed, but that isn't routed to
  // `pending_approval` by the approval-tier check — order creation for
  // these is deferred until after the single batched reviewer call below.
  // `historyEntry` is the record already reserved in `history` (see below)
  // so it can be rolled back if order creation ends up failing.
  interface ReviewCandidate {
    agentProposal: AgentProposal;
    purchaseProposal: PurchaseProposal;
    decision: PolicyDecision;
    timestamp: string;
    totalPaise: number;
    historyEntry: PurchaseRecord;
  }
  const reviewCandidates: ReviewCandidate[] = [];

  // Sequential on purpose: each accepted proposal must be appended to
  // `history` before the next proposal is evaluated, so cap checks within
  // one cycle see each other's spend — including proposals still awaiting
  // human/reviewer approval, which reserve their spend immediately so a
  // later proposal in the same cycle can't blow past a cap this one is
  // already counted against. A reservation is only rolled back if order
  // creation for it later fails outright (nothing was actually spent).
  for (const agentProposal of proposals) {
    const timestamp = new Date().toISOString();
    const purchaseProposal: PurchaseProposal = {
      sku: agentProposal.sku,
      vendorId: agentProposal.vendorId,
      quantity: agentProposal.quantity,
      unitCostPaise: agentProposal.unitCostPaise,
      timestamp,
    };

    const decision = evaluatePurchase(purchaseProposal, mockPolicy, history);
    const totalPaise = purchaseProposal.quantity * purchaseProposal.unitCostPaise;

    if (!decision.allowed) {
      recordEntry({
        timestamp,
        sku: purchaseProposal.sku,
        quantity: purchaseProposal.quantity,
        vendorId: purchaseProposal.vendorId,
        amountPaise: totalPaise,
        decision: "blocked",
        reason: decision.reason,
        razorpayOrderId: null,
        agentReasoning: agentProposal.reasoning,
      });
      results.push({ proposal: agentProposal, decision, razorpayOrderId: null });
      continue;
    }

    // Must be evaluated against `history` before this proposal's own spend
    // is reserved into it below — "applying this proposal" is existing
    // spend plus this proposal's total, not existing spend that already
    // includes it.
    const needsApproval = requiresApproval(decision, purchaseProposal, mockPolicy, history);

    const historyEntry: PurchaseRecord = {
      sku: purchaseProposal.sku,
      vendorId: purchaseProposal.vendorId,
      quantity: purchaseProposal.quantity,
      unitCostPaise: purchaseProposal.unitCostPaise,
      timestamp,
      totalPaise,
      allowed: true,
    };
    history.push(historyEntry);

    // Decision is allowed. If it's near enough to a monthly cap, route it
    // straight to human approval — the reviewer pass never sees it, there's
    // nothing left to flag on something already pending.
    if (needsApproval) {
      const agentReasoning = `[Pending approval — near monthly cap] ${agentProposal.reasoning}`;
      recordEntry({
        timestamp,
        sku: purchaseProposal.sku,
        quantity: purchaseProposal.quantity,
        vendorId: purchaseProposal.vendorId,
        amountPaise: totalPaise,
        decision: "pending_approval",
        reason: decision.reason,
        razorpayOrderId: null,
        agentReasoning,
      });
      results.push({
        proposal: { ...agentProposal, reasoning: agentReasoning },
        decision,
        razorpayOrderId: null,
      });
      continue;
    }

    // Otherwise, hold off on placing the order until the batched reviewer
    // pass below has had a chance to flag it.
    reviewCandidates.push({ agentProposal, purchaseProposal, decision, timestamp, totalPaise, historyEntry });
  }

  // --- Reviewer pass: one batched call for every allowed, not-yet-pending
  // proposal from this cycle -------------------------------------------
  if (reviewCandidates.length > 0) {
    const flags: ReviewFlag[] = await reviewProposals(
      reviewCandidates.map((c) => ({ ...c.agentProposal, decision: c.decision })),
      history,
    );
    const flagBySku = new Map(flags.map((f) => [f.sku, f]));

    for (const candidate of reviewCandidates) {
      const { agentProposal, purchaseProposal, timestamp, totalPaise, historyEntry } = candidate;
      const flag = flagBySku.get(agentProposal.sku);

      if (flag?.flagged) {
        const agentReasoning =
          `[Pending approval — flagged by reviewer: ${flag.flagReason}] ${agentProposal.reasoning}`;
        recordEntry({
          timestamp,
          sku: purchaseProposal.sku,
          quantity: purchaseProposal.quantity,
          vendorId: purchaseProposal.vendorId,
          amountPaise: totalPaise,
          decision: "pending_approval",
          reason: candidate.decision.reason,
          razorpayOrderId: null,
          agentReasoning,
        });
        results.push({
          proposal: { ...agentProposal, reasoning: agentReasoning },
          decision: candidate.decision,
          razorpayOrderId: null,
        });
        continue;
      }

      let razorpayOrderId: string | null = null;

      try {
        const order = await createOrder({
          amount: totalPaise / 100,
          currency: "INR",
          vendorId: purchaseProposal.vendorId,
          receipt: `agent-${Date.now()}-${purchaseProposal.sku}`.slice(0, 40),
        });
        razorpayOrderId = order.id;
      } catch (err) {
        // Order creation failed even though policy allowed it — nothing was
        // actually spent, so roll back the reservation made for it earlier
        // in this cycle's `history`. Record the failure reason but don't
        // let it abort the rest of the cycle.
        const idx = history.indexOf(historyEntry);
        if (idx !== -1) history.splice(idx, 1);

        const message = err instanceof RazorpayError ? err.message : String(err);
        recordEntry({
          timestamp,
          sku: purchaseProposal.sku,
          quantity: purchaseProposal.quantity,
          vendorId: purchaseProposal.vendorId,
          amountPaise: totalPaise,
          decision: "blocked",
          reason: `Policy allowed, but Razorpay order creation failed: ${message}`,
          razorpayOrderId: null,
          agentReasoning: agentProposal.reasoning,
        });
        results.push({
          proposal: agentProposal,
          decision: {
            allowed: false,
            reason: `Policy allowed, but Razorpay order creation failed: ${message}`,
            suggestedAlternative: null,
          },
          razorpayOrderId: null,
        });
        continue;
      }

      // `historyEntry` was already reserved into `history` when this
      // proposal was first evaluated above — no need to push it again.
      recordEntry({
        timestamp,
        sku: purchaseProposal.sku,
        quantity: purchaseProposal.quantity,
        vendorId: purchaseProposal.vendorId,
        amountPaise: totalPaise,
        decision: "allowed",
        reason: candidate.decision.reason,
        razorpayOrderId,
        agentReasoning: agentProposal.reasoning,
      });

      results.push({
        proposal: agentProposal,
        decision: candidate.decision,
        razorpayOrderId,
      });
    }
  }

  // --- Second pass: bounded retry for cap-denied proposals --------------
  //
  // A proposal is retry-eligible only if the policy engine denied it AND
  // returned a computed `suggestedAlternative` quantity — i.e. a spending
  // cap was the binding constraint. Allowlist and velocity denials carry a
  // null suggestedAlternative and are never retried.
  const retryEligible = results.filter((item) => isRetryEligible(item.decision));

  if (retryEligible.length > 0) {
    const denials: RetryEligibleDenial[] = retryEligible.map((item) => ({
      sku: item.proposal.sku,
      requestedQuantity: item.proposal.quantity,
      vendorId: item.proposal.vendorId,
      unitCostPaise: item.proposal.unitCostPaise,
      blockReason: item.decision.reason,
      maxApprovedQuantity: item.decision.suggestedAlternative!.quantity,
    }));

    // Exactly one additional batched model call for the whole retry set.
    const retryProposals = await runRetryCycle(denials);
    const retryBySku = new Map(retryProposals.map((p) => [p.sku, p]));

    for (const denial of denials) {
      const timestamp = new Date().toISOString();
      const retry = retryBySku.get(denial.sku);

      // The model chose not to propose a reduced quantity for this SKU.
      if (!retry) {
        const agentReasoning =
          "Agent chose not to propose a reduced quantity for this SKU after the original request was blocked.";
        recordEntry({
          timestamp,
          sku: denial.sku,
          quantity: denial.requestedQuantity,
          vendorId: denial.vendorId,
          amountPaise: denial.requestedQuantity * denial.unitCostPaise,
          decision: "blocked",
          reason: denial.blockReason,
          razorpayOrderId: null,
          agentReasoning,
        });
        results.push({
          proposal: {
            sku: denial.sku,
            quantity: denial.requestedQuantity,
            vendorId: denial.vendorId,
            unitCostPaise: denial.unitCostPaise,
            reasoning: agentReasoning,
          },
          decision: {
            allowed: false,
            reason: denial.blockReason,
            suggestedAlternative: null,
          },
          razorpayOrderId: null,
        });
        continue;
      }

      // The model retried with a reduced quantity. Re-evaluate against
      // `history` as it stands after the primary pass, so same-cycle spend
      // is still accounted for. Vendor and unit cost are carried over from
      // the original proposal; only the quantity changes.
      const purchaseProposal: PurchaseProposal = {
        sku: denial.sku,
        vendorId: denial.vendorId,
        quantity: retry.quantity,
        unitCostPaise: denial.unitCostPaise,
        timestamp,
      };

      const decision = evaluatePurchase(purchaseProposal, mockPolicy, history);
      const totalPaise = purchaseProposal.quantity * purchaseProposal.unitCostPaise;
      const agentReasoning = `[Retry] ${retry.reasoning}`;

      let razorpayOrderId: string | null = null;

      if (decision.allowed) {
        try {
          const order = await createOrder({
            amount: totalPaise / 100,
            currency: "INR",
            vendorId: purchaseProposal.vendorId,
            receipt: `agent-retry-${Date.now()}-${purchaseProposal.sku}`.slice(0, 40),
          });
          razorpayOrderId = order.id;
        } catch (err) {
          const message = err instanceof RazorpayError ? err.message : String(err);
          recordEntry({
            timestamp,
            sku: purchaseProposal.sku,
            quantity: purchaseProposal.quantity,
            vendorId: purchaseProposal.vendorId,
            amountPaise: totalPaise,
            decision: "blocked",
            reason: `Policy allowed, but Razorpay order creation failed: ${message}`,
            razorpayOrderId: null,
            agentReasoning,
          });
          results.push({
            proposal: {
              sku: purchaseProposal.sku,
              quantity: purchaseProposal.quantity,
              vendorId: purchaseProposal.vendorId,
              unitCostPaise: purchaseProposal.unitCostPaise,
              reasoning: agentReasoning,
            },
            decision: {
              allowed: false,
              reason: `Policy allowed, but Razorpay order creation failed: ${message}`,
              suggestedAlternative: null,
            },
            razorpayOrderId: null,
          });
          continue;
        }

        history.push({
          sku: purchaseProposal.sku,
          vendorId: purchaseProposal.vendorId,
          quantity: purchaseProposal.quantity,
          unitCostPaise: purchaseProposal.unitCostPaise,
          timestamp,
          totalPaise,
          allowed: true,
        });
      }

      recordEntry({
        timestamp,
        sku: purchaseProposal.sku,
        quantity: purchaseProposal.quantity,
        vendorId: purchaseProposal.vendorId,
        amountPaise: totalPaise,
        decision: decision.allowed ? "allowed" : "blocked",
        reason: decision.reason,
        razorpayOrderId,
        agentReasoning,
      });

      results.push({
        proposal: {
          sku: purchaseProposal.sku,
          quantity: purchaseProposal.quantity,
          vendorId: purchaseProposal.vendorId,
          unitCostPaise: purchaseProposal.unitCostPaise,
          reasoning: agentReasoning,
        },
        decision,
        razorpayOrderId,
      });
    }
  }

  return results;
}

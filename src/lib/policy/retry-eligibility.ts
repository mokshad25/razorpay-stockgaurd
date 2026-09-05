import type { PolicyDecision } from "./types";

/**
 * Whether a denied policy decision is worth a second, reduced-quantity pass.
 *
 * A proposal is retry-eligible only when the engine both denied it AND
 * returned a computed `suggestedAlternative` quantity — i.e. a spending cap
 * (vendor or global monthly) was the binding constraint, so a smaller order
 * could still go through. Allowlist and velocity denials carry a null
 * `suggestedAlternative` and are never retried. An already-approved decision
 * is never retry-eligible — there is nothing to retry.
 *
 * This is the extracted form of the inline check the Day 8 retry logic used.
 */
export function isRetryEligible(decision: PolicyDecision): boolean {
  return !decision.allowed && decision.suggestedAlternative !== null;
}

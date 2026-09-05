# StockGuard

StockGuard is a governed AI reorder agent for merchant inventory. It's submitted under the Buildathon's Open Track deliberately, not as a forced fit to a named track — the project targets merchant-side procurement/spend governance, which is a different problem than the outward-facing commerce directions named in other tracks. An LLM agent proposes what to buy; a separate deterministic policy engine decides if it's allowed; every decision is logged to a permanent audit trail.

## Architecture

```
Agent proposes reorders
  → Policy engine gates (allowlist, vendor cap, global cap, velocity)
  → Near-limit or reviewer-flagged purchases route to human approval
  → Approved purchases execute as real Razorpay test-mode orders
  → Every outcome logged to the audit ledger
```

The policy engine (`src/lib/policy/engine.ts`) is deterministic, non-LLM code, on purpose. Letting a model approve its own spending is bad design — an agent that proposes a purchase should never also be the thing that decides whether it's allowed. So nothing except tested, deterministic logic has authority over money movement: the agent proposes, the engine gates, and only an allowed decision ever reaches order creation.

## Why Groq, not a single fixed provider

The project was originally scaffolded against Anthropic's API. Partway through the build, real API credit constraints forced a switch to a Groq-hosted open-weight model (`openai/gpt-oss-120b`). That constraint drove a genuine design improvement: the agent's tool-calling layer had to become provider-agnostic rather than tightly coupled to one vendor's API shape, since it now had to work against a different SDK and a different model's tool-calling behavior than the one it was originally built for.

## Setup

```bash
git clone <repo-url>
cd razorpay
npm install
cp .env.local.example .env.local
```

Fill in `.env.local` with:

- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `GROQ_API_KEY`

Then start the dev server:

```bash
npm run dev
```

## Running the demo

Visit `/dashboard` and click **Run agent cycle**. Expect a mix of outcomes: some proposals allowed, with a link to the real Razorpay test-mode order that was created for them; others blocked, each with a specific reason (vendor not on the allowlist, a vendor or global monthly cap exceeded, or the daily order velocity limit hit). Click **Reset Demo Data** to clear the audit ledger back to its seeded baseline.

## Failure & governance handling

### Bounded retry

A proposal the policy engine denies purely because a spending cap (vendor or global monthly) was the binding constraint carries a computed maximum quantity that would still fit under the cap. Exactly one batched retry call is made for all such denials in a cycle: the agent can genuinely choose to retry at a reduced quantity, or decide a partial order isn't worthwhile and drop the SKU entirely. Denials from the allowlist or velocity checks carry no computable alternative and are never retried.

### Human-in-the-loop approval

A purchase the policy engine allows, but that would bring either the vendor's or the global monthly spend to **90% or more** of its cap, is routed to a pending-approval queue instead of executing automatically. It requires a manual Approve/Reject action on the dashboard before an order is placed.

### Secondary reviewer

A separate Groq call reviews proposals the policy engine has already allowed, flagging any that look unusual against recent purchase history for that SKU (an outlier quantity, or a vendor that doesn't match how the SKU is normally ordered). It can only add friction — surfacing a flag for a human to weigh — never approve or override a policy block. If the reviewer call itself fails, that fails open as "nothing flagged" rather than blocking the cycle.

## Testing

```bash
npm test
```

Runs the Vitest suite — 15 tests across 4 files, covering the policy engine, the approval-tier gate, and retry eligibility.

The 90%-of-cap approval trigger is a live threshold that's hard to hit reliably on a single cold run against the seeded demo data. To force it for manual verification, temporarily lower `approvalThresholdRatio` in `src/lib/agent/mock-policy.ts`, then run a cycle.

## What's next

The current build uses the Razorpay Orders API to represent an approved purchase, which approximates a merchant-to-vendor disbursement rather than modeling it correctly — an Order is a payment collection object, not a payout. The next real step is integrating RazorpayX Route/Payouts so an approved purchase actually models money moving from merchant to vendor. Beyond that: real payment capture on the created orders (currently they're created but not captured), and per-category policy tiers so caps and approval thresholds can vary by SKU category rather than applying uniformly.

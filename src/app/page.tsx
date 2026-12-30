"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";

const STEPS = [
  "Agent proposes",
  "Policy gates",
  "Razorpay executes",
  "Ledger records",
];

const STEP_DETAIL = [
  "The LLM agent reads current stock levels and vendor data, reasons about what is running low, and proposes a concrete reorder — SKU, vendor, and amount.",
  "A separate, non-LLM policy engine runs deterministic checks: spend caps, the vendor allowlist, and a daily order limit. It returns allow or block, with a reason. Allowed purchases that are close to a monthly cap, or that a second AI reviewer flags as unusual, wait for a person to approve them.",
  "For approved purchases, StockGuard creates an order through the Razorpay Orders API in test mode, so no real money moves.",
  "Each proposal is saved to the audit ledger with its decision, reason, and any order ID. Approving or rejecting a pending purchase updates its entry, so each spend can be traced from proposal to order.",
];

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function usePrefersReducedMotion() {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(REDUCED_MOTION_QUERY);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false,
  );
}

function OpenDashboardButton() {
  return (
    <Link
      href="/dashboard"
      className="inline-flex items-center rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent/90"
    >
      Open Dashboard
    </Link>
  );
}

type SampleRow = {
  sku: string;
  amount: string;
  decision: "allowed" | "blocked";
  reason: string;
  order: string | null;
};

const SAMPLE_ROWS: SampleRow[] = [
  {
    sku: "SKU-1024",
    amount: "₹12,000",
    decision: "allowed",
    reason: "Within vendor, spending, and daily order limits.",
    order: "order_PkT2mX9aBcD1eF",
  },
  {
    sku: "SKU-2210",
    amount: "₹26,500",
    decision: "blocked",
    reason: "Exceeds the vendor’s ₹20,000 monthly cap.",
    order: null,
  },
  {
    sku: "SKU-0788",
    amount: "₹9,400",
    decision: "blocked",
    reason: "Vendor vendor-zeta is not on the approved allowlist.",
    order: null,
  },
];

function DecisionBadge({ decision }: { decision: "allowed" | "blocked" }) {
  const isAllowed = decision === "allowed";
  return (
    <span
      className={
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium " +
        (isAllowed
          ? "bg-success-bg text-success-text"
          : "bg-danger-bg text-danger-text")
      }
    >
      {isAllowed ? "Allowed" : "Blocked"}
    </span>
  );
}

function LedgerPreviewCard() {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium text-text-muted">
        Example ledger entries
      </span>
      <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
        <table className="min-w-full divide-y divide-border text-xs">
          <thead className="bg-[#F1F5F9]">
            <tr>
              <th className="px-3 py-2 text-left font-medium text-text-muted">SKU</th>
              <th className="px-3 py-2 text-left font-medium text-text-muted">Amount</th>
              <th className="px-3 py-2 text-left font-medium text-text-muted">Decision</th>
              <th className="px-3 py-2 text-left font-medium text-text-muted">Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {SAMPLE_ROWS.map((row) => (
              <tr key={row.sku} className="align-top text-text-primary">
                <td className="whitespace-nowrap px-3 py-2 font-medium">{row.sku}</td>
                <td className="whitespace-nowrap px-3 py-2">{row.amount}</td>
                <td className="whitespace-nowrap px-3 py-2">
                  <DecisionBadge decision={row.decision} />
                </td>
                <td className="px-3 py-2 leading-snug text-text-muted">
                  {row.reason}
                  {row.order && (
                    <span className="mt-0.5 block font-medium text-accent underline underline-offset-2">
                      {row.order}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FlowDiagram({ animate }: { animate: boolean }) {
  // When animating, start hidden and flip on the next frame so the staggered
  // CSS transitions run exactly once on load. Otherwise render fully shown.
  const [shown, setShown] = useState(!animate);

  useEffect(() => {
    if (!animate) return;
    const id = window.requestAnimationFrame(() => setShown(true));
    return () => window.cancelAnimationFrame(id);
  }, [animate]);

  return (
    <div className="flex flex-wrap items-stretch gap-2 sm:flex-nowrap">
      {STEPS.map((step, i) => (
        <div key={step} className="flex items-center gap-2">
          <div
            className="rounded-md border border-border bg-surface px-3 py-2 text-xs font-medium text-text-primary shadow-sm transition-all duration-500 ease-out"
            style={{
              opacity: shown ? 1 : 0,
              transform: shown ? "translateY(0)" : "translateY(8px)",
              transitionDelay: animate ? `${i * 175}ms` : "0ms",
            }}
          >
            {step}
          </div>
          {i < STEPS.length - 1 && (
            <span
              aria-hidden
              className="text-text-muted transition-opacity duration-500"
              style={{
                opacity: shown ? 1 : 0,
                transitionDelay: animate ? `${i * 175 + 90}ms` : "0ms",
              }}
            >
              →
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export default function Home() {
  const animate = !usePrefersReducedMotion();

  return (
    <div className="flex flex-1 flex-col bg-background px-6 py-16 sm:px-10">
      <main className="mx-auto flex w-full max-w-4xl flex-col gap-16">
        <section className="grid grid-cols-1 gap-10 lg:grid-cols-[1fr_minmax(0,26rem)] lg:items-start">
          <div className="flex flex-col items-start gap-5">
            <h1 className="font-display text-5xl font-bold tracking-tight text-text-primary">
              StockGuard
            </h1>
            <p className="font-display text-2xl font-semibold leading-snug tracking-tight">
              <span className="text-text-primary">
                Every reorder is proposed by an AI agent.
              </span>{" "}
              <span className="text-accent">
                A deterministic policy engine decides if it&rsquo;s allowed.
              </span>
            </p>
            <p className="text-sm leading-7 text-text-muted">
              An AI reorder agent for merchant inventory — purchases run through
              Razorpay in test mode, with a full audit trail of every decision.
            </p>
            <OpenDashboardButton />
          </div>
          <LedgerPreviewCard />
        </section>

        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-6 shadow-sm">
          <h2 className="font-display text-xl font-semibold text-text-primary">
            The problem
          </h2>
          <p className="text-sm leading-7 text-text-primary">
            Stockouts quietly cost merchants revenue every day a fast-moving SKU
            sits at zero. Business-to-business reordering is usually either fully
            manual — someone remembering to place the order — or automated with
            no real spending safeguards, so a bad signal can turn into a large
            unwanted purchase.{" "}
            <span className="text-text-muted">
              StockGuard keeps the reordering automatic while putting a hard,
              auditable limit on what the automation is allowed to spend.
            </span>
          </p>
        </section>

        <section className="flex flex-col gap-5">
          <h2 className="font-display text-xl font-semibold text-text-primary">
            How it works
          </h2>
          <FlowDiagram animate={animate} />
          <ol className="flex flex-col gap-4">
            {STEPS.map((step, i) => (
              <li key={step} className="flex flex-col gap-1">
                <span className="font-display text-sm font-semibold text-text-primary">
                  {step}
                </span>
                <span className="text-sm leading-7 text-text-muted">
                  {STEP_DETAIL[i]}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-6 shadow-sm">
          <h2 className="font-display text-xl font-semibold text-text-primary">
            Why the policy engine is deterministic
          </h2>
          <p className="text-sm leading-7 text-text-primary">
            The agent decides what to buy. A separate, non-LLM, unit-tested
            policy engine decides whether the purchase is allowed. These are
            deliberately two different systems: the same model that proposes a
            spend must never be the thing that approves it. The policy engine is
            plain, deterministic code with a test suite covering caps, the vendor
            allowlist, and daily order limits — given the same inputs it always
            returns the same decision, and that decision can be reviewed line by
            line. Letting a model sign off on its own spending is bad design, and
            StockGuard does not do it.
          </p>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="font-display text-xl font-semibold text-text-primary">
            Tech
          </h2>
          <p className="text-sm text-text-muted">
            Next.js &nbsp;·&nbsp; TypeScript &nbsp;·&nbsp; Razorpay (test mode)
            &nbsp;·&nbsp; Groq-hosted LLM agent &nbsp;·&nbsp; SQLite
          </p>
        </section>

        <section>
          <OpenDashboardButton />
        </section>
      </main>
    </div>
  );
}

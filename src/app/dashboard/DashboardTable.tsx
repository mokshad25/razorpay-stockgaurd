"use client";

import { useEffect, useState } from "react";
import type { AuditEntryRecord } from "@/lib/audit";

function formatPaise(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function DecisionBadge({ decision }: { decision: "allowed" | "blocked" | "pending_approval" }) {
  if (decision === "pending_approval") {
    return (
      <span className="inline-flex items-center rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-xs font-medium text-[#92400E]">
        Pending approval
      </span>
    );
  }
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

async function refetchEntries(): Promise<AuditEntryRecord[]> {
  const refreshed = await fetch("/api/audit-entries");
  if (!refreshed.ok) {
    throw new Error(`Failed to refresh ledger (status ${refreshed.status})`);
  }
  const data = (await refreshed.json()) as { entries: AuditEntryRecord[] };
  return data.entries;
}

export default function DashboardTable({ initialEntries }: { initialEntries: AuditEntryRecord[] }) {
  const [entries, setEntries] = useState(initialEntries);
  // A single shared guard for every action: while the agent cycle, a reset,
  // or an approve/reject resolution is in flight, `busyAction` is non-null
  // and every button (including per-row Approve/Reject) is disabled. It's
  // cleared once the request settles, success or failure.
  const [busyAction, setBusyAction] = useState<null | "cycle" | "reset" | "resolve">(null);
  const [error, setError] = useState<string | null>(null);
  const isBusy = busyAction !== null;

  // `initialEntries` came from the server-rendered page load, which can be
  // stale relative to the live ledger (e.g. a cached render on the /dashboard
  // route serving an older snapshot). A stale row's Approve/Reject buttons
  // would look clickable but silently fail — the entryId baked into that
  // snapshot may no longer exist or no longer be pending by the time the
  // user acts on it. Re-validate against the live ledger once on mount so
  // the displayed rows (and their ids) always match the server's current
  // state before the user can interact with them.
  useEffect(() => {
    let cancelled = false;
    refetchEntries()
      .then((fresh) => {
        if (!cancelled) setEntries(fresh);
      })
      .catch(() => {
        // Best-effort revalidation — if it fails, keep showing the
        // server-rendered snapshot rather than blanking the table.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function runCycle() {
    if (isBusy) return;
    setBusyAction("cycle");
    setError(null);
    try {
      const res = await fetch("/api/run-cycle", { method: "POST" });
      if (!res.ok) {
        let detail = `request failed with status ${res.status}`;
        try {
          const body = (await res.json()) as { error?: string };
          if (body?.error) detail = body.error;
        } catch {
          // Non-JSON error body — keep the status-based message.
        }
        throw new Error(`Agent cycle failed: ${detail}. Try again.`);
      }
      // The route doesn't return ledger rows directly, so re-fetch the
      // full ledger to pick up the newly recorded entries.
      setEntries(await refetchEntries());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  }

  async function resolveEntry(entryId: number, action: "approve" | "reject") {
    if (isBusy) return;
    setBusyAction("resolve");
    setError(null);
    try {
      const res = await fetch("/api/resolve-entry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entryId, action }),
      });
      if (!res.ok) {
        let detail = `request failed with status ${res.status}`;
        try {
          const body = (await res.json()) as { error?: string };
          if (body?.error) detail = body.error;
        } catch {
          // Non-JSON error body — keep the status-based message.
        }
        throw new Error(`Failed to ${action} entry: ${detail}. Try again.`);
      }
      setEntries(await refetchEntries());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  }

  async function resetDemoData() {
    if (isBusy) return;
    if (
      !window.confirm("Reset all demo data back to the baseline? This cannot be undone.")
    ) {
      return;
    }
    setBusyAction("reset");
    setError(null);
    try {
      const res = await fetch("/api/reset-db", { method: "POST" });
      if (!res.ok) {
        throw new Error(`Reset failed (status ${res.status}). Try again.`);
      }
      // Clear immediately, then refetch the fresh 2-row baseline.
      setEntries([]);
      setEntries(await refetchEntries());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-text-primary">
          StockGuard Audit Ledger
        </h1>
        <div className="flex items-center gap-3">
          <button
            onClick={resetDemoData}
            disabled={isBusy}
            className="inline-flex items-center gap-2 rounded-full border border-accent bg-surface px-4 py-2 text-sm font-medium text-accent transition-colors hover:bg-accent/5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "reset" && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
            )}
            {busyAction === "reset" ? "Resetting..." : "Reset Demo Data"}
          </button>
          <button
            onClick={runCycle}
            disabled={isBusy}
            className="inline-flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyAction === "cycle" && (
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
            )}
            {busyAction === "cycle" ? "Running..." : "Run agent cycle"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-danger-text/30 bg-danger-bg px-4 py-3 text-sm text-danger-text">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-border bg-surface shadow-sm">
        <table className="min-w-full divide-y divide-border text-sm">
          <thead className="bg-[#F1F5F9]">
            <tr>
              <th className="px-4 py-2.5 text-left font-medium text-text-muted">Timestamp</th>
              <th className="px-4 py-2.5 text-left font-medium text-text-muted">SKU</th>
              <th className="px-4 py-2.5 text-left font-medium text-text-muted">Vendor</th>
              <th className="px-4 py-2.5 text-left font-medium text-text-muted">Amount</th>
              <th className="px-4 py-2.5 text-left font-medium text-text-muted">Decision</th>
              <th className="px-4 py-2.5 text-left font-medium text-text-muted">Reason</th>
              <th className="px-4 py-2.5 text-left font-medium text-text-muted">Order</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {entries.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-text-muted">
                  No audit entries yet — run an agent cycle to populate the ledger.
                </td>
              </tr>
            )}
            {entries.map((entry) => (
              <tr key={entry.id} className="align-top text-text-primary transition-colors hover:bg-[#F8FAFC]">
                <td className="whitespace-nowrap px-4 py-2 text-text-muted">
                  {formatTimestamp(entry.timestamp)}
                </td>
                <td className="whitespace-nowrap px-4 py-2 font-medium">{entry.sku}</td>
                <td className="whitespace-nowrap px-4 py-2">{entry.vendorId}</td>
                <td className="whitespace-nowrap px-4 py-2">{formatPaise(entry.amountPaise)}</td>
                <td className="whitespace-nowrap px-4 py-2">
                  {entry.decision === "pending_approval" ? (
                    <div className="flex items-center gap-2">
                      <DecisionBadge decision={entry.decision} />
                      <button
                        onClick={() => resolveEntry(entry.id, "approve")}
                        disabled={isBusy}
                        className="rounded-full bg-success-bg px-2 py-0.5 text-xs font-medium text-success-text transition-colors hover:bg-success-bg/70 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Approve
                      </button>
                      <button
                        onClick={() => resolveEntry(entry.id, "reject")}
                        disabled={isBusy}
                        className="rounded-full bg-danger-bg px-2 py-0.5 text-xs font-medium text-danger-text transition-colors hover:bg-danger-bg/70 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Reject
                      </button>
                    </div>
                  ) : (
                    <DecisionBadge decision={entry.decision} />
                  )}
                </td>
                <td className="min-w-[16rem] max-w-md px-4 py-2 leading-snug text-text-muted">{entry.reason}</td>
                <td className="whitespace-nowrap px-4 py-2">
                  {entry.razorpayOrderId ? (
                    <a
                      href={`https://dashboard.razorpay.com/app/orders/${entry.razorpayOrderId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Requires being logged into the Razorpay dashboard to view"
                      className="text-accent underline underline-offset-2 hover:text-accent/80"
                    >
                      {entry.razorpayOrderId}
                    </a>
                  ) : (
                    <span className="text-text-muted/60">—</span>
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

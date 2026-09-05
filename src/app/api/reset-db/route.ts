import { NextResponse } from "next/server";
import { resetLedger } from "@/lib/audit";

/**
 * Resets the audit ledger back to its 2-row vendor-beta baseline, using the
 * same `resetLedger()` the `npm run reset-db` CLI calls.
 */
export async function POST() {
  resetLedger();
  return NextResponse.json({ ok: true });
}

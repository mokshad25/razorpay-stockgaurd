/**
 * Resets the audit ledger to its baseline state:
 *
 *   npm run reset-db
 *
 * Deletes data/audit.db (and its WAL sidecar files) if present, then re-runs
 * the exact seedIfEmpty() logic used on first server start — leaving only the
 * two vendor-beta baseline history rows (₹27,000 combined this month).
 *
 * The actual work lives in `resetLedger()` in src/lib/audit so the dashboard's
 * POST /api/reset-db route runs byte-for-byte the same reset.
 */
import { getAllEntries, resetLedger } from "../src/lib/audit";

function main() {
  resetLedger();

  const entries = getAllEntries();
  console.log(
    `Database reset. Seeded ${entries.length} baseline history entries for vendor-beta.`,
  );
}

main();

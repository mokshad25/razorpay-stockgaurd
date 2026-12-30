import Database from "better-sqlite3";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { PurchaseRecord } from "@/lib/policy";

const DB_PATH = resolve(process.cwd(), "data", "audit.db");

/**
 * Test-only override for where the ledger lives. `null` (the default) means
 * use the real `DB_PATH` on disk — real runtime behavior is unchanged. Tests
 * call `setAuditDbPathForTesting(":memory:")` to get an isolated instance
 * that never touches `data/audit.db`.
 */
let dbPathOverride: string | null = null;

export type AuditDecision = "allowed" | "blocked" | "pending_approval";

/** One row written to the audit ledger, one per evaluated proposal. */
export interface AuditEntry {
  timestamp: string;
  sku: string;
  quantity: number;
  vendorId: string;
  amountPaise: number;
  decision: AuditDecision;
  reason: string;
  razorpayOrderId: string | null;
  agentReasoning: string;
}

/** An `AuditEntry` as read back from the ledger, with its assigned row id. */
export interface AuditEntryRecord extends AuditEntry {
  id: number;
}

let db: Database.Database | null = null;

function getDb(): Database.Database {
  if (db) return db;

  const target = dbPathOverride ?? DB_PATH;

  if (target !== ":memory:") {
    const dir = dirname(target);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  db = new Database(target);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS audit_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      sku TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      vendorId TEXT NOT NULL,
      amountPaise INTEGER NOT NULL,
      decision TEXT NOT NULL CHECK (decision IN ('allowed', 'blocked', 'pending_approval')),
      reason TEXT NOT NULL,
      razorpayOrderId TEXT,
      agentReasoning TEXT NOT NULL
    )
  `);

  return db;
}

/** Writes one audit entry to the ledger. */
export function recordEntry(entry: AuditEntry): void {
  getDb()
    .prepare(
      `INSERT INTO audit_entries
        (timestamp, sku, quantity, vendorId, amountPaise, decision, reason, razorpayOrderId, agentReasoning)
       VALUES (@timestamp, @sku, @quantity, @vendorId, @amountPaise, @decision, @reason, @razorpayOrderId, @agentReasoning)`,
    )
    .run(entry);
}

/** Returns every audit entry, most recent first. */
export function getAllEntries(): AuditEntryRecord[] {
  return getDb()
    .prepare(`SELECT * FROM audit_entries ORDER BY id DESC`)
    .all() as AuditEntryRecord[];
}

/** Returns a single audit entry by id, or `undefined` if none exists. */
export function getEntryById(id: number): AuditEntryRecord | undefined {
  return getDb()
    .prepare(`SELECT * FROM audit_entries WHERE id = ?`)
    .get(id) as AuditEntryRecord | undefined;
}

/**
 * Updates the mutable fields of an existing audit entry — used by the
 * human-in-the-loop approve/reject flow to resolve a `pending_approval`
 * entry. Returns the updated row, or `undefined` if no entry with that id
 * exists.
 */
export function updateEntry(
  id: number,
  updates: Pick<AuditEntry, "decision" | "razorpayOrderId" | "agentReasoning"> &
    Partial<Pick<AuditEntry, "timestamp">>,
): AuditEntryRecord | undefined {
  getDb()
    .prepare(
      `UPDATE audit_entries
       SET decision = @decision, razorpayOrderId = @razorpayOrderId, agentReasoning = @agentReasoning,
           timestamp = COALESCE(@timestamp, timestamp)
       WHERE id = @id`,
    )
    .run({ timestamp: null, ...updates, id });

  return getEntryById(id);
}

/**
 * Reads committed spend back out as `PurchaseRecord[]`, for feeding into the
 * policy engine's `evaluatePurchase`. Pending approvals count as well as
 * allowed purchases: they reserve their spend until a human resolves them, so
 * later cycles can't use up the budget they are waiting on.
 *
 * Pass `excludeId` when re-checking a pending entry, so it isn't counted
 * against itself.
 */
export function getHistory({ excludeId }: { excludeId?: number } = {}): PurchaseRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM audit_entries
       WHERE decision IN ('allowed', 'pending_approval') AND id IS NOT ?
       ORDER BY id ASC`,
    )
    .all(excludeId ?? null) as AuditEntryRecord[];

  return rows.map(
    (row): PurchaseRecord => ({
      sku: row.sku,
      vendorId: row.vendorId,
      quantity: row.quantity,
      unitCostPaise: row.amountPaise / row.quantity,
      timestamp: row.timestamp,
      totalPaise: row.amountPaise,
      allowed: true,
    }),
  );
}

/**
 * On first-ever run (the table has zero rows), seeds two allowed
 * vendor-beta purchase records dated earlier this month, totaling
 * 2,700,000 paise combined — so the vendor-beta cap scenario still works
 * against a fresh ledger. Runs only once; safe to call on every startup.
 */
export function seedIfEmpty(): void {
  const database = getDb();
  const { count } = database.prepare(`SELECT COUNT(*) AS count FROM audit_entries`).get() as {
    count: number;
  };
  if (count > 0) return;

  const now = new Date();
  const earlierThisMonth = (day: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, 9, 0, 0)).toISOString();

  const seedEntries: AuditEntry[] = [
    {
      timestamp: earlierThisMonth(3),
      sku: "Wireless Mouse",
      quantity: 25,
      vendorId: "vendor-beta",
      amountPaise: 1500000,
      decision: "allowed",
      reason: "Seeded history entry.",
      razorpayOrderId: null,
      agentReasoning: "Seeded history entry.",
    },
    {
      timestamp: earlierThisMonth(12),
      sku: "Wireless Mouse",
      quantity: 20,
      vendorId: "vendor-beta",
      amountPaise: 1200000,
      decision: "allowed",
      reason: "Seeded history entry.",
      razorpayOrderId: null,
      agentReasoning: "Seeded history entry.",
    },
  ];

  for (const entry of seedEntries) {
    recordEntry(entry);
  }
}

/**
 * Resets the audit ledger to its baseline: closes any open connection,
 * deletes the SQLite file (and its WAL sidecars), then re-runs the exact
 * `seedIfEmpty()` first-start logic — leaving only the two vendor-beta
 * baseline history rows. Shared by the `npm run reset-db` CLI script and the
 * POST /api/reset-db route.
 */
export function resetLedger(): void {
  const target = dbPathOverride ?? DB_PATH;

  if (db) {
    db.close();
    db = null;
  }

  if (target !== ":memory:") {
    for (const suffix of ["", "-wal", "-shm"]) {
      const path = `${target}${suffix}`;
      if (existsSync(path)) {
        rmSync(path);
      }
    }
  }

  seedIfEmpty();
}

/**
 * Test-only: repoint the ledger at a different SQLite path/instance (e.g.
 * `":memory:"`), closing any currently-open connection so the next call
 * opens the new target. Pass `null` to restore the real on-disk database.
 * Not used in normal runtime.
 */
export function setAuditDbPathForTesting(path: string | null): void {
  if (db) {
    db.close();
    db = null;
  }
  dbPathOverride = path;
}

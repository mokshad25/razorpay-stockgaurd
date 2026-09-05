import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getAllEntries, seedIfEmpty, setAuditDbPathForTesting } from "./index";

// Point the ledger at a throwaway in-memory SQLite instance before each test
// so nothing here touches the real data/audit.db file. Each call swaps in a
// fresh empty database.
beforeEach(() => {
  setAuditDbPathForTesting(":memory:");
});

afterAll(() => {
  setAuditDbPathForTesting(null);
});

describe("seedIfEmpty", () => {
  it("is idempotent — calling it twice still leaves exactly 2 baseline rows", () => {
    seedIfEmpty();
    seedIfEmpty();

    expect(getAllEntries()).toHaveLength(2);
  });
});

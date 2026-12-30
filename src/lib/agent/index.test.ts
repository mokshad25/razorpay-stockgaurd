import { beforeEach, describe, expect, it, vi } from "vitest";
import { runAgentCycle, runRetryCycle } from "./index";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("groq-sdk", () => ({
  default: class {
    chat = { completions: { create } };
  },
}));

const inventory = [
  { sku: "Mouse", stock: 1, threshold: 10, vendor: "vendor-alpha", unitCostPaise: 60_000 },
];

function modelReturns(proposals: unknown[]) {
  create.mockResolvedValue({
    choices: [
      {
        message: {
          tool_calls: [
            {
              type: "function",
              function: { name: "proposeReorders", arguments: JSON.stringify({ proposals }) },
            },
          ],
        },
      },
    ],
  });
}

const entry = { sku: "Mouse", quantity: 5, vendorId: "vendor-alpha", reasoning: "low" };

beforeEach(() => {
  create.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("runAgentCycle", () => {
  it("uses the inventory price even if the model returns a different one", async () => {
    modelReturns([{ ...entry, unitCostPaise: 1 }]);
    const [proposal] = await runAgentCycle(inventory);
    expect(proposal.unitCostPaise).toBe(60_000);
  });

  it("skips SKUs that are not in the inventory", async () => {
    modelReturns([{ ...entry, sku: "Yacht" }, entry]);
    expect((await runAgentCycle(inventory)).map((p) => p.sku)).toEqual(["Mouse"]);
  });

  it.each([0, -5, 2.5, "5", null])("skips a proposal with quantity %s", async (quantity) => {
    modelReturns([{ ...entry, quantity }]);
    expect(await runAgentCycle(inventory)).toEqual([]);
  });
});

describe("runRetryCycle", () => {
  it.each([0, -5, 2.5])("ignores a retry with quantity %s", async (quantity) => {
    modelReturns([{ ...entry, quantity }]);
    const denial = {
      sku: "Mouse",
      requestedQuantity: 12,
      vendorId: "vendor-alpha",
      unitCostPaise: 60_000,
      blockReason: "over cap",
      maxApprovedQuantity: 5,
    };
    expect(await runRetryCycle([denial])).toEqual([]);
  });
});

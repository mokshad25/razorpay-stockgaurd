import Groq from "groq-sdk";
import { evaluatePurchase } from "@/lib/policy";
import type { PolicyDecision, PurchaseProposal, PurchaseRecord } from "@/lib/policy";
import { AgentError } from "./errors";
import { mockHistory, mockPolicy } from "./mock-policy";
import type { InventoryItem } from "./mock-inventory";

export type { InventoryItem } from "./mock-inventory";
export { AgentError } from "./errors";

/** One reorder proposed by the agent, evaluated against merchant policy. */
export interface AgentProposal {
  sku: string;
  quantity: number;
  vendorId: string;
  unitCostPaise: number;
  reasoning: string;
  decision: PolicyDecision;
}

const SYSTEM_PROMPT = `You are StockGuard's reorder-planning agent for a merchant's inventory.
You're given the current state of the inventory: each SKU's current stock
level, its reorder threshold, its preferred vendor, and unit cost.

Your job: identify which SKUs need reordering because stock is at or below
the threshold, and propose a reorder for each one using the proposeReorder
tool.

For each SKU that needs reordering: choose a sensible quantity that brings
stock comfortably above the threshold — you're replenishing, not
stockpiling. Use the SKU's preferred vendor. Always include a reasoning
string explaining, in one or two sentences, why this SKU needs reordering
and why you chose this quantity, referencing the actual stock level and
threshold.

Do not propose a reorder for SKUs that are already above threshold — only
act where there's a genuine, explainable need.

You do not have access to any budget, spending limits, or vendor approval
rules, and that's intentional. Your job is to make the best inventory call
from stock data alone. A separate system will check every proposal you
make against the merchant's policies before anything is purchased, and
some proposals may be reduced or rejected. Propose what the inventory
genuinely needs — not what you guess will be approved.`;

const proposeReordersTool: Groq.Chat.Completions.ChatCompletionTool = {
  type: "function",
  function: {
    name: "proposeReorders",
    description: "Propose reorders for every SKU that needs restocking, in one call",
    parameters: {
      type: "object",
      properties: {
        proposals: {
          type: "array",
          items: {
            type: "object",
            properties: {
              sku: { type: "string" },
              quantity: { type: "integer" },
              vendorId: { type: "string" },
              reasoning: { type: "string" },
            },
            required: ["sku", "quantity", "vendorId", "reasoning"],
          },
        },
      },
      required: ["proposals"],
    },
  },
};

interface RawProposal {
  sku: string;
  quantity: number;
  vendorId: string;
  reasoning: string;
}

/** Quantities come from the model, so only positive whole numbers are usable. */
function isValidQuantity(quantity: unknown): quantity is number {
  return Number.isSafeInteger(quantity) && (quantity as number) > 0;
}

function isRawProposal(input: unknown): input is RawProposal {
  if (typeof input !== "object" || input === null) return false;
  const p = input as Record<string, unknown>;
  return (
    typeof p.sku === "string" &&
    isValidQuantity(p.quantity) &&
    typeof p.vendorId === "string" &&
    typeof p.reasoning === "string"
  );
}

/**
 * Makes the batched `proposeReorders` model call. Any failure from the Groq
 * SDK (network error, rate limit, outage, bad credentials) is caught and
 * re-thrown as an `AgentError` so it never surfaces as a raw stack trace.
 */
async function requestReorderProposals(
  groq: Groq,
  messages: Groq.Chat.Completions.ChatCompletionMessageParam[],
): Promise<Groq.Chat.Completions.ChatCompletion> {
  try {
    return await groq.chat.completions.create({
      model: "openai/gpt-oss-120b",
      messages,
      tools: [proposeReordersTool],
      tool_choice: "auto",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new AgentError(`Reorder agent is temporarily unavailable: ${message}`, {
      cause: err,
    });
  }
}

/**
 * Pulls the raw proposal entries out of a completion's `proposeReorders`
 * tool call(s). Hardened against a flaky model:
 *   - no tool call at all  -> `[]` ("the agent proposed nothing this cycle",
 *     a valid non-error outcome)
 *   - a tool call whose `arguments` aren't valid JSON -> that call's payload
 *     is skipped with a console warning; the rest of the batch still parses
 * Per-entry shape validation is left to the caller.
 */
function collectProposalEntries(
  response: Groq.Chat.Completions.ChatCompletion,
): unknown[] {
  const toolCalls = response.choices[0]?.message?.tool_calls ?? [];

  const entries: unknown[] = [];
  for (const toolCall of toolCalls) {
    if (
      toolCall.type !== "function" ||
      toolCall.function.name !== "proposeReorders"
    ) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(toolCall.function.arguments);
    } catch (err) {
      console.warn(
        `[agent] Skipping a proposeReorders tool call with unparseable JSON ` +
          `arguments (${err instanceof Error ? err.message : String(err)}): ` +
          toolCall.function.arguments,
      );
      continue;
    }

    const proposals =
      typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>).proposals
        : undefined;
    if (Array.isArray(proposals)) {
      entries.push(...proposals);
    }
  }

  return entries;
}

/**
 * Runs one reorder-planning cycle: sends the current inventory to the
 * model, collects the single `proposeReorders` tool call it makes, and
 * returns each proposal alongside the policy engine's decision on it.
 *
 * Unit prices are looked up from `inventory`, never taken from the model:
 * every spending check depends on them. Proposals for SKUs that aren't in
 * the inventory have no trusted price and are skipped.
 */
export async function runAgentCycle(inventory: InventoryItem[]): Promise<AgentProposal[]> {
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

  const response = await requestReorderProposals(groq, [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content:
        `Here is the current inventory state:\n\n${JSON.stringify(inventory, null, 2)}\n\n` +
        `Review every SKU and return ALL reorders that are needed in a single call ` +
        `to proposeReorders — do not call the tool more than once, put every ` +
        `proposal in the proposals array.`,
    },
  ]);

  const unitCostBySku = new Map(inventory.map((item) => [item.sku, item.unitCostPaise]));
  const pricedProposals: (RawProposal & { unitCostPaise: number })[] = [];
  for (const candidate of collectProposalEntries(response)) {
    if (!isRawProposal(candidate)) {
      console.warn(
        `[agent] Skipping a malformed proposal entry: ${JSON.stringify(candidate)}`,
      );
      continue;
    }
    const unitCostPaise = unitCostBySku.get(candidate.sku);
    if (unitCostPaise === undefined) {
      console.warn(`[agent] Skipping a proposal for unknown SKU "${candidate.sku}"`);
      continue;
    }
    pricedProposals.push({
      sku: candidate.sku,
      quantity: candidate.quantity,
      vendorId: candidate.vendorId,
      reasoning: candidate.reasoning,
      unitCostPaise,
    });
  }

  const timestamp = new Date().toISOString();

  return pricedProposals.map((raw): AgentProposal => {
    const proposal: PurchaseProposal = {
      sku: raw.sku,
      vendorId: raw.vendorId,
      quantity: raw.quantity,
      unitCostPaise: raw.unitCostPaise,
      timestamp,
    };
    const decision = evaluatePurchase(proposal, mockPolicy, mockHistory);
    return { ...raw, decision };
  });
}

/**
 * A proposal the primary pass made that the policy engine denied *with* a
 * computed maximum approvable quantity (a cap was the binding constraint).
 * Allowlist and velocity denials are not retry-eligible and never appear here.
 */
export interface RetryEligibleDenial {
  sku: string;
  /** Quantity the primary pass asked for. */
  requestedQuantity: number;
  vendorId: string;
  unitCostPaise: number;
  /** The exact policy-engine block reason from the primary pass. */
  blockReason: string;
  /** `suggestedAlternative.quantity` from the primary decision. */
  maxApprovedQuantity: number;
}

/** The model's retry decision for a single previously blocked SKU. */
export interface RetryProposal {
  sku: string;
  quantity: number;
  reasoning: string;
}

function isRetryProposal(input: unknown): input is RetryProposal {
  if (typeof input !== "object" || input === null) return false;
  const p = input as Record<string, unknown>;
  return (
    typeof p.sku === "string" &&
    isValidQuantity(p.quantity) &&
    typeof p.reasoning === "string"
  );
}

/** Renders one blocked proposal as a bullet for the retry system prompt. */
function formatDenialForPrompt(denial: RetryEligibleDenial): string {
  return (
    `- SKU: ${denial.sku}\n` +
    `  Originally requested quantity: ${denial.requestedQuantity}\n` +
    `  Vendor: ${denial.vendorId}\n` +
    `  Block reason: ${denial.blockReason}\n` +
    `  Maximum quantity that would be approved: ${denial.maxApprovedQuantity}`
  );
}

/**
 * Second-pass retry. Given the primary pass's cap-denied proposals, makes
 * exactly ONE additional batched model call (same `proposeReorders` tool
 * schema) asking the model to either retry each SKU at a reduced quantity
 * or drop it. Returns one entry per SKU the model chose to retry; SKUs the
 * model omitted (or returned at zero/negative quantity) are simply absent
 * from the result.
 *
 * Does not touch the primary agent's system prompt — this uses its own.
 */
export async function runRetryCycle(
  denials: RetryEligibleDenial[],
): Promise<RetryProposal[]> {
  if (denials.length === 0) return [];

  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

  const retrySystemPrompt =
    `You proposed the following purchases, but they were blocked by the\n` +
    `merchant's policy engine:\n\n` +
    `${denials.map(formatDenialForPrompt).join("\n\n")}\n\n` +
    `For each of these, decide whether to retry with a reduced quantity (at or\n` +
    `below the maximum given), or to propose nothing further this cycle if a\n` +
    `reduced order isn't worthwhile — a partial reorder is not automatically\n` +
    `better than none. Use the proposeReorders tool: include an entry only for\n` +
    `SKUs you choose to retry. Omit any SKU you choose not to retry entirely —\n` +
    `do not include zero-quantity entries. Always include a reasoning string\n` +
    `explaining your decision, including why a reduced order is or isn't worth\n` +
    `making.`;

  const response = await requestReorderProposals(groq, [
    { role: "system", content: retrySystemPrompt },
    {
      role: "user",
      content:
        `Return your retry decisions in a single call to proposeReorders. ` +
        `Include only the SKUs you choose to retry, each with a quantity at ` +
        `or below its stated maximum.`,
    },
  ]);

  const eligibleSkus = new Set(denials.map((d) => d.sku));
  const retries: RetryProposal[] = [];

  for (const candidate of collectProposalEntries(response)) {
    if (!isRetryProposal(candidate)) {
      console.warn(
        `[agent] Skipping a malformed retry proposal entry: ${JSON.stringify(candidate)}`,
      );
      continue;
    }
    // Only SKUs from the retry-eligible set; ignore anything else the
    // model invents.
    if (!eligibleSkus.has(candidate.sku)) continue;
    if (retries.some((r) => r.sku === candidate.sku)) continue;
    retries.push({
      sku: candidate.sku,
      quantity: candidate.quantity,
      reasoning: candidate.reasoning,
    });
  }

  return retries;
}

// --- Secondary reviewer agent ---------------------------------------------
//
// Reviews proposals the policy engine already marked allowed and flags any
// that look unusual compared to recent purchase history for the same SKU,
// for a human to take a second look at. Never approves or blocks anything
// itself — it's a signal for the human-in-the-loop approval tier, not a
// gate. Only ever called with allowed proposals; there's nothing to review
// on a blocked one.

const REVIEWER_SYSTEM_PROMPT = `You are a secondary reviewer for already-approved purchase proposals.
You do not approve or block anything — you only flag proposals that
look unusual compared to recent purchase history for the same SKU,
for a human to take a second look at. Flag a proposal if its quantity
is far outside the pattern of past quantities for that SKU, or if it
uses a vendor that doesn't match how that SKU has typically been
ordered. If nothing looks unusual, do not flag it. Be conservative —
only flag genuinely unusual cases, not every purchase.`;

const flagReviewTool: Groq.Chat.Completions.ChatCompletionTool = {
  type: "function",
  function: {
    name: "flagReview",
    description: "Flag any proposals that look unusual compared to purchase history, in one call",
    parameters: {
      type: "object",
      properties: {
        flags: {
          type: "array",
          items: {
            type: "object",
            properties: {
              sku: { type: "string" },
              flagged: { type: "boolean" },
              flagReason: { type: ["string", "null"] },
            },
            required: ["sku", "flagged", "flagReason"],
          },
        },
      },
      required: ["flags"],
    },
  },
};

/** One reviewer verdict for a single previously-allowed proposal. */
export interface ReviewFlag {
  sku: string;
  flagged: boolean;
  flagReason: string | null;
}

function isRawReviewFlag(input: unknown): input is ReviewFlag {
  if (typeof input !== "object" || input === null) return false;
  const f = input as Record<string, unknown>;
  return (
    typeof f.sku === "string" &&
    typeof f.flagged === "boolean" &&
    (typeof f.flagReason === "string" || f.flagReason === null)
  );
}

/** Renders one proposal plus its same-SKU purchase history for the reviewer prompt. */
function formatProposalForReview(
  proposal: AgentProposal & { decision: PolicyDecision },
  history: PurchaseRecord[],
): string {
  const pastForSku = history.filter((record) => record.sku === proposal.sku);
  const historyLines =
    pastForSku.length > 0
      ? pastForSku
          .map(
            (record) =>
              `    - quantity ${record.quantity} from vendor "${record.vendorId}" on ${record.timestamp}`,
          )
          .join("\n")
      : "    (no past history for this SKU)";

  return (
    `- SKU: ${proposal.sku}\n` +
    `  Proposed quantity: ${proposal.quantity}\n` +
    `  Proposed vendor: ${proposal.vendorId}\n` +
    `  Past history for this SKU:\n${historyLines}`
  );
}

/**
 * Secondary reviewer pass. Given proposals the policy engine has already
 * marked allowed, makes exactly ONE batched Groq call asking the model to
 * flag any that look unusual compared to recent purchase history for the
 * same SKU. Returns one verdict per input proposal, in the same order.
 *
 * Fails open: unlike `requestReorderProposals`, a Groq SDK failure here is
 * caught and logged as a warning rather than thrown as an `AgentError` —
 * the reviewer is a nice-to-have signal, not a critical path, so an outage
 * here should never block the whole cycle. A failure (or a response with no
 * usable tool call) is treated as "nothing flagged".
 */
export async function reviewProposals(
  allowedProposals: (AgentProposal & { decision: PolicyDecision })[],
  history: PurchaseRecord[],
): Promise<ReviewFlag[]> {
  if (allowedProposals.length === 0) return [];

  const nothingFlagged = (): ReviewFlag[] =>
    allowedProposals.map((p) => ({ sku: p.sku, flagged: false, flagReason: null }));

  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

  const userContent =
    `Here are the already-approved purchase proposals to review, each with ` +
    `its recent purchase history for the same SKU:\n\n` +
    `${allowedProposals.map((p) => formatProposalForReview(p, history)).join("\n\n")}\n\n` +
    `Return your review in a single call to flagReview — one entry per ` +
    `proposal above, in the same order, using its exact SKU.`;

  let response: Groq.Chat.Completions.ChatCompletion;
  try {
    response = await groq.chat.completions.create({
      model: "openai/gpt-oss-120b",
      messages: [
        { role: "system", content: REVIEWER_SYSTEM_PROMPT },
        { role: "user", content: userContent },
      ],
      tools: [flagReviewTool],
      tool_choice: "auto",
    });
  } catch (err) {
    console.warn(
      `[agent] Reviewer call failed, treating as nothing flagged: ` +
        `${err instanceof Error ? err.message : String(err)}`,
    );
    return nothingFlagged();
  }

  const toolCalls = response.choices[0]?.message?.tool_calls ?? [];
  const flagsBySku = new Map<string, ReviewFlag>();

  for (const toolCall of toolCalls) {
    if (toolCall.type !== "function" || toolCall.function.name !== "flagReview") {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(toolCall.function.arguments);
    } catch (err) {
      console.warn(
        `[agent] Skipping a flagReview tool call with unparseable JSON arguments ` +
          `(${err instanceof Error ? err.message : String(err)}): ${toolCall.function.arguments}`,
      );
      continue;
    }

    const flags =
      typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>).flags
        : undefined;
    if (!Array.isArray(flags)) continue;

    for (const candidate of flags) {
      if (!isRawReviewFlag(candidate)) {
        console.warn(`[agent] Skipping a malformed review flag entry: ${JSON.stringify(candidate)}`);
        continue;
      }
      flagsBySku.set(candidate.sku, candidate);
    }
  }

  return allowedProposals.map(
    (p) => flagsBySku.get(p.sku) ?? { sku: p.sku, flagged: false, flagReason: null },
  );
}

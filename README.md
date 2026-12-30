<div align="center">

# StockGuard

**An AI agent that reorders inventory, with a policy engine that controls what it can spend.**

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?logo=tailwindcss&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)
![Razorpay](https://img.shields.io/badge/Razorpay-test_mode-0C2451?logo=razorpay&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-green)

[How it works](#how-it-works) · [Features](#features) · [Quick start](#quick-start) · [Design decisions](#design-decisions) · [Limitations](#limitations-and-next-steps)

</div>

![StockGuard dashboard showing allowed and blocked purchases with reasons and Razorpay order IDs](docs/images/dashboard.png)

## The problem

Merchants lose sales when stock runs out. Reordering by hand is easy to forget, and fully automated reordering can turn one bad signal into a large, unwanted purchase.

StockGuard automates the reordering and limits the spending. An LLM agent proposes what to buy, and separate, deterministic code decides whether the purchase is allowed. **The model never approves its own spending.**

StockGuard was built for a buildathon's Open Track. It runs on sample inventory and Razorpay test mode, so no real money moves.

## How it works

```mermaid
flowchart TD
    A[Inventory snapshot] --> B[AI agent proposes reorders]
    B --> C{Policy engine}
    C -->|Over a spending cap| D[Agent gets one chance<br/>to reduce the quantity]
    D -->|Smaller quantity| C
    D -->|Drops the item| X[Blocked]
    C -->|Vendor or daily limit,<br/>or over a cap again| X
    C -->|Allowed| F{Reaches 90%<br/>of a monthly cap?}
    F -->|Yes| H[Human approves or rejects]
    F -->|No| G{AI reviewer:<br/>looks unusual?}
    G -->|Flagged| H
    G -->|Looks normal| O[Razorpay test order]
    H -->|Approve, if policy<br/>still allows it| O
    H -->|Reject| X
    O --> L[(Audit ledger)]
    X --> L
```

The policy engine runs four checks in order and stops at the first failure:

| # | Check | Demo limit | If it fails |
|---|---|---|---|
| 1 | Vendor is on the allowlist | 3 approved vendors | Blocked |
| 2 | Vendor's monthly cap | ₹30,000 to ₹50,000 per vendor | Blocked, with the largest quantity that would fit |
| 3 | Global monthly cap | ₹1,50,000 | Blocked, with the largest quantity that would fit |
| 4 | Daily order limit | 5 orders per day | Blocked |

## Features

- **AI reorder agent.** Reads stock levels and thresholds, then proposes a quantity and a reason for each low item through structured tool calls.
- **Deterministic policy engine.** Pure, unit-tested TypeScript that returns the same decision for the same inputs, always with a readable reason.
- **Human approval.** Proposals that reach 90% of a monthly cap wait for someone to approve or reject them on the dashboard. Policy is checked again on approval, so a person can't push spending over a limit.
- **AI reviewer.** A second model call compares allowed proposals with past purchases and flags unusual ones for a human. It cannot approve anything or override a block.
- **One bounded retry.** When a cap blocks a purchase, the agent can request a smaller quantity or drop the item. The smaller request goes through every check again, including human approval and the AI reviewer.
- **Razorpay integration.** Allowed purchases create orders through the Razorpay Orders API. The client refuses any key that isn't a test key.
- **Audit ledger.** Each decision is saved in SQLite with its reason, the agent's reasoning, and the order ID if there is one.

## Quick start

You need Node.js 22 or later, [Razorpay test API keys](https://dashboard.razorpay.com/app/keys), and a [Groq API key](https://console.groq.com/keys).

```bash
git clone https://github.com/mokshad25/razorpay-stockgaurd.git
cd razorpay-stockgaurd
npm install
cp .env.local.example .env.local
```

Set these values in `.env.local`:

| Variable | Value |
|---|---|
| `RAZORPAY_KEY_ID` | Test key ID, starting with `rzp_test_` |
| `RAZORPAY_KEY_SECRET` | Test key secret |
| `GROQ_API_KEY` | Groq API key |

Then start the app:

```bash
npm run dev
```

### Try the demo

1. Open [localhost:3000/dashboard](http://localhost:3000/dashboard).
2. Click **Run agent cycle**. You should see a mix of allowed and blocked purchases, each with a reason.
3. Click **Reset Demo Data** to return to the starting data.

Results vary between runs because the agent chooses the quantities. To see the approval step more reliably, temporarily lower `approvalThresholdRatio` in `src/lib/agent/mock-policy.ts`.

### Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm test` | Run the 32 Vitest tests |
| `npm run lint` | Run ESLint |
| `npm run reset-db` | Reset the audit ledger |

The tests cover the policy checks, the approval and retry flows, validation of model output, and ledger seeding. The model and Razorpay are mocked, so no API keys are needed.

## Tech stack

| Area | Technology |
|---|---|
| App and API | Next.js 16 (App Router), React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| AI | `openai/gpt-oss-120b` hosted on Groq, with tool calling |
| Payments | Razorpay Orders API, test mode |
| Storage | SQLite through `better-sqlite3` |
| Testing | Vitest |

## Design decisions

**Rules, not a model, control spending.** Limits need to be predictable and testable, so they live in plain code. The agent isn't told about budgets; it proposes what the inventory needs.

**Purchases in one cycle see each other.** Proposals are checked one at a time, and each allowed one reserves its spend. Several small orders can't each pass and then exceed a cap together.

**Pending purchases reserve their budget.** A purchase waiting for approval counts toward the caps and daily limit, so later cycles can't spend the same money.

**Model output isn't trusted.** Prices come from the inventory, not the model. Unknown items and quantities that aren't positive whole numbers are skipped.

**Failures are handled by how much they matter.**

| Failure | Response |
|---|---|
| Reorder agent is unavailable | The API returns a clear 503 error |
| AI reviewer is unavailable | The cycle continues without flags, because policy checks have already passed |
| Razorpay order fails during a cycle | Recorded as blocked, its reserved spend is released, and the cycle continues |
| Model returns malformed output | Bad entries are skipped and valid ones continue |

## Project structure

```text
src/
├── app/
│   ├── page.tsx         Landing page
│   ├── dashboard/       Audit ledger and approval controls
│   └── api/             Run cycle, resolve approval, list entries, reset
└── lib/
    ├── agent/           Reorder agent, retry, reviewer, sample data
    ├── policy/          Policy engine, approval and retry rules, tests
    ├── razorpay/        Test-mode client and typed errors
    └── audit/           SQLite ledger
scripts/                 Command-line helpers
```

## Limitations and next steps

StockGuard is a working prototype, not a production system.

- **Simultaneous requests:** nothing locks the ledger, so two cycles or approvals sent at the same moment could both place orders.
- **No authentication:** anyone who can reach the app can run cycles, approve purchases, or reset the ledger.
- **Payouts:** a Razorpay Order collects a payment. Paying vendors would need RazorpayX Payouts.
- **Sample data:** inventory and policy are hardcoded. A real version would connect to an inventory system and support limits per category.

## License

[MIT](LICENSE)

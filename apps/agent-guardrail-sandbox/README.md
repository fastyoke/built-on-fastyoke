# Agent Guardrail Sandbox

**Hero primitive:** the FSM as a guardrail for an autonomous AI agent — illegal
jumps refused, guard-gated payouts, and idempotent retries.

An LLM agent should not execute business-critical mutations directly. Here it can
only **propose** transitions on a refund claim; the FastYoke engine accepts or
refuses each one, and the agent reads the refusal back into its plan. A CRUD
`PATCH /refunds/:id { status: "refund_issued" }` would accept anything; the
`refund_core` workflow will not.

```mermaid
stateDiagram-v2
    [*] --> requested
    requested --> return_label_issued : issue_return_label
    requested --> rejected : reject_claim
    return_label_issued --> item_inspected : verify_return
    return_label_issued --> rejected : reject_damaged_return
    item_inspected --> refund_issued : disburse_refund [amount ≤ 500]
    item_inspected --> rejected : reject_post_inspection
    refund_issued --> [*]
    rejected --> [*]
```

## Run

From the repo root (no UI — the demo is a terminal script):

```bash
pnpm backend:up && pnpm provision
pnpm --filter @gallery/agent-guardrail-sandbox demo
```

The script creates two fresh claims and exits non-zero if any guardrail check
fails, so it doubles as a smoke test:

1. **Hallucinated shortcut** — `disburse_refund` straight from `requested` is
   refused with **409** (`… is not a valid transition from state 'requested'`).
2. **Self-correction** — the agent plans the shortest legal path from the
   workflow the backend holds (`GET /schemas`), not from a hard-coded list, and
   walks it to `refund_issued`.
3. **Retry safety** — it re-sends the last call with the same `client_key`, as
   after a timeout. The engine replays the original result and appends **no**
   new `event_log` row, so there is no second payout.
4. **Policy guard** — a $2,400 claim reaches `item_inspected`, but
   `disburse_refund` is guarded by JSONLogic (`amount <= 500`) and refused with
   **422**. The agent drops that edge, finds the refund unreachable, and falls
   back to its second goal, `rejected`.

## How the engine answers a proposal

| Status | Meaning | What the agent does |
|--------|---------|---------------------|
| 200 | committed (or replayed for a reused key) | advance |
| 409 | event is not an edge out of the current state, or the claim moved | re-read the claim, re-plan from its state |
| 400 | the workflow has no such event, or `client_key` is missing | fix the call; re-plan from the workflow |
| 422 | the edge's guard refused this record | block the edge, re-plan |
| 409 (`idempotency key …`) | the `client_key` was already used for a different request | stop — use a new key per intent |

Both kinds of 409 carry an `error` message, and `classify()` in `src/guardrail.ts`
tells them apart by it. FastYoke before 3.93.0 answered 400, not 409, for a step
that isn't legal from the current state; the agent handles either.

Send the key in the `X-Idempotency-Key` header as well as `client_key`, as
`propose()` does. The header replays the first response on every FastYoke
version; some versions answer 409 to a retry that has only `client_key` once the
claim has moved on.

Idempotency is declared in the workflow
(`"idempotency": { "parts": ["job", "event", "client_key"] }`), so the engine
refuses any transition on `refund_core` that has no `client_key` (400). The agent
sends the same key as the `X-Idempotency-Key` header, which replays the first
response to any retry within 24 hours. Use one key per logical intent and reuse it
only for retries of that intent. Requires a backend with declared idempotency
(FastYoke 3.91.0 or later).

## Files

- `src/guardrail.ts` — job API client, outcome classifier, path planner.
- `src/agent.ts` — the scripted agent loop. Swap its planner for an LLM tool
  call; keep `propose()` as the only write path.
- `llms.txt`, `.cursorrules` — rules for coding agents extending this example.
- Workflow, seed and spec: [`fixtures/agent-guardrail-sandbox/`](../../fixtures/agent-guardrail-sandbox).

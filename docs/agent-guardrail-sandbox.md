# How Agent Guardrail Sandbox was built

1. **Declarative spec** — `fixtures/agent-guardrail-sandbox/agent-guardrail-sandbox.fy-app.json`:
   a `RefundClaim` entity and a five-state refund FSM with two terminal states
   (`refund_issued`, `rejected`). Rejection is a real business outcome at each
   step; there is no `Cancelled` state.
2. **Executable workflow** — `agent-guardrail-sandbox.schemas.json` adds two
   things the agent relies on: a JSONLogic guard on `disburse_refund`
   (`amount <= 500`) and a declared idempotency clause
   (`parts: ["job", "event", "client_key"]`), which makes the engine refuse any
   transition without a `client_key`. `scripts/provision.mjs` passes one when it
   advances seed jobs. The agent also sends the key as `X-Idempotency-Key`, so a
   retried call gets the first response back and appends nothing.
3. **Seed** — three claims at `requested`, `return_label_issued` and
   `item_inspected` (the last one over the guard's limit).
4. **Agent** — `apps/agent-guardrail-sandbox/src` has no UI. `guardrail.ts` maps
   engine responses to outcomes (409 illegal or key conflict, told apart by the
   message; 422 guard failed)
   and plans the shortest legal path over the schema fetched from the backend;
   `agent.ts` runs the four scenarios and asserts each. The planner and classifier
   are unit-tested offline; the demo is the end-to-end check against the backend.

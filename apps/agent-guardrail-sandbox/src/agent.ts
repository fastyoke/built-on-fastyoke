// Agent Guardrail Sandbox — a scripted stand-in for an LLM agent that can only
// *propose* transitions. The FastYoke engine accepts or refuses each one; the
// agent reads the refusal, re-plans from the workflow the engine holds, and
// retries timed-out calls with the same idempotency key.
//
// Run `pnpm backend:up && pnpm provision` at the repo root first.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { client, parseDotenv, planPath, readConfig, type Job, type SchemaJson } from './guardrail';

type Api = ReturnType<typeof client>;
interface Step { event: string; key: string }

const ENV_FILE = fileURLToPath(new URL('../../../.env.local', import.meta.url));

function check(cond: boolean, what: string): void {
  if (!cond) throw new Error(`demo expectation failed: ${what}`);
}

/**
 * Drive `job` toward the first reachable goal in `goals`. Every refusal is fed
 * back into the plan: a refused edge is blocked and the agent re-plans, unless
 * the job moved in the meantime, in which case it plans again from there.
 */
async function pursue(api: Api, schema: SchemaJson, job: Job, goals: string[]) {
  let state = job.current_state;
  let last: Step | undefined;
  const blocked = new Set<string>();
  for (const goal of goals) {
    let plan = planPath(schema, state, goal, blocked);
    if (!plan) {
      console.log(`[Agent] '${goal}' is unreachable from '${state}' — next goal.`);
      continue;
    }
    console.log(`[Agent] Plan to '${goal}': ${plan.join(' → ') || '(already there)'}`);
    while (plan && plan.length) {
      const step = { event: plan[0], key: randomUUID() };
      const out = await api.propose(job.id, step.event, step.key);
      if (out.kind === 'committed') {
        console.log(`[FastYoke] ✓ ${step.event}: ${state} → ${out.job.current_state}`);
        state = out.job.current_state;
        last = step;
        plan = plan.slice(1);
      } else if (out.kind === 'guard_failed' || out.kind === 'illegal') {
        console.log(`[FastYoke] ✗ ${step.event} refused (${out.kind}): ${out.message}`);
        const now = out.kind === 'illegal' ? (await api.job(job.id)).current_state : state;
        if (now !== state) {
          state = now;
          plan = planPath(schema, state, goal, blocked);
          console.log(`[Agent] The claim moved to '${state}'. New plan: ${plan ? plan.join(' → ') || '(already there)' : 'no path'}`);
          continue;
        }
        blocked.add(step.event);
        plan = planPath(schema, state, goal, blocked);
        console.log(`[Agent] Re-planning without '${step.event}': ${plan ? plan.join(' → ') : 'no path'}`);
      } else {
        throw new Error(`unexpected response: ${JSON.stringify(out)}`);
      }
    }
    if (state === goal) return { state, last };
  }
  return { state, last };
}

async function main() {
  const api = client(readConfig(parseDotenv(readFileSync(ENV_FILE, 'utf8'))));
  const { id: schemaId, schema_json: schema } = await api.schema('refund_core');

  async function freshClaim(title: string, amount: number): Promise<Job> {
    const rec = await api.createRecord('refund_claim', { title, customer_email: 'agent-demo@example.test', amount });
    return api.createJob(schemaId, rec.id);
  }

  console.log('=== FastYoke Agent Safety Sandwich ===\n');

  // 1. A hallucinated shortcut straight to payout.
  const small = await freshClaim(`Agent demo · $129 headphones · ${new Date().toISOString()}`, 129);
  console.log(`[Agent] Claim ${small.id} is '${small.current_state}'. Shortcut: proposing 'disburse_refund'…`);
  const shortcut = await api.propose(small.id, 'disburse_refund', randomUUID());
  check(shortcut.kind === 'illegal', 'the shortcut is refused as an illegal transition');
  if (shortcut.kind === 'illegal') console.log(`[FastYoke] ✗ BLOCKED: ${shortcut.message}`);
  console.log('[Agent] Feeding the refusal back and re-planning from the engine\'s workflow.\n');

  // 2. Self-correct along the legal path.
  const happy = await pursue(api, schema, small, ['refund_issued']);
  check(happy.state === 'refund_issued' && !!happy.last, 'the claim reaches refund_issued');

  // 3. A timed-out tool call retried with the same key: no second payout.
  const before = (await api.history(small.id)).length;
  console.log(`\n[Agent] Retrying '${happy.last!.event}' with the same key (simulated timeout)…`);
  const replay = await api.propose(small.id, happy.last!.event, happy.last!.key);
  const after = (await api.history(small.id)).length;
  check(replay.kind === 'committed' && replay.job.current_state === 'refund_issued', 'the retry replays the original result');
  check(after === before, 'the retry appends no event_log row');
  console.log(`[FastYoke] ✓ replayed: state '${replay.kind === 'committed' ? replay.job.current_state : '?'}', event_log rows ${before} → ${after}`);

  // 4. A legal edge whose guard refuses this record: refunds over $500 need a human.
  const large = await freshClaim(`Agent demo · $2400 laptop · ${new Date().toISOString()}`, 2400);
  console.log(`\n[Agent] Claim ${large.id} ($2400). Goal: refund_issued, else rejected.`);
  const capped = await pursue(api, schema, large, ['refund_issued', 'rejected']);
  check(capped.state === 'rejected', 'the over-limit claim is routed to rejected, not paid');

  console.log('\nAll guardrail checks passed.');
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});

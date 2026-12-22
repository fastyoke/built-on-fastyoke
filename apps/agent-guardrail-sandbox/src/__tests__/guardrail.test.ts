import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { classify, legalEvents, parseDotenv, planPath, readConfig, type SchemaJson } from '../guardrail';

const fixture = JSON.parse(
  readFileSync(new URL('../../../../fixtures/agent-guardrail-sandbox/agent-guardrail-sandbox.schemas.json', import.meta.url), 'utf8'),
);
const schema: SchemaJson = fixture.schema_json;

describe('planPath', () => {
  it('plans the legal refund path from requested', () => {
    expect(planPath(schema, 'requested', 'refund_issued')).toEqual(['issue_return_label', 'verify_return', 'disburse_refund']);
  });
  it('re-plans around a refused edge', () => {
    expect(planPath(schema, 'item_inspected', 'refund_issued', new Set(['disburse_refund']))).toBeNull();
    expect(planPath(schema, 'item_inspected', 'rejected', new Set(['disburse_refund']))).toEqual(['reject_post_inspection']);
  });
  it('finds nothing out of a terminal state', () => {
    expect(planPath(schema, 'refund_issued', 'rejected')).toBeNull();
    expect(planPath(schema, 'rejected', 'rejected')).toEqual([]);
  });
});

describe('workflow fixture', () => {
  it('offers no payout from requested', () => {
    expect(legalEvents(schema, 'requested').map((t) => t.event_type)).not.toContain('disburse_refund');
  });
  it('declares a client_key idempotency clause', () => {
    expect((schema as unknown as { idempotency: { parts: string[] } }).idempotency.parts).toContain('client_key');
  });
});

describe('classify', () => {
  it('maps engine statuses to agent outcomes', () => {
    expect(classify(200, { id: 'j', current_state: 'x', context_record_id: null }).kind).toBe('committed');
    const message = "event_type 'disburse_refund' is not a valid transition from state 'requested'";
    // 3.93.0 and later answer 409; earlier engines answer 400.
    expect(classify(409, { error: message })).toEqual({ kind: 'illegal', message });
    expect(classify(400, { error: message })).toEqual({ kind: 'illegal', message });
    // The job moved after the agent read it.
    expect(classify(409, { error: 'state_changed', current_state: 'rejected' }).kind).toBe('illegal');
    expect(classify(422, { error: 'guard condition failed' }).kind).toBe('guard_failed');
    expect(classify(409, { error: 'idempotency key was already used with a different payload' }).kind).toBe('key_conflict');
    expect(classify(500, {}).kind).toBe('error');
  });
});

describe('config', () => {
  it('reads the provisioned .env.local', () => {
    const env = parseDotenv('VITE_FASTYOKE_API_URL=http://localhost:8080\nVITE_FASTYOKE_TENANT_ID=t1\nVITE_FASTYOKE_TOKEN=jwt\n');
    expect(readConfig(env)).toEqual({ apiUrl: 'http://localhost:8080', tenantId: 't1', token: 'jwt' });
  });
  it('points at provisioning when config is missing', () => {
    expect(() => readConfig({})).toThrow(/pnpm provision/);
  });
});

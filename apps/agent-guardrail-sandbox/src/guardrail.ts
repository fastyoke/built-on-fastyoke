// The agent-side half of the Safety Sandwich: a thin client for the FastYoke
// job API plus a planner that reads the workflow the engine actually enforces.
// Nothing here decides whether a transition is legal — the backend does.

export interface Transition {
  from: string;
  to: string;
  event_type: string;
  guard?: unknown;
}

export interface SchemaJson {
  initial_state: string;
  transitions: Transition[];
  terminal_states?: string[];
}

export interface Job {
  id: string;
  current_state: string;
  context_record_id: string | null;
}

/** What the engine said about a proposed transition, in agent terms. */
export type Outcome =
  | { kind: 'committed'; job: Job }
  /**
   * 409 — the event is not an edge out of the job's current state, or the job
   * moved while the agent was planning. 400 — the workflow has no such event.
   * FastYoke before 3.93.0 answers 400 for both.
   */
  | { kind: 'illegal'; message: string }
  /** 422 — the edge exists but its JSONLogic guard refused this record. */
  | { kind: 'guard_failed'; message: string }
  /** 409 — the idempotency key was already used for a different request. */
  | { kind: 'key_conflict'; message: string }
  | { kind: 'error'; status: number; message: string };

/**
 * 409 covers two different refusals, and only the message tells them apart.
 * Anything that isn't about the key means "that step doesn't apply now", which
 * is safe to re-plan because nothing was committed.
 */
const KEY_CONFLICT = /^idempotency key\b/i;

export function classify(status: number, body: unknown): Outcome {
  const message =
    typeof body === 'object' && body !== null && 'error' in body
      ? String((body as { error: unknown }).error)
      : JSON.stringify(body);
  if (status >= 200 && status < 300) return { kind: 'committed', job: body as Job };
  if (status === 400) return { kind: 'illegal', message };
  if (status === 422) return { kind: 'guard_failed', message };
  if (status === 409) return { kind: KEY_CONFLICT.test(message) ? 'key_conflict' : 'illegal', message };
  return { kind: 'error', status, message };
}

/** Events the workflow allows from `state`, skipping any in `exclude`. */
export function legalEvents(schema: SchemaJson, state: string, exclude: ReadonlySet<string> = new Set()): Transition[] {
  return schema.transitions.filter((t) => t.from === state && !exclude.has(t.event_type));
}

/**
 * Shortest event sequence from `from` to `goal`, or null when the goal is
 * unreachable. `blocked` drops edges the engine has already refused, so the
 * agent re-plans around a guard instead of retrying it.
 */
export function planPath(
  schema: SchemaJson,
  from: string,
  goal: string,
  blocked: ReadonlySet<string> = new Set(),
): string[] | null {
  if (from === goal) return [];
  const queue: Array<[string, string[]]> = [[from, []]];
  const seen = new Set([from]);
  while (queue.length) {
    const [state, path] = queue.shift()!;
    for (const t of legalEvents(schema, state, blocked)) {
      if (seen.has(t.to)) continue;
      const next = [...path, t.event_type];
      if (t.to === goal) return next;
      seen.add(t.to);
      queue.push([t.to, next]);
    }
  }
  return null;
}

export interface Config {
  apiUrl: string;
  tenantId: string;
  token: string;
}

/** Reads the `.env.local` that `pnpm provision` writes at the repo root. */
export function readConfig(env: Record<string, string | undefined>): Config {
  const apiUrl = env.VITE_FASTYOKE_API_URL;
  const tenantId = env.VITE_FASTYOKE_TENANT_ID;
  const token = env.VITE_FASTYOKE_TOKEN;
  if (!apiUrl || !tenantId || !token) {
    throw new Error('Missing FastYoke config — run `pnpm backend:up && pnpm provision` at the repo root first.');
  }
  return { apiUrl, tenantId, token };
}

export function parseDotenv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function client(cfg: Config) {
  async function call(method: string, path: string, body?: Record<string, unknown>, extra: Record<string, string> = {}) {
    const sep = path.includes('?') ? '&' : '?';
    const res = await fetch(`${cfg.apiUrl}/api/v1/tenant${path}${sep}tenant_id=${encodeURIComponent(cfg.tenantId)}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}`, ...extra },
      body: body ? JSON.stringify({ tenant_id: cfg.tenantId, ...body }) : undefined,
    });
    const text = await res.text();
    let json: unknown;
    try { json = text ? JSON.parse(text) : {}; } catch { json = { error: text }; }
    return { status: res.status, json };
  }
  async function ok<T>(method: string, path: string, body?: Record<string, unknown>): Promise<T> {
    const r = await call(method, path, body);
    if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status}: ${JSON.stringify(r.json)}`);
    return r.json as T;
  }

  return {
    async schema(name: string): Promise<{ id: string; schema_json: SchemaJson }> {
      const list = await ok<unknown>('GET', '/schemas');
      const rows = (Array.isArray(list) ? list : (list as { records?: unknown[] }).records ?? []) as Array<{
        id: string; name: string; is_active: boolean; schema_json: SchemaJson;
      }>;
      const found = rows.find((s) => s.name === name && s.is_active);
      if (!found) throw new Error(`schema '${name}' not installed — run \`pnpm provision\``);
      return found;
    },
    createRecord: (entity: string, payload: Record<string, unknown>) =>
      ok<{ id: string }>('POST', `/entities/${entity}`, { data_payload: payload }),
    createJob: (schemaId: string, contextRecordId: string) =>
      ok<Job>('POST', '/jobs', { schema_id: schemaId, context_record_id: contextRecordId }),
    job: (jobId: string) => ok<Job>('GET', `/jobs/${jobId}`),
    history: (jobId: string) =>
      ok<Array<{ event_type: string; from_state: string | null; to_state: string }>>('GET', `/jobs/${jobId}/history`),
    /**
     * The agent's only write path. The key goes out twice: as `client_key`,
     * which refund_core's idempotency clause makes mandatory, and as
     * `X-Idempotency-Key`, which replays the first response to a retry.
     */
    async propose(jobId: string, eventType: string, clientKey: string): Promise<Outcome> {
      const r = await call(
        'POST',
        `/jobs/${jobId}/transition`,
        { event_type: eventType, client_key: clientKey },
        { 'x-idempotency-key': clientKey },
      );
      return classify(r.status, r.json);
    },
  };
}

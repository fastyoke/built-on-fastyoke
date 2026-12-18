// Demo traffic for the 3D Workflow Explorer: fires random *legal* transitions
// on shipment_lifecycle jobs so orbs travel the conduits live, and books new
// shipments when too few are still moving. Every move goes through the real
// transition endpoint — the explorer only ever renders what the backend committed.
//
//   pnpm traffic:3d                 # ~1 move / 1.5 s, stops after 200 moves
//   pnpm traffic:3d -- --interval 600 --max 1000
import { readFileSync } from 'node:fs';

const SCHEMA = 'shipment_lifecycle';
const MIN_ACTIVE = 5;

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? Number(process.argv[i + 1]) : dflt;
};
const INTERVAL = arg('interval', 1500);
const MAX = arg('max', 200);

function readEnv() {
  let text;
  try { text = readFileSync('.env.local', 'utf8'); } catch {
    throw new Error('No .env.local — run `pnpm provision` first.');
  }
  const env = Object.fromEntries(
    text.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  process.env.FASTYOKE_API_URL ??= env.VITE_FASTYOKE_API_URL;
  return { token: env.VITE_FASTYOKE_TOKEN, tenantId: env.VITE_FASTYOKE_TENANT_ID };
}

const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const list = (r) => (Array.isArray(r) ? r : r.records ?? []);

const CITIES = ['Chicago', 'Denver', 'Memphis', 'Atlanta', 'Phoenix', 'Seattle', 'Dallas', 'Boston', 'Omaha', 'Tulsa'];
const CARGO = ['valve kits', 'LED panels', 'medical gloves', 'coffee beans', 'drone parts', 'tile samples'];

async function main() {
  const { token, tenantId } = readEnv();
  // Imported only now: the client reads FASTYOKE_API_URL at module load, and
  // readEnv() just defaulted it to the URL provision wrote to .env.local.
  const { api } = await import('./lib/fastyoke-admin-client.mjs');
  const call = (path, opts = {}) => api(path, { token, tenantId, ...opts });

  const schemas = list(await call('/api/v1/tenant/schemas')).filter((s) => s.name === SCHEMA);
  const active = schemas.find((s) => s.is_active) ?? schemas[0];
  if (!active) throw new Error(`Schema ${SCHEMA} not installed — run \`pnpm provision\`.`);
  const ids = new Set(schemas.map((s) => s.id));
  const { transitions, terminal_states: terminal = [] } = active.schema_json;
  console.log(`▶ driving ${SCHEMA} v${active.version} every ${INTERVAL}ms (max ${MAX} moves)`);

  for (let n = 0; n < MAX; n++) {
    const jobs = list(await call('/api/v1/tenant/jobs')).filter((j) => ids.has(j.schema_id));
    const moving = jobs.filter((j) => !terminal.includes(j.current_state));

    if (moving.length < MIN_ACTIVE) {
      const [a, b] = [pick(CITIES), pick(CITIES)];
      const record = await call('/api/v1/tenant/entities/shipment', {
        method: 'POST',
        body: { data_payload: { title: `${a} → ${b} · ${pick(CARGO)}`, origin: a, destination: b, carrier: 'Demo Freight' } },
      });
      const job = await call('/api/v1/tenant/jobs', {
        method: 'POST', body: { schema_id: active.id, context_record_id: record.id },
      });
      console.log(`  + booked ${job.id.slice(0, 8)} (${a} → ${b})`);
    } else {
      const job = pick(moving);
      const edges = transitions.filter((t) => t.from === job.current_state);
      // Bias toward forward progress so shipments eventually finish.
      const weighted = edges.flatMap((t) => (t.from === t.to || t.event_type === 'hold' || t.event_type === 'fail_attempt' ? [t] : [t, t, t]));
      const edge = pick(weighted);
      try {
        await call(`/api/v1/tenant/jobs/${job.id}/transition`, {
          method: 'POST',
          body: { event_type: edge.event_type, context_record_id: job.context_record_id ?? undefined },
        });
        console.log(`  ${job.id.slice(0, 8)} ${edge.from} --${edge.event_type}--> ${edge.to}`);
      } catch (e) {
        // A concurrent viewer may have moved this job first: the backend
        // refuses the stale edge (409/422) and nothing is committed.
        console.log(`  ✗ ${job.id.slice(0, 8)} ${edge.event_type} refused (${e.status ?? e.message})`);
      }
    }
    await sleep(INTERVAL);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });

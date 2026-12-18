import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ApiError, useFastYoke,
  type EventLogEntry, type ExtensionBlockProps, type RealtimeEvent,
} from '@fastyoke/sdk';
import { isRejection, outgoing, parseSchema, type Transition, type WorkflowGraph } from './graph';
import { WorkflowScene } from './scene';

interface JobView { id: string; state: string; recordId: string | null }

/** A transition the backend refused. Lives only in this browser: refused
 *  transitions never reach `event_log`, so they are shown apart from it. */
interface Refusal { at: string; event: string; from: string; to: string; now: string; status: number | string; message: string }

/** Rows written by an administrative bypass of the transition engine. */
const OVERRIDE_EVENTS = new Set(['__admin_cancel__', '__merged__', '__merge_absorbed__', '__merge_applied__']);
const RECONCILE_MS = 15_000;

export function Workflow3D({ config }: ExtensionBlockProps) {
  const { schemas, jobs, entities, realtime } = useFastYoke();
  const schemaName = String(config.schema_name ?? '');
  const entityKind = config.entity_kind ? String(config.entity_kind) : undefined;
  const titleField = String(config.title_field ?? 'title');
  const height = typeof config.height === 'string' ? config.height : '100%';

  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<WorkflowScene | null>(null);
  const schemaIdsRef = useRef<Set<string>>(new Set());
  const jobsRef = useRef<Map<string, JobView>>(new Map());
  /** `${jobId}|${event}|${to}` keys of our own in-flight transitions, so the
   *  realtime echo of a move we already animated is not replayed. */
  const echoesRef = useRef<Set<string>>(new Set());
  const selectedRef = useRef<string | null>(null);

  const [graph, setGraph] = useState<WorkflowGraph | null>(null);
  const [schemaLabel, setSchemaLabel] = useState('');
  const [jobMap, setJobMap] = useState<Map<string, JobView>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [history, setHistory] = useState<EventLogEntry[]>([]);
  const [recordTitle, setRecordTitle] = useState<string | null>(null);
  const [refusals, setRefusals] = useState<Record<string, Refusal[]>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [liveEvents, setLiveEvents] = useState(0);

  const commitJobs = useCallback((next: Map<string, JobView>) => {
    jobsRef.current = next;
    setJobMap(next);
  }, []);

  const loadJobs = useCallback(async () => {
    const list = await jobs.list();
    const next = new Map<string, JobView>();
    for (const j of list) {
      if (schemaIdsRef.current.has(j.schema_id)) {
        next.set(j.id, { id: j.id, state: j.current_state, recordId: j.context_record_id ?? null });
      }
    }
    commitJobs(next);
  }, [jobs, commitJobs]);

  const loadHistory = useCallback(async (jobId: string) => {
    const rows = await jobs.history(jobId);
    if (selectedRef.current === jobId) setHistory([...rows].reverse()); // newest first
  }, [jobs]);

  // ── 1. schema + initial job snapshot ───────────────────────────────────
  useEffect(() => {
    let live = true;
    (async () => {
      const list = await schemas.list(entityKind ? { entityName: entityKind } : undefined);
      const named = list.filter((s) => s.name === schemaName);
      const active = named.find((s) => s.is_active) ?? named[0];
      if (!active) throw new Error(`No workflow schema named "${schemaName}" in this tenant.`);
      if (!live) return;
      // Jobs keep the schema version they were spawned on, so every version
      // of this workflow counts.
      schemaIdsRef.current = new Set(named.map((s) => s.id));
      setSchemaLabel(`${active.name} v${active.version}`);
      setGraph(parseSchema(active.schema_json));
      await loadJobs();
    })().catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => { live = false; };
  }, [schemas, schemaName, entityKind, loadJobs]);

  // ── 2. the Three.js scene, rebuilt only when the graph changes ─────────
  useEffect(() => {
    const el = mountRef.current;
    if (!el || !graph) return;
    const scene = new WorkflowScene(el, graph, {
      onPick: (id) => setSelected(id),
    });
    sceneRef.current = scene;
    scene.syncJobs([...jobsRef.current.values()]);
    return () => { scene.dispose(); sceneRef.current = null; };
  }, [graph]);

  useEffect(() => { sceneRef.current?.syncJobs([...jobMap.values()]); }, [jobMap]);

  useEffect(() => {
    selectedRef.current = selected;
    sceneRef.current?.setSelected(selected);
    setHistory([]);
    setRecordTitle(null);
    if (!selected) return;
    loadHistory(selected).catch(() => undefined);
    const recordId = jobsRef.current.get(selected)?.recordId;
    if (recordId && entityKind) {
      entities.get(entityKind, recordId)
        .then((r) => selectedRef.current === selected
          && setRecordTitle(String(r.data_payload?.[titleField] ?? '') || null))
        .catch(() => undefined);
    }
  }, [selected, loadHistory, entities, entityKind, titleField]);

  // ── 3. live stream: every committed transition in the tenant ───────────
  useEffect(() => {
    if (!realtime || !graph) return;
    return realtime.subscribe((ev: RealtimeEvent) => {
      if (ev.kind !== 'transition' || !schemaIdsRef.current.has(ev.schema_id)) return;
      setLiveEvents((n) => n + 1);
      const echo = `${ev.job_id}|${ev.event_type}|${ev.to_state}`;
      const ours = echoesRef.current.delete(echo);
      const known = jobsRef.current.get(ev.job_id);
      if (!ours) sceneRef.current?.moveJob(ev.job_id, ev.from_state ?? known?.state ?? null, ev.to_state);
      const next = new Map(jobsRef.current);
      next.set(ev.job_id, { id: ev.job_id, state: ev.to_state, recordId: known?.recordId ?? null });
      commitJobs(next);
      if (selectedRef.current === ev.job_id) loadHistory(ev.job_id).catch(() => undefined);
    });
  }, [realtime, graph, commitJobs, loadHistory]);

  // Reconcile on a slow timer: covers a dropped socket, a provider with
  // realtime disabled, and jobs spawned/removed out of band.
  useEffect(() => {
    if (!graph) return;
    const t = setInterval(() => { loadJobs().catch(() => undefined); }, RECONCILE_MS);
    return () => clearInterval(t);
  }, [graph, loadJobs]);

  // ── 4. fire a transition from the inspector (optimistic) ───────────────
  async function fire(job: JobView, edge: Transition) {
    const from = job.state;
    const echo = `${job.id}|${edge.event_type}|${edge.to}`;
    echoesRef.current.add(echo);
    setPending(job.id);
    sceneRef.current?.moveJob(job.id, from, edge.to);
    commitJobs(new Map(jobsRef.current).set(job.id, { ...job, state: edge.to }));
    try {
      const res = await jobs.transition(job.id, {
        eventType: edge.event_type,
        contextRecordId: job.recordId ?? undefined,
      });
      commitJobs(new Map(jobsRef.current).set(job.id, { ...job, state: res.current_state }));
      await loadHistory(job.id);
    } catch (e) {
      echoesRef.current.delete(echo);
      // Don't assume the job is still where we left it: a refusal usually
      // means someone else moved it first, and their broadcast may already
      // have been swallowed as our own echo. Ask the backend, land the orb
      // on the authoritative state, then flash it red.
      const fresh = await jobs.get(job.id).catch(() => null);
      const now = fresh?.current_state ?? from;
      commitJobs(new Map(jobsRef.current).set(job.id, { ...job, state: now }));
      sceneRef.current?.flash(job.id);
      loadHistory(job.id).catch(() => undefined);
      const status = e instanceof ApiError ? e.status : undefined;
      const refusal: Refusal = {
        at: new Date().toISOString(),
        event: edge.event_type,
        from,
        to: edge.to,
        now,
        status: status ?? 'network',
        message: e instanceof Error ? e.message : String(e),
      };
      setRefusals((r) => ({ ...r, [job.id]: [refusal, ...(r[job.id] ?? [])] }));
      if (!isRejection(status)) setError(`Transition failed: ${refusal.message}`);
    } finally {
      setPending(null);
    }
  }

  const selectedJob = selected ? jobMap.get(selected) ?? null : null;
  const edges = useMemo(
    () => (graph && selectedJob ? outgoing(graph, selectedJob.state) : []),
    [graph, selectedJob],
  );
  const jobList = useMemo(() => [...jobMap.values()].sort((a, b) => a.id.localeCompare(b.id)), [jobMap]);

  return (
    <div style={{ position: 'relative', width: '100%', height, minHeight: 520, overflow: 'hidden', borderRadius: 10 }}>
      <div ref={mountRef} style={{ position: 'absolute', inset: 0 }} />

      <div style={{ ...panel, top: 16, left: 16, width: 260 }} data-testid="workflow-3d-hud">
        <div style={{ fontWeight: 700, color: '#38bdf8', marginBottom: 4 }}>3D Workflow Explorer</div>
        <div>Workflow: <code>{schemaLabel || '…'}</code></div>
        <div>Jobs: <strong data-testid="workflow-3d-count">{jobMap.size}</strong> · live events: {liveEvents}</div>
        <div style={{ color: '#94a3b8' }}>
          Stream: {realtime ? 'WebSocket' : 'polling only'} · reconcile {RECONCILE_MS / 1000}s
        </div>
        <label style={{ display: 'block', marginTop: 8 }}>
          <span style={{ color: '#94a3b8' }}>Inspect job </span>
          <select
            value={selected ?? ''}
            onChange={(e) => setSelected(e.target.value || null)}
            style={{ width: '100%', marginTop: 2, background: '#0f172a', color: '#f8fafc', border: '1px solid #334155' }}
            aria-label="Inspect job"
          >
            <option value="">— click an orb or pick —</option>
            {jobList.map((j) => <option key={j.id} value={j.id}>{j.id.slice(0, 8)} · {j.state}</option>)}
          </select>
        </label>
      </div>

      <div style={{ ...panel, bottom: 16, left: 16, display: 'flex', gap: 12 }}>
        <Swatch color="#38bdf8" label="forward" />
        <Swatch color="#f59e0b" label="rework" />
        <Swatch color="#a78bfa" label="self-loop" />
        <Swatch color="#ef4444" label="refused" />
      </div>

      {error && (
        <div role="alert" style={{ ...panel, bottom: 16, right: 16, borderColor: '#ef4444', maxWidth: 360 }}>
          {error} <button onClick={() => setError(null)} style={btn}>dismiss</button>
        </div>
      )}

      {selectedJob && (
        <aside style={{ ...panel, top: 16, right: 16, width: 330, maxHeight: 'calc(100% - 32px)', overflowY: 'auto' }}
          data-testid="workflow-3d-inspector">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: 8 }}>
            <div>
              <div style={{ fontWeight: 700, color: '#38bdf8' }}>{recordTitle ?? 'Job'}</div>
              <code style={{ color: '#94a3b8', fontSize: 11 }}>{selectedJob.id}</code>
            </div>
            <button onClick={() => setSelected(null)} style={btn} aria-label="Close inspector">✕</button>
          </div>
          <div style={{ margin: '8px 0' }}>
            State: <strong data-testid="workflow-3d-state">{selectedJob.state}</strong>
            {graph?.terminal.has(selectedJob.state) && <span style={{ color: '#a78bfa' }}> (terminal)</span>}
          </div>

          {edges.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              {edges.map((t) => (
                <button key={`${t.event_type}-${t.to}`} disabled={pending === selectedJob.id}
                  onClick={() => fire(selectedJob, t)} style={{ ...btn, borderColor: t.from === t.to ? '#a78bfa' : '#38bdf8' }}
                  title={t.guard ? 'guarded: the backend may refuse this' : undefined}>
                  {t.from === t.to ? '↻ ' : ''}{t.event_type}{t.from === t.to ? '' : ` → ${t.to}`}{t.guard ? ' ⚿' : ''}
                </button>
              ))}
            </div>
          )}

          {(refusals[selectedJob.id] ?? []).map((r, i) => (
            <Row key={`ref-${i}`} accent="#ef4444">
              <div><strong>{r.status} REFUSED</strong> · {r.event}</div>
              <div>{r.from} → {r.to} · job is in {r.now}</div>
              <div style={{ color: '#fca5a5' }}>{r.message}</div>
              <div style={{ color: '#64748b' }}>this browser only — refused transitions never reach event_log</div>
            </Row>
          ))}

          <div style={{ color: '#94a3b8', margin: '6px 0 4px' }}>event_log ({history.length})</div>
          {history.map((h) => {
            const override = OVERRIDE_EVENTS.has(h.event_type);
            return (
              <Row key={h.id} accent={override ? '#f59e0b' : h.from_state === h.to_state ? '#a78bfa' : '#10b981'}>
                <div><strong>{override ? 'ADMIN OVERRIDE' : 'COMMITTED'}</strong> · {h.event_type}</div>
                <div>{h.from_state ?? '∅'} → {h.to_state}</div>
                <div style={{ color: '#94a3b8' }}>{new Date(h.timestamp).toLocaleString()}{h.actor ? ` · ${h.actor}` : ''}</div>
                {h.reason && <div style={{ color: '#fde047' }}>reason: {h.reason}</div>}
              </Row>
            );
          })}
        </aside>
      )}
    </div>
  );
}

const panel: CSSProperties = {
  position: 'absolute',
  background: 'rgba(15, 23, 42, 0.88)',
  border: '1px solid #334155',
  borderRadius: 10,
  padding: 12,
  color: '#f8fafc',
  fontSize: 12,
  fontFamily: 'ui-sans-serif, system-ui, sans-serif',
};

const btn: CSSProperties = {
  background: '#0f172a',
  color: '#f8fafc',
  border: '1px solid #334155',
  borderRadius: 6,
  padding: '4px 8px',
  fontSize: 11,
  cursor: 'pointer',
};

function Swatch({ color, label }: { color: string; label: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span style={{ width: 10, height: 10, borderRadius: 5, background: color }} />{label}
    </span>
  );
}

function Row({ accent, children }: { accent: string; children: ReactNode }) {
  return (
    <div style={{
      borderLeft: `3px solid ${accent}`, padding: '6px 8px', marginBottom: 6,
      background: 'rgba(2, 6, 23, 0.65)', fontFamily: 'ui-monospace, monospace', fontSize: 11,
    }}>
      {children}
    </div>
  );
}

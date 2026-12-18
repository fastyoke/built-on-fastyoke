/**
 * Pure, Three.js-free workflow-graph logic: schema parsing, a layered 3D
 * layout, edge classification and orb slotting. Everything here is unit
 * tested; `scene.ts` only turns these numbers into meshes.
 */

export interface Transition {
  from: string;
  to: string;
  event_type: string;
  guard?: unknown;
}

export interface WorkflowGraph {
  initial: string;
  states: string[];
  transitions: Transition[];
  terminal: Set<string>;
}

export interface Vec3 { x: number; y: number; z: number }

/** forward = moves deeper into the workflow; back = returns to an earlier
 *  layer (rework, retry); self = `from === to` audit/self-loop edge. */
export type EdgeKind = 'forward' | 'back' | 'self';

interface RawSchemaJson {
  initial_state?: unknown;
  states?: unknown;
  transitions?: unknown;
  terminal_states?: unknown;
}

/**
 * Normalise a `schema_json` into a graph. States are collected the same way
 * the backend's `known_states()` does: initial_state, the `states` map/array,
 * and both ends of every transition — so a self-loop or an edge to an
 * undeclared state still gets a station.
 */
export function parseSchema(schemaJson: unknown): WorkflowGraph {
  const sj = (schemaJson ?? {}) as RawSchemaJson;
  const initial = typeof sj.initial_state === 'string' ? sj.initial_state : '';
  const transitions: Transition[] = Array.isArray(sj.transitions)
    ? sj.transitions.filter(
        (t): t is Transition =>
          !!t && typeof t.from === 'string' && typeof t.to === 'string' && typeof t.event_type === 'string',
      )
    : [];

  const ordered: string[] = [];
  const add = (s: string) => { if (s && !ordered.includes(s)) ordered.push(s); };
  add(initial);
  if (Array.isArray(sj.states)) sj.states.forEach((s) => typeof s === 'string' && add(s));
  else if (sj.states && typeof sj.states === 'object') Object.keys(sj.states).forEach(add);
  transitions.forEach((t) => { add(t.from); add(t.to); });

  const declaredTerminal = Array.isArray(sj.terminal_states)
    ? sj.terminal_states.filter((s): s is string => typeof s === 'string')
    : [];
  // No declaration → a state with no outgoing non-self edge is terminal.
  const terminal = new Set(
    declaredTerminal.length > 0
      ? declaredTerminal
      : ordered.filter((s) => !transitions.some((t) => t.from === s && t.to !== s)),
  );
  return { initial, states: ordered, transitions, terminal };
}

/** BFS depth of every state from the initial state. Unreachable states are
 *  parked one layer past the deepest reachable one. */
export function stateDepths(graph: WorkflowGraph): Map<string, number> {
  const depth = new Map<string, number>();
  if (graph.initial) depth.set(graph.initial, 0);
  const queue = graph.initial ? [graph.initial] : [];
  while (queue.length) {
    const s = queue.shift()!;
    for (const t of graph.transitions) {
      if (t.from === s && !depth.has(t.to)) {
        depth.set(t.to, depth.get(s)! + 1);
        queue.push(t.to);
      }
    }
  }
  const max = Math.max(-1, ...depth.values());
  for (const s of graph.states) if (!depth.has(s)) depth.set(s, max + 1);
  return depth;
}

/**
 * Layered layout: x = BFS depth (the workflow reads left → right), z spreads
 * the states that share a layer (branches fan out toward/away from the
 * camera). Centred on the origin so OrbitControls can target (0,0,0).
 */
export function layoutStates(
  graph: WorkflowGraph,
  spacing = { layer: 4.6, lane: 4.4 },
): Map<string, Vec3> {
  const depth = stateDepths(graph);
  const layers = new Map<number, string[]>();
  for (const s of graph.states) {
    const d = depth.get(s)!;
    (layers.get(d) ?? layers.set(d, []).get(d)!).push(s);
  }
  const maxDepth = Math.max(0, ...layers.keys());
  const pos = new Map<string, Vec3>();
  for (const [d, members] of layers) {
    members.forEach((s, i) => {
      pos.set(s, {
        x: (d - maxDepth / 2) * spacing.layer,
        y: 0,
        z: (i - (members.length - 1) / 2) * spacing.lane,
      });
    });
  }
  return pos;
}

export function edgeKind(t: Transition, depth: Map<string, number>): EdgeKind {
  if (t.from === t.to) return 'self';
  return (depth.get(t.to) ?? 0) > (depth.get(t.from) ?? 0) ? 'forward' : 'back';
}

export const edgeKey = (from: string, to: string) => `${from}\u2192${to}`;

/** Edges a job in `state` may fire, self-loops last. */
export function outgoing(graph: WorkflowGraph, state: string): Transition[] {
  return graph.transitions
    .filter((t) => t.from === state)
    .sort((a, b) => Number(a.from === a.to) - Number(b.from === b.to));
}

/**
 * Where orb `index` of `count` sits on its station: alone → centred, else a
 * ring. Rings grow in radius so a crowded station stays legible.
 */
export function slotOffset(index: number, count: number): { dx: number; dz: number } {
  if (count <= 1) return { dx: 0, dz: 0 };
  const radius = Math.min(1.05, 0.42 + count * 0.07);
  const angle = (index / count) * Math.PI * 2;
  return { dx: Math.cos(angle) * radius, dz: Math.sin(angle) * radius };
}

/** HTTP statuses the transition endpoint uses to refuse a move. */
export function isRejection(status: number | undefined): boolean {
  return status === 409 || status === 422;
}

import { describe, expect, it } from 'vitest';
import {
  edgeKind, isRejection, layoutStates, outgoing, parseSchema, slotOffset, stateDepths,
} from '../graph';

const shipment = {
  initial_state: 'Booked',
  states: { Booked: {}, Dispatched: {}, In_Transit: {}, Held_At_Customs: {}, Delivered: {} },
  transitions: [
    { from: 'Booked', to: 'Dispatched', event_type: 'dispatch' },
    { from: 'Dispatched', to: 'In_Transit', event_type: 'depart' },
    { from: 'In_Transit', to: 'In_Transit', event_type: 'checkpoint' },
    { from: 'In_Transit', to: 'Held_At_Customs', event_type: 'hold' },
    { from: 'Held_At_Customs', to: 'In_Transit', event_type: 'release' },
    { from: 'In_Transit', to: 'Delivered', event_type: 'deliver' },
  ],
  terminal_states: ['Delivered'],
};

describe('parseSchema', () => {
  it('collects states like known_states(): initial, map keys, both transition ends', () => {
    const g = parseSchema({
      initial_state: 'A',
      states: ['A'],
      transitions: [{ from: 'A', to: 'B', event_type: 'go' }],
    });
    expect(g.states).toEqual(['A', 'B']);
  });

  it('drops malformed transitions and tolerates a missing schema', () => {
    const g = parseSchema({ initial_state: 'A', transitions: [{ from: 'A' }, null, 7] });
    expect(g.transitions).toEqual([]);
    expect(parseSchema(undefined).states).toEqual([]);
  });

  it('uses declared terminal_states, else infers sinks (self-loops do not count as exits)', () => {
    expect([...parseSchema(shipment).terminal]).toEqual(['Delivered']);
    const inferred = parseSchema({
      initial_state: 'A',
      transitions: [
        { from: 'A', to: 'B', event_type: 'go' },
        { from: 'B', to: 'B', event_type: 'note' },
      ],
    });
    expect([...inferred.terminal]).toEqual(['B']);
  });
});

describe('layout', () => {
  const g = parseSchema(shipment);
  const depth = stateDepths(g);

  it('layers states by BFS depth from the initial state', () => {
    expect(Object.fromEntries(depth)).toEqual({
      Booked: 0, Dispatched: 1, In_Transit: 2, Held_At_Customs: 3, Delivered: 3,
    });
  });

  it('parks unreachable states one layer past the deepest', () => {
    const d = stateDepths(parseSchema({ initial_state: 'A', states: ['A', 'Orphan'], transitions: [] }));
    expect(d.get('Orphan')).toBe(1);
  });

  it('reads left→right and fans siblings out on z, centred on the origin', () => {
    const pos = layoutStates(g);
    expect(pos.get('Booked')!.x).toBeLessThan(pos.get('Dispatched')!.x);
    expect(pos.get('Held_At_Customs')!.x).toBe(pos.get('Delivered')!.x);
    expect(pos.get('Held_At_Customs')!.z).toBe(-pos.get('Delivered')!.z);
    expect(pos.get('Booked')!.x).toBe(-pos.get('Delivered')!.x);
  });

  it('classifies forward, rework and self-loop edges', () => {
    const kinds = Object.fromEntries(g.transitions.map((t) => [t.event_type, edgeKind(t, depth)]));
    expect(kinds).toMatchObject({ dispatch: 'forward', checkpoint: 'self', hold: 'forward', release: 'back' });
  });
});

describe('outgoing', () => {
  it('lists edges a job may fire, self-loops last', () => {
    expect(outgoing(parseSchema(shipment), 'In_Transit').map((t) => t.event_type))
      .toEqual(['hold', 'deliver', 'checkpoint']);
    expect(outgoing(parseSchema(shipment), 'Delivered')).toEqual([]);
  });
});

describe('slotOffset', () => {
  it('centres a lone orb and rings a crowd with distinct slots', () => {
    expect(slotOffset(0, 1)).toEqual({ dx: 0, dz: 0 });
    const ring = [0, 1, 2, 3].map((i) => slotOffset(i, 4));
    const keys = new Set(ring.map((s) => `${s.dx.toFixed(3)},${s.dz.toFixed(3)}`));
    expect(keys.size).toBe(4);
  });
});

describe('isRejection', () => {
  it('treats 409 and 422 as a refused transition', () => {
    expect(isRejection(409)).toBe(true);
    expect(isRejection(422)).toBe(true);
    expect(isRejection(500)).toBe(false);
    expect(isRejection(undefined)).toBe(false);
  });
});

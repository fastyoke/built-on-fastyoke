/**
 * Imperative Three.js scene for the workflow explorer. React owns data and
 * UI; this class owns meshes, the render loop and picking. The component
 * talks to it through a handful of verbs (syncJobs / moveJob / flash /
 * setSelected) so no Three.js object ever lands in React state.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  edgeKey, edgeKind, layoutStates, slotOffset, stateDepths,
  type Vec3, type WorkflowGraph,
} from './graph';

const COLORS = {
  bg: 0x0b1120,
  station: 0x334155,
  initial: 0x0f766e,
  terminal: 0x4c1d95,
  forward: 0x38bdf8,
  back: 0xf59e0b,
  self: 0xa78bfa,
  orb: 0xfef08a,
  orbGlow: 0x10b981,
  conflict: 0xef4444,
  pulse: 0xffffff,
};

const STATION_TOP = 0.5;
const ORB_REST_Y = 1.25;

interface Orb {
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
  state: string;
  target: THREE.Vector3;
  /** Set while the orb is riding a transition conduit. */
  ride: { curve: THREE.Curve<THREE.Vector3>; t: number } | null;
  flash: { color: number; left: number } | null;
  phase: number;
}

interface Label {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
}

export interface SceneCallbacks {
  /** Orb clicked (null = empty space clicked). */
  onPick(jobId: string | null): void;
}

export class WorkflowScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly world = new THREE.Group();
  private readonly positions: Map<string, Vec3>;
  private readonly curves = new Map<string, THREE.Curve<THREE.Vector3>>();
  private readonly labels = new Map<string, Label>();
  private readonly selfRings = new Map<string, THREE.Mesh>();
  private readonly orbs = new Map<string, Orb>();
  private readonly orbGeometry = new THREE.SphereGeometry(0.26, 24, 24);
  private readonly raycaster = new THREE.Raycaster();
  private readonly clock = new THREE.Clock();
  private readonly resizeObserver: ResizeObserver;
  private selected: string | null = null;
  private raf = 0;
  private down = { x: 0, y: 0 };

  constructor(
    private readonly container: HTMLElement,
    private readonly graph: WorkflowGraph,
    private readonly cb: SceneCallbacks,
  ) {
    this.positions = layoutStates(graph);

    this.scene.background = new THREE.Color(COLORS.bg);
    this.scene.fog = new THREE.FogExp2(COLORS.bg, 0.026);
    const { w, h } = this.size();
    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 200);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.setAttribute('data-testid', 'workflow-3d-canvas');
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 0.8, 0);
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.fitCamera();

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    this.scene.add(new THREE.HemisphereLight(0x93c5fd, 0x0b1120, 0.8));
    const key = new THREE.DirectionalLight(COLORS.forward, 1.4);
    key.position.set(8, 14, 10);
    this.scene.add(key);
    this.scene.add(new THREE.GridHelper(60, 60, 0x1e293b, 0x0f172a));
    this.scene.add(this.world);

    this.buildStations();
    this.buildConduits();

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointermove', this.onHover);
    this.resizeObserver = new ResizeObserver(this.onResize);
    this.resizeObserver.observe(container);
    this.animate();
  }

  // ── public verbs ────────────────────────────────────────────────────────

  /** Reconcile orbs with the authoritative job list (adds, removes, and
   *  snaps any orb whose state drifted while the socket was down). */
  syncJobs(jobs: { id: string; state: string }[]): void {
    const seen = new Set<string>();
    for (const j of jobs) {
      seen.add(j.id);
      const orb = this.orbs.get(j.id);
      if (!orb) this.addOrb(j.id, j.state);
      else if (orb.state !== j.state) orb.state = j.state;
    }
    for (const id of [...this.orbs.keys()]) if (!seen.has(id)) this.removeOrb(id);
    this.relayout();
  }

  /** Animate a committed (or optimistic) transition along its conduit. */
  moveJob(id: string, from: string | null, to: string): void {
    const orb = this.orbs.get(id) ?? this.addOrb(id, from ?? to);
    const curve = from ? this.curves.get(edgeKey(from, to)) : undefined;
    orb.ride = curve ? { curve, t: 0 } : null;
    orb.state = to;
    if (from === to) {
      orb.flash = { color: COLORS.pulse, left: 1 };
      const ring = this.selfRings.get(to);
      if (ring) ring.userData.pulse = 1;
    }
    this.relayout();
  }

  /** Red flash for a refused transition (409 / 422). */
  flash(id: string): void {
    const orb = this.orbs.get(id);
    if (orb) orb.flash = { color: COLORS.conflict, left: 1.6 };
  }

  setSelected(id: string | null): void {
    this.selected = id;
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.onDown);
    el.removeEventListener('pointerup', this.onUp);
    el.removeEventListener('pointermove', this.onHover);
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) {
        (mat as THREE.MeshBasicMaterial).map?.dispose();
        mat.dispose();
      }
    });
    this.renderer.dispose();
    el.remove();
  }

  // ── construction ────────────────────────────────────────────────────────

  private buildStations(): void {
    for (const state of this.graph.states) {
      const p = this.positions.get(state)!;
      const color = state === this.graph.initial ? COLORS.initial
        : this.graph.terminal.has(state) ? COLORS.terminal : COLORS.station;
      const station = new THREE.Mesh(
        new THREE.CylinderGeometry(1.15, 1.35, STATION_TOP, 40),
        new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.35, emissive: color, emissiveIntensity: 0.25 }),
      );
      station.position.set(p.x, STATION_TOP / 2, p.z);
      this.world.add(station);

      const label = this.makeLabel();
      label.sprite.position.set(p.x, 2.65, p.z);
      this.world.add(label.sprite);
      this.labels.set(state, label);
      this.drawLabel(state, 0);
    }
  }

  private buildConduits(): void {
    const depth = stateDepths(this.graph);
    // Group events sharing one (from, to) pair onto a single conduit.
    const pairs = new Map<string, { from: string; to: string; events: string[] }>();
    for (const t of this.graph.transitions) {
      const k = edgeKey(t.from, t.to);
      const pair = pairs.get(k) ?? pairs.set(k, { from: t.from, to: t.to, events: [] }).get(k)!;
      pair.events.push(t.event_type);
    }

    for (const [k, { from, to, events }] of pairs) {
      const a = this.positions.get(from)!;
      const b = this.positions.get(to)!;
      const kind = edgeKind({ from, to, event_type: '' }, depth);
      let curve: THREE.Curve<THREE.Vector3>;
      let color: number;
      if (kind === 'self') {
        // A loop that leaves the station, rises through a ring, and lands back.
        curve = new THREE.CatmullRomCurve3([
          // Upright, in the x-y plane on the station's camera side, so it
          // reads as a loop from the default view instead of edge-on.
          new THREE.Vector3(a.x - 0.55, STATION_TOP + 0.05, a.z + 1.15),
          new THREE.Vector3(a.x - 1.05, 1.5, a.z + 1.45),
          new THREE.Vector3(a.x, 2.15, a.z + 1.55),
          new THREE.Vector3(a.x + 1.05, 1.5, a.z + 1.45),
          new THREE.Vector3(a.x + 0.55, STATION_TOP + 0.05, a.z + 1.15),
        ]);
        color = COLORS.self;
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.32, 0.05, 12, 32),
          new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4 }),
        );
        ring.position.set(a.x, 2.15, a.z + 1.55);
        ring.userData.pulse = 0;
        this.world.add(ring);
        this.selfRings.set(from, ring);
      } else {
        const forward = kind === 'forward';
        const start = new THREE.Vector3(a.x, STATION_TOP + 0.05, a.z);
        const end = new THREE.Vector3(b.x, STATION_TOP + 0.05, b.z);
        const mid = start.clone().add(end).multiplyScalar(0.5);
        // Forward edges arc low; rework edges arc high and swing behind, so a
        // forward/back pair between the same two states never overlaps.
        mid.y = forward ? 1.6 : 2.9;
        mid.z += forward ? 0 : -1.4;
        curve = new THREE.QuadraticBezierCurve3(start, mid, end);
        color = forward ? COLORS.forward : COLORS.back;
      }
      this.curves.set(k, curve);
      this.world.add(new THREE.Mesh(
        new THREE.TubeGeometry(curve, 48, 0.06, 10, false),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35 }),
      ));
      // Arrow head at the destination end.
      const tip = curve.getPoint(kind === 'self' ? 0.97 : 0.93);
      const dir = curve.getTangent(kind === 'self' ? 0.97 : 0.93);
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.13, 0.34, 12),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.5 }),
      );
      cone.position.copy(tip);
      cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      this.world.add(cone);

      const tag = this.makeTextSprite(events.join(' / '), color);
      tag.position.copy(curve.getPoint(0.5)).add(new THREE.Vector3(0, 0.38, 0));
      this.world.add(tag);
    }
  }

  private makeLabel(): Label {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false }));
    sprite.scale.set(3.2, 0.8, 1);
    return { sprite, canvas, texture };
  }

  private drawLabel(state: string, count: number): void {
    const label = this.labels.get(state);
    if (!label) return;
    const ctx = label.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, 512, 128);
    roundRect(ctx, 16, 20, 480, 88, 20);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fill();
    ctx.strokeStyle = this.graph.terminal.has(state) ? '#a78bfa' : '#38bdf8';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 32px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const text = count > 0 ? `${state} · ${count}` : state;
    ctx.fillText(fit(ctx, text, 450), 256, 66);
    label.texture.needsUpdate = true;
  }

  private makeTextSprite(text: string, color: number): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.font = '600 36px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
      ctx.fillText(fit(ctx, text, 500), 256, 32);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthWrite: false, transparent: true }));
    sprite.scale.set(3.4, 0.43, 1);
    return sprite;
  }

  // ── orbs ────────────────────────────────────────────────────────────────

  private addOrb(id: string, state: string): Orb {
    const mesh = new THREE.Mesh(
      this.orbGeometry,
      new THREE.MeshStandardMaterial({ color: COLORS.orb, emissive: COLORS.orbGlow, emissiveIntensity: 0.85 }),
    );
    mesh.userData.jobId = id;
    const p = this.positions.get(state) ?? { x: 0, y: 0, z: 0 };
    mesh.position.set(p.x, ORB_REST_Y, p.z);
    this.world.add(mesh);
    const orb: Orb = {
      mesh, state, target: mesh.position.clone(), ride: null, flash: null, phase: Math.random() * Math.PI * 2,
    };
    this.orbs.set(id, orb);
    return orb;
  }

  private removeOrb(id: string): void {
    const orb = this.orbs.get(id);
    if (!orb) return;
    this.world.remove(orb.mesh);
    orb.mesh.material.dispose(); // geometry is shared
    this.orbs.delete(id);
  }

  /** Recompute every orb's resting slot and every station's count badge. */
  private relayout(): void {
    const byState = new Map<string, string[]>();
    for (const [id, orb] of this.orbs) {
      (byState.get(orb.state) ?? byState.set(orb.state, []).get(orb.state)!).push(id);
    }
    for (const state of this.graph.states) {
      const ids = (byState.get(state) ?? []).sort();
      const base = this.positions.get(state)!;
      ids.forEach((id, i) => {
        const { dx, dz } = slotOffset(i, ids.length);
        this.orbs.get(id)!.target.set(base.x + dx, ORB_REST_Y, base.z + dz);
      });
      this.drawLabel(state, ids.length);
    }
  }

  // ── loop + input ────────────────────────────────────────────────────────

  private animate = (): void => {
    this.raf = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const t = this.clock.elapsedTime;
    const tmp = new THREE.Vector3();

    for (const [id, orb] of this.orbs) {
      if (orb.ride) {
        orb.ride.t = Math.min(1, orb.ride.t + dt * 0.9);
        orb.ride.curve.getPoint(easeInOut(orb.ride.t), tmp);
        orb.mesh.position.copy(tmp).setY(tmp.y + 0.3);
        if (orb.ride.t >= 1) orb.ride = null;
      } else {
        tmp.copy(orb.target).setY(orb.target.y + Math.sin(t * 2.5 + orb.phase) * 0.09);
        orb.mesh.position.lerp(tmp, 0.08);
      }
      const s = id === this.selected ? 1.5 : 1;
      orb.mesh.scale.lerp(tmp.set(s, s, s), 0.15);

      const mat = orb.mesh.material;
      if (orb.flash) {
        orb.flash.left -= dt;
        const on = Math.sin(t * 22) > 0;
        mat.emissive.setHex(on ? orb.flash.color : COLORS.orbGlow);
        if (orb.flash.left <= 0) orb.flash = null;
      } else {
        mat.emissive.setHex(this.graph.terminal.has(orb.state) ? 0x6d28d9 : COLORS.orbGlow);
      }
    }
    for (const ring of this.selfRings.values()) {
      ring.rotation.y += dt * (0.4 + ring.userData.pulse * 8);
      ring.userData.pulse = Math.max(0, ring.userData.pulse - dt * 0.8);
      const k = 1 + ring.userData.pulse * 0.6;
      ring.scale.set(k, k, k);
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  private pick(e: PointerEvent): string | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects([...this.orbs.values()].map((o) => o.mesh), false)[0];
    return (hit?.object.userData.jobId as string | undefined) ?? null;
  }

  private onDown = (e: PointerEvent) => { this.down = { x: e.clientX, y: e.clientY }; };

  private onUp = (e: PointerEvent) => {
    // A drag is an orbit gesture, not a click.
    if (Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6) return;
    this.cb.onPick(this.pick(e));
  };

  private onHover = (e: PointerEvent) => {
    if (e.buttons) return;
    this.renderer.domElement.style.cursor = this.pick(e) ? 'pointer' : 'grab';
  };

  private onResize = () => {
    const { w, h } = this.size();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.fitCamera();
  };

  /**
   * Back the camera off along its fixed viewing direction until the whole
   * graph fits the viewport, for the current aspect ratio — a narrow host
   * panel needs a longer shot than a wide standalone page.
   */
  private fitCamera(): void {
    const pts = [...this.positions.values()];
    const halfW = Math.max(4, ...pts.map((p) => Math.abs(p.x))) + 1.8; // + station radius + loop
    const halfD = Math.max(2, ...pts.map((p) => Math.abs(p.z))) + 2.2;
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const dist = Math.max(halfW / Math.tan(hfov / 2), (halfD * 1.4) / Math.tan(vfov / 2), 8) * 1.05;
    const dir = new THREE.Vector3(0, 0.42, 0.6).normalize();
    this.camera.position.copy(this.controls.target).addScaledVector(dir, dist);
    this.camera.updateProjectionMatrix();
  }

  private size() {
    return { w: Math.max(1, this.container.clientWidth), h: Math.max(1, this.container.clientHeight) };
  }
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Ellipsize `text` to `max` px. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s}…`;
}

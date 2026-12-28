import * as THREE from 'three';
import { Driver, type Skill, SKILLS } from '../sim/ai';
import { Car, type Pose, REST } from '../sim/car';
import type { Physics } from '../sim/physics';
import { Course, Progress, type Route, standings } from '../sim/race';
import { canvasTexture } from '../view/textures';
import { CarView } from '../view/car';
import type { Terrain } from '../world/terrain';
import { type Ghost, GHOST_RATE, store } from './store';

export type Level = keyof typeof SKILLS;
export interface RaceOptions { mode: 'race' | 'trial'; laps: number; level: Level; opponents: number }
export interface Entry { name: string; car: Car; progress: Progress; driver?: Driver; view?: CarView }
const NAMES = ['Mara', 'Okoro', 'Lindqvist', 'Tanaka', 'Reyes', 'Novak', 'Aziz'];
const PAINTS = [0x2a6fb0, 0xe5b32a, 0x2f8f6b, 0xf0eee8, 0x7a4ea3, 0xe07b39, 0x24282d];
const COUNTDOWN = 3;

export const recordKey = (seed: string, route: Route, laps: number, mode: string) => `best:${seed}:${route.id}:${route.kind === 'circuit' ? laps : 1}:${mode}`;

export class RaceSession {
  readonly course: Course;
  readonly entries: Entry[] = [];
  readonly me: Entry;
  state: 'countdown' | 'running' | 'finished' = 'countdown';
  /** Negative during the countdown. */
  clock = -COUNTDOWN - 0.6;
  wrongWay = 0;
  best: number | null;
  newBest = false;
  private key: string;
  private group = new THREE.Group();
  private gates: THREE.Group[] = [];
  private arrows: THREE.InstancedMesh;
  private ideal: Float64Array;
  private arrowWait = 0;
  private recording: number[] = [];
  private ghost: Ghost | null = null;
  private ghostView: CarView | null = null;
  onGate: (last: boolean) => void = () => {};
  onBeep: (go: boolean) => void = () => {};

  constructor(scene: THREE.Object3D, phys: Physics, private terrain: Terrain, player: Car, readonly route: Route,
    readonly options: RaceOptions, seed: string) {
    this.course = new Course(terrain.roads, route, options.laps);
    this.key = recordKey(seed, route, options.laps, options.mode);
    this.best = store.get<number | null>(this.key, null);
    const count = options.mode === 'race' ? options.opponents : 0;
    const start = (slot: number) => { const g = this.course.grid(slot); return { g, progress: new Progress(this.course, g.dist) }; };
    const base = SKILLS[options.level];
    for (let i = 0; i < count; i++) {
      const { g, progress } = start(i), k = 1 - i * 0.022; // the front row is a little quicker
      const skill: Skill = { grip: base.grip * k, top: base.top * k, decel: base.decel, throttle: base.throttle };
      const car = new Car(phys, terrain, g.x, g.z, g.heading);
      this.entries.push({
        name: NAMES[i], car, progress, view: new CarView(scene, PAINTS[i]),
        driver: new Driver(car, this.course.path, this.course.startS + g.dist, skill, (i % 2 ? 1 : -1) * (0.6 + (i % 3) * 0.6)),
      });
    }
    const { g, progress } = start(count);
    player.place(g.x, g.z, g.heading);
    this.me = { name: 'You', car: player, progress };
    this.entries.push(this.me);
    this.ideal = this.course.path.speeds(0.85, 65, 6.5);

    if (options.mode === 'trial') {
      this.ghost = store.get<Ghost | null>(this.key + ':ghost', null);
      if (this.ghost) this.ghostView = new CarView(scene, 0xffffff, true);
    }
    this.gates = [gate('Checkpoint'), gate('Checkpoint')];
    const shape = new THREE.Shape([[-1.5, 0], [0, 1.4], [1.5, 0], [1.5, 0.9], [0, 2.3], [-1.5, 0.9]].map(([x, y]) => new THREE.Vector2(x, y)));
    this.arrows = new THREE.InstancedMesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -14 }), 22);
    this.arrows.frustumCulled = false;
    this.group.add(...this.gates, this.arrows);
    scene.add(this.group);
  }

  get position() { return standings(this.entries).indexOf(this.me) + 1; }
  /** Seconds left on the start lights, or 0 once racing. */
  get lights() { return this.clock < 0 ? Math.min(COUNTDOWN, Math.ceil(-this.clock)) : 0; }
  get locked() { return this.state === 'countdown'; }

  /** Runs before each physics step. Opponents are driven here; the player's car is updated by the caller. */
  before(dt: number, wet: number, groundReady: boolean) {
    const cars = this.entries.map((e) => e.car);
    for (const e of this.entries) {
      if (!e.driver) continue;
      if (this.locked) Object.assign(e.car.controls, { throttle: 0, brake: 0, steer: 0, handbrake: true });
      else if (e.progress.finishedAt !== null && this.route.kind === 'sprint') Object.assign(e.car.controls, { throttle: 0, brake: e.car.speed > 1 ? 0.6 : 0, handbrake: true });
      else {
        e.driver.update(dt, wet, cars, true);
        if (e.car.stuck || e.driver.stuckFor > 3) {
          e.progress.resetPoint();
          e.driver.reset(this.course.startS + e.progress.dist);
        }
      }
      e.car.update(wet);
    }
    if (this.state === 'countdown' && !groundReady) return;
    const before = this.lights;
    this.clock += dt;
    if (this.clock >= 0 && this.state === 'countdown') { this.state = 'running'; this.onBeep(true); }
    else if (this.lights !== before || (this.clock < 0 && this.clock - dt <= -COUNTDOWN && this.clock > -COUNTDOWN)) this.onBeep(false);
  }

  /** Runs after each physics step. */
  after(dt: number) {
    if (this.state === 'countdown') return;
    for (const e of this.entries) {
      const passed = e.progress.update(e.car.pose.x, e.car.pose.z, this.clock);
      if (e === this.me && passed) this.onGate(e.progress.finishedAt !== null);
    }
    if (this.state !== 'running') return;
    if (this.recording.length / 7 < this.clock * GHOST_RATE) {
      const p = this.me.car.pose, r = (v: number, k: number) => Math.round(v * k) / k;
      this.recording.push(r(p.x, 100), r(p.y, 100), r(p.z, 100), r(p.qx, 1e3), r(p.qy, 1e3), r(p.qz, 1e3), r(p.qw, 1e3));
    }
    const p = this.course.at(this.me.progress.dist), c = this.me.car, h = c.heading;
    const along = (Math.sin(h) * p.tx + Math.cos(h) * p.tz) * c.speed;
    this.wrongWay = along < -2.5 ? this.wrongWay + dt : 0;
    if (this.me.progress.finishedAt !== null) this.finish();
  }

  private finish() {
    this.state = 'finished';
    const t = this.me.progress.finishedAt!;
    if (this.best === null || t < this.best) {
      this.newBest = true;
      store.set(this.key, t);
      if (this.options.mode === 'trial') store.set(this.key + ':ghost', { time: t, data: this.recording } satisfies Ghost);
    }
  }

  resetPlayer() {
    if (this.locked) return;
    const r = this.me.progress.resetPoint();
    this.me.car.place(r.x, r.z, r.heading);
  }

  render(dt: number, alpha: number, origin: { x: number; z: number }, night: number) {
    for (const e of this.entries) e.view?.update(e.car, alpha, origin, night);
    const c = this.course, pr = this.me.progress;
    this.gates.forEach((g, i) => {
      const k = pr.gate + i;
      g.visible = k < c.gates.length;
      if (!g.visible) return;
      if (g.userData.k !== k) {
        const p = c.at(c.gates[k]);
        g.userData = { ...g.userData, k, x: p.x, z: p.z, y: this.terrain.height(p.x, p.z) };
        g.rotation.y = Math.atan2(p.tx, p.tz);
        g.userData.finish.visible = k === c.gates.length - 1;
        g.userData.plain.visible = !g.userData.finish.visible;
      }
      g.position.set(g.userData.x - origin.x, g.userData.y, g.userData.z - origin.z);
    });

    this.arrowWait -= dt;
    this.arrows.visible = this.state !== 'finished';
    this.arrows.position.set(this.arrows.userData.x - origin.x || 0, 0, this.arrows.userData.z - origin.z || 0);
    if (this.arrowWait <= 0 && this.arrows.visible) {
      this.arrowWait = 0.1;
      const gap = 14, first = Math.ceil((pr.dist + 10) / gap), o = c.at(pr.dist);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color(), one = new THREE.Vector3(1, 1, 1);
      for (let i = 0; i < this.arrows.count; i++) {
        const d = (first + i) * gap, p = c.at(d), y = this.terrain.roads.nearest(p.x, p.z, 40).y;
        const show = d < c.total;
        m.compose(new THREE.Vector3(p.x - o.x, y + 0.1, p.z - o.z), q.setFromAxisAngle(up, Math.atan2(p.tx, p.tz)), show ? one : new THREE.Vector3(0, 0, 0));
        this.arrows.setMatrixAt(i, m);
        const over = this.me.car.speed - this.ideal[c.path.idx(Math.round((c.startS + d) / c.path.ds))];
        this.arrows.setColorAt(i, col.set(over > 6 ? 0xc9321e : over > 0 ? 0xd9a02a : 0xd8dcdc));
      }
      this.arrows.instanceMatrix.needsUpdate = true; this.arrows.instanceColor!.needsUpdate = true;
      this.arrows.userData = { x: o.x, z: o.z };
      this.arrows.position.set(o.x - origin.x, 0, o.z - origin.z);
    }

    if (this.ghostView && this.ghost) {
      const d = this.ghost.data, t = Math.max(0, this.clock) * GHOST_RATE, i = Math.min(Math.floor(t), d.length / 7 - 2);
      this.ghostView.group.visible = i >= 0 && this.clock < this.ghost.time;
      if (i >= 0) {
        const at = (k: number): Pose => ({ x: d[k], y: d[k + 1], z: d[k + 2], qx: d[k + 3], qy: d[k + 4], qz: d[k + 5], qw: d[k + 6] });
        this.ghostView.update({ prev: at(i * 7), pose: at((i + 1) * 7), steerAngle: 0, spin: t, wheelLen: [REST, REST, REST, REST].map((r) => r * 0.7), braking: false }, Math.min(1, t - i), origin, 0);
      }
    }
  }

  dispose() {
    for (const e of this.entries) if (e !== this.me) { e.car.dispose(); e.view!.dispose(); }
    this.ghostView?.dispose();
    this.arrows.dispose();
    this.group.removeFromParent();
  }
}

/** Timing gantry over the road: steel lattice, a printed banner, chequered for the finish. */
export function gate(text: string) {
  const g = new THREE.Group(), steel = new THREE.MeshStandardMaterial({ color: 0x8d9194, roughness: 0.45, metalness: 0.85 });
  const bar = (w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), steel);
    m.position.set(x, y, z); m.rotation.z = tilt; m.castShadow = true; g.add(m);
  };
  for (const x of [-6.5, 6.5]) {
    for (const o of [-0.16, 0.16]) for (const z of [-0.16, 0.16]) bar(0.05, 6.4, 0.05, x + o, 3.2, z);
    for (let y = 0.4; y < 6.2; y += 0.5) bar(0.03, 0.58, 0.03, x, y, 0.16, (y * 2) % 2 < 1 ? 0.7 : -0.7);
    bar(0.9, 0.12, 0.9, x, 0.06, 0);
  }
  for (const y of [5.05, 6.35]) bar(13.2, 0.06, 0.06, 0, y, 0);
  const print = (chequered: boolean) => canvasTexture(1024, 96, (c) => {
    c.fillStyle = '#e9e7df'; c.fillRect(0, 0, 1024, 96);
    if (chequered) for (let i = 0; i < 44; i++) for (let j = 0; j < 4; j++) { if ((i + j) % 2) { c.fillStyle = '#17181a'; c.fillRect(i * 24, j * 24, 24, 24); } }
    if (chequered) { c.fillStyle = '#e9e7df'; c.fillRect(372, 0, 280, 96); }
    c.fillStyle = '#17181a'; c.font = '600 62px "Overpass Variable", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(chequered ? 'Finish' : text, 512, 54);
  });
  const banner = (chequered: boolean) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(12.6, 1.18, 0.05), new THREE.MeshStandardMaterial({ map: print(chequered), roughness: 0.8 }));
    m.position.y = 5.7; m.castShadow = true; g.add(m);
    return m;
  };
  const plain = banner(false), finish = banner(true);
  finish.visible = false;
  g.userData = { finish, plain };
  return g;
}

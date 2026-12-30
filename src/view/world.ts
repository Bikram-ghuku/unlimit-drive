import * as THREE from 'three';
import { CHUNK, ITEM, type Kind, KINDS, LOD_CELLS, type MeshData, type Terrain } from '../world/terrain';
import type { CampusNet } from '../world/campus';
import type { CampusView } from './campus';
import type { Jobs } from '../world/jobs';
import { along, type Edge, FORECOURT_LEN, reach, type RoadKind, ROADS, CELL } from '../world/roads';
import { type Model, sceneryModels, tint } from './models';
import { grassField, groundMaterial } from './ground';
import { type Photos, roadSurface } from './textures';

export interface Quality { view: number; detail: number; trees: number; pixelRatio: number; shadows: number; traffic: number;
  /** share of grass tufts drawn, 0 to 1 */ grass: number; /** glare and edge smoothing */ post: boolean }
export const QUALITY: Record<'low' | 'medium' | 'high', Quality> = {
  low: { view: 3, detail: 1, trees: 1, pixelRatio: 0.8, shadows: 0, traffic: 4, grass: 0, post: false },
  medium: { view: 4, detail: 1, trees: 2, pixelRatio: 1, shadows: 1024, traffic: 6, grass: 0.2, post: false },
  high: { view: 6, detail: 1, trees: 3, pixelRatio: 1.25, shadows: 2048, traffic: 8, grass: 0.6, post: true },
};
interface Tile { cx: number; cz: number; group: THREE.Group; lod: number; trees: boolean; busy: boolean }

/** Streams ground, scenery and roads around the player. */
export class WorldView {
  /** Children sit at absolute position minus the physics origin. */
  readonly statics = new THREE.Group();
  readonly glow = new THREE.MeshStandardMaterial({ color: 0x151b20, roughness: 0.06, metalness: 0.2, emissive: 0xffb45e, emissiveIntensity: 0 });
  private road = {} as Record<RoadKind, THREE.MeshStandardMaterial>;
  private tiles = new Map<string, Tile>();
  private roads = new Map<string, THREE.Object3D>();
  private pads = new Map<string, THREE.Mesh>();
  private index = LOD_CELLS.map(gridIndex);
  private ground: THREE.MeshStandardMaterial;
  private field = grassField();
  private padMat: THREE.MeshStandardMaterial;
  private models: Record<Kind, Model>;
  private ready: (() => void)[] = [];
  private cx = 0; private cz = 0;

  constructor(scene: THREE.Scene, private terrain: Terrain, private jobs: Jobs, private origin: { x: number; z: number }, public quality: Quality, photos: Photos) {
    scene.add(this.statics);
    this.ground = groundMaterial(photos); this.models = sceneryModels(photos);
    const o = { roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 };
    const bumps = (u: number, v: number) => { const t = photos.asphalt_n.clone(); t.repeat.set(u, v); return t; };
    for (const kind of Object.keys(ROADS) as RoadKind[]) {
      const map = roadSurface(photos.asphalt, kind);
      map.repeat.y = 0.5; // the drawing covers 24 m
      this.road[kind] = new THREE.MeshStandardMaterial({ ...o, map, normalMap: bumps(Math.round(ROADS[kind].half * 0.8), 5), normalScale: new THREE.Vector2(0.7, 0.7) });
    }
    const plain = roadSurface(photos.asphalt, 'plain');
    plain.repeat.set(0.1, 1 / 12);
    this.padMat = new THREE.MeshStandardMaterial({ ...o, map: plain, normalMap: bumps(0.4, 0.4), normalScale: new THREE.Vector2(0.7, 0.7), polygonOffsetFactor: -3, polygonOffsetUnits: -8 });
  }

  shift(d: { x: number; z: number }) {
    for (const c of this.statics.children) { c.position.x -= d.x; c.position.z -= d.z; }
  }

  set wet(w: number) {
    for (const m of [...Object.values(this.road), this.padMat]) { m.roughness = 0.9 - w * 0.68; m.color.setScalar(1 - w * 0.45); m.normalScale.setScalar(0.7 - w * 0.5); }
  }
  /** True once the ground close to the player is on screen. */
  get settled() {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (this.tiles.get(`${this.cx + a},${this.cz + b}`)?.lod !== 0) return false;
    return true;
  }
  get stats() { return { tiles: this.tiles.size, roads: this.roads.size, pending: this.jobs.pending }; }

  private ring(cx: number, cz: number) { return Math.max(Math.abs(cx - this.cx), Math.abs(cz - this.cz)); }

  update(x: number, z: number) {
    const q = this.quality, V = q.view;
    this.cx = Math.floor(x / CHUNK); this.cz = Math.floor(z / CHUNK);
    for (let a = -V; a <= V; a++) for (let b = -V; b <= V; b++) {
      if (a * a + b * b > (V + 0.5) ** 2) continue;
      const cx = this.cx + a, cz = this.cz + b, key = `${cx},${cz}`, r = Math.max(Math.abs(a), Math.abs(b));
      let t = this.tiles.get(key);
      if (!t) this.tiles.set(key, (t = { cx, cz, group: new THREE.Group(), lod: -1, trees: false, busy: false }));
      const lod = r <= q.detail ? 0 : r <= q.detail + 2 ? 1 : 2, trees = r <= q.trees;
      // One ring of tolerance before losing detail, so borders don't flicker.
      const keep = t.lod >= 0 && t.lod < lod && r <= [q.detail + 1, q.detail + 3][t.lod];
      if (!t.busy && ((t.lod !== lod && !keep) || (trees && !t.trees))) this.request(t, keep ? t.lod : lod, trees || (t.trees && r <= q.trees + 1));
    }
    for (const [key, t] of this.tiles) if (this.ring(t.cx, t.cz) > V + 1) {
      this.clear(t.group); t.group.removeFromParent(); this.tiles.delete(key);
    }
    for (let i = 0; i < 2 && this.ready.length; i++) this.ready.shift()!();
    this.updateRoads(x, z);
  }

  private request(t: Tile, lod: number, trees: boolean) {
    t.busy = true;
    const alive = () => this.tiles.get(`${t.cx},${t.cz}`) === t;
    this.jobs.mesh(t.cx, t.cz, lod, trees, () => (alive() ? this.ring(t.cx, t.cz) : Infinity), (d) => {
      if (!d) { t.busy = false; return; }
      this.ready.push(() => { t.busy = false; if (alive()) this.build(t, d, lod, trees); });
    });
  }

  private build(t: Tile, d: MeshData, lod: number, trees: boolean) {
    this.clear(t.group);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
    g.setAttribute('tint', new THREE.BufferAttribute(d.tint, 4, true));
    g.setAttribute('splat', new THREE.BufferAttribute(d.splat, 4, true));
    g.setIndex(this.index[lod]);
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.ground);
    mesh.receiveShadow = lod === 0;
    t.group.add(mesh);
    const share = this.quality.grass, blades = d.grass ? Math.floor((d.grass.length / 4) * share) : 0;
    if (d.grass && blades) {
      const f = new THREE.InstancedBufferGeometry();
      f.index = this.field.geometry.index; f.attributes = { ...this.field.geometry.attributes };
      f.setAttribute('inst', new THREE.InstancedBufferAttribute(d.grass.slice(0, blades * 4), 4)); f.instanceCount = blades;
      f.boundingSphere = g.boundingSphere;
      const tufts = new THREE.Mesh(f, this.field.material);
      tufts.receiveShadow = true;
      t.group.add(tufts);
    }
    const m = new THREE.Matrix4(), rot = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    for (const k of KINDS) {
      const a = d.scenery?.[k];
      if (!a) continue;
      if (k === 'post' && lod > 0) continue;
      const model = this.models[k], n = a.length / ITEM, inst = new THREE.InstancedMesh((lod > 0 && model.lite) || model.full, model.material, n);
      for (let i = 0; i < n; i++) {
        const o = i * ITEM, s = a[o + 3];
        m.compose(new THREE.Vector3(a[o], a[o + 1], a[o + 2]), rot.setFromAxisAngle(up, a[o + 4]), new THREE.Vector3(s, s, s));
        inst.setMatrixAt(i, m);
        inst.setColorAt(i, tint[k](a[o + 5], c));
      }
      inst.castShadow = model.shadow && lod === 0; inst.receiveShadow = true;
      inst.computeBoundingSphere();
      t.group.add(inst);
      const gg = model.glow;
      if (gg) {
        const lit = new THREE.InstancedMesh(gg, this.glow, n);
        lit.instanceMatrix = inst.instanceMatrix;
        lit.boundingSphere = inst.boundingSphere;
        t.group.add(lit);
      }
    }
    t.lod = lod; t.trees = trees;
    t.group.position.set(t.cx * CHUNK - this.origin.x, 0, t.cz * CHUNK - this.origin.z);
    this.statics.add(t.group);
  }

  private clear(g: THREE.Group) {
    for (const c of [...g.children] as THREE.Mesh[]) {
      if ((c as THREE.InstancedMesh).isInstancedMesh) (c as THREE.InstancedMesh).dispose();
      else {
        // Index and tuft shape are shared between tiles; only free what belongs to this one.
        c.geometry.index = null;
        for (const k of ['position', 'normal', 'uv']) if (c.geometry.attributes.inst) delete (c.geometry.attributes as Record<string, unknown>)[k];
        c.geometry.dispose();
      }
      g.remove(c);
    }
  }

  private campus: CampusView | null = null;
  /** The fixed map's roads and buildings are drawn in large joined pieces. */
  useCampus(C: typeof CampusView) {
    this.campus = new C(this.terrain.roads as CampusNet, this.statics, this.origin, this.road, this.padMat, (e) => this.ribbon(e));
  }

  private updateRoads(x: number, z: number) {
    if (this.terrain.fixed) { this.campus?.update(x, z, (this.quality.view + 0.5) * CHUNK, this.glow.emissiveIntensity); return; }
    const far = (this.quality.view + 0.5) * CHUNK, net = this.terrain.roads;
    const want = new Set<string>(), nodes = new Set<string>();
    let built = 0;
    const i0 = Math.floor((x - far) / CELL) - 1, i1 = Math.floor((x + far) / CELL);
    const j0 = Math.floor((z - far) / CELL) - 1, j1 = Math.floor((z + far) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      for (const d of [0, 1] as const) {
        if (!net.hasEdge(i, j, d)) continue;
        const key = `${i},${j},${d}`;
        want.add(key);
        if (this.roads.has(key) || built > 2) continue;
        built++;
        const m = this.ribbon(net.edge(i, j, d)!);
        this.roads.set(key, m); this.statics.add(m);
      }
      const nk = `${i},${j}`;
      nodes.add(nk);
      if (!this.pads.has(nk) && net.neighbours(i, j).length) {
        const p = net.node(i, j), m = new THREE.Mesh(padGeometry(net.padR(i, j)), this.padMat);
        m.position.set(p.x - this.origin.x, net.nodeY(i, j) + 0.05, p.z - this.origin.z);
        m.receiveShadow = true;
        this.pads.set(nk, m); this.statics.add(m);
      }
    }
    for (const [k, m] of this.roads) if (!want.has(k)) { for (const q of [m, ...m.children]) (q as THREE.Mesh).geometry.dispose(); m.removeFromParent(); this.roads.delete(k); }
    for (const [k, m] of this.pads) if (!nodes.has(k)) { m.removeFromParent(); this.pads.delete(k); }
  }

  private ribbon(e: Edge) {
    const pos = new Float32Array(e.n * 6), uv = new Float32Array(e.n * 4), nor = new Float32Array(e.n * 6), idx: number[] = [];
    for (let q = 0; q < e.n; q++) {
      const a = Math.max(0, q - 1), b = Math.min(e.n - 1, q + 1);
      const tx = e.x[b] - e.x[a], tz = e.z[b] - e.z[a], l = Math.hypot(tx, tz);
      for (const s of [0, 1]) {
        const o = (s ? 1 : -1) * e.half, p = (q * 2 + s) * 3;
        pos[p] = e.x[q] - (tz / l) * o - e.x[0]; pos[p + 1] = e.y[q] + 0.02; pos[p + 2] = e.z[q] + (tx / l) * o - e.z[0];
        nor[p + 1] = 1;
        uv[(q * 2 + s) * 2] = s; uv[(q * 2 + s) * 2 + 1] = (q * e.ds) / 12;
      }
      if (q) { const k = q * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, this.road[e.kind]);
    m.position.set(e.x[0] - this.origin.x, 0, e.z[0] - this.origin.z);
    m.receiveShadow = true;
    if (e.station >= 0) m.add(this.forecourt(e));
    return m;
  }

  /** Paving between the road and a fuel station, following the road's height. */
  private forecourt(e: Edge) {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [], L = FORECOURT_LEN + 9, side = e.stationSide;
    for (let k = 0, s = -L; s <= L; s++, k++) {
      for (const off of [e.half - 0.1, reach(e, e.station + s, side)]) {
        const p = along(e, e.station + s, off * side);
        pos.push(p.x - e.x[0], p.y + 0.015, p.z - e.z[0]); uv.push(off, s);
      }
      if (k) { const a = k * 2; side > 0 ? idx.push(a - 2, a - 1, a, a - 1, a + 1, a) : idx.push(a - 2, a, a - 1, a - 1, a, a + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setIndex(idx);
    const m = new THREE.Mesh(g, this.padMat);
    m.receiveShadow = true;
    return m;
  }
}

const pads = new Map<number, THREE.BufferGeometry>();
function padGeometry(radius: number) {
  let g = pads.get(radius);
  if (g) return g;
  g = new THREE.CircleGeometry(radius, 32).rotateX(-Math.PI / 2);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i), p.getZ(i));
  pads.set(radius, g);
  return g;
}

function gridIndex(n: number) {
  const w = n + 1, idx: number[] = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const a = r * w + c;
    idx.push(a, a + w, a + 1, a + w, a + w + 1, a + 1);
  }
  const base = w * w;
  const strip = (s: number, top: (q: number) => number, flip: boolean) => {
    for (let q = 0; q < n; q++) {
      const a = top(q), b = top(q + 1), c = base + s * w + q, d = c + 1;
      flip ? idx.push(a, c, b, b, c, d) : idx.push(a, b, c, b, d, c);
    }
  };
  strip(0, (q) => q, false); strip(1, (q) => n * w + q, true);
  strip(2, (q) => q * w, true); strip(3, (q) => q * w + n, false);
  return new THREE.BufferAttribute(new Uint16Array(idx), 1);
}

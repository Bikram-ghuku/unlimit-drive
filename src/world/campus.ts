import data from './campus.json';
import { clamp, noise } from './noise';
import { CAMPUS_SEED, CHUNK, type FixedMap } from './terrain';
import { bounds, type Edge, type Node, RoadNet, type RoadKind, type Station, stationOf } from './roads';

// The fixed map of IIT Kharagpur, made from OpenStreetMap by scripts/campus.mjs.

export interface Building { /** corners x, z, x, z... anticlockwise */ p: number[]; height: number; floors: number; main: boolean; x: number; z: number; r: number }

const KINDS: { kind: RoadKind; half: number }[] = [{ kind: 'main', half: 5 }, { kind: 'main', half: 4.2 }, { kind: 'country', half: 2.6 }];
const STEP = 4;

export const FLOOR = 3.4;
export const buildings: Building[] = data.buildings.map(([floors, ...p]) => {
  let x = 0, z = 0, r = 0;
  for (let i = 0; i < p.length; i += 2) { x += (p[i] * 2) / p.length; z += (p[i + 1] * 2) / p.length; }
  for (let i = 0; i < p.length; i += 2) r = Math.max(r, Math.hypot(p[i] - x, p[i + 1] - z));
  return { p, floors, height: floors * FLOOR + 0.7, main: within(p, data.tower[0], data.tower[1]), x, z, r };
});
/** The clock tower over the Main Building's entrance. */
export const tower = { x: data.tower[0], z: data.tower[1], half: 4.5, height: 34, turn: 0 };
{ // stands square to the nearest wall
  const { p } = buildings.find((b) => b.main)!;
  let best = Infinity;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length, d = segment(tower.x, tower.z, p[i], p[i + 1], p[j], p[j + 1]);
    if (d < best) { best = d; tower.turn = Math.atan2(p[j] - p[i], p[j + 1] - p[i + 1]); }
  }
}
/** Playing fields, kept clear of trees. */
export const fields: number[][] = data.open;
export const labels = data.labels as [string, number, number][];
/** Where a first visit begins, and a point to look towards. */
export const start = { x: data.start[0], z: data.start[1], tx: data.start[2], tz: data.start[3] };

function segment(x: number, z: number, ax: number, az: number, bx: number, bz: number) {
  const vx = bx - ax, vz = bz - az, t = clamp(((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1), 0, 1);
  return Math.hypot(ax + vx * t - x, az + vz * t - z);
}
export function within(p: number[], x: number, z: number) {
  let r = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2)
    if ((p[i + 1] > z) !== (p[j + 1] > z) && x < ((p[j] - p[i]) * (z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) r = !r;
  return r;
}
/** Is there a building within `gap` metres, or a playing field here? */
export function occupied(x: number, z: number, gap: number) {
  for (const b of buildings) {
    if (Math.hypot(b.x - x, b.z - z) > b.r + gap) continue;
    if (within(b.p, x, z)) return true;
    for (let i = 0, n = b.p.length; i < n; i += 2) if (segment(x, z, b.p[i], b.p[i + 1], b.p[(i + 2) % n], b.p[(i + 3) % n]) < gap) return true;
  }
  return fields.some((f) => within(f, x, z));
}

/** Kharagpur is flat: a metre or two of rise across the whole campus. */
export const campusHeight = (x: number, z: number) => 6 + noise(CAMPUS_SEED, x / 900, z / 900) * 1.5;

export class CampusNet extends RoadNet {
  override readonly trim = 10;
  override readonly journey = 24;
  override readonly races = data.races.map((r) => ({ name: r.name, kind: r.kind as 'circuit' | 'sprint', laps: r.laps, nodes: r.n.map((i): Node => [i, 0]) }));
  readonly all: Edge[];
  private links = new Map<number, { to: Node; edge: Edge; reversed: boolean }[]>();
  private stations: Station[];

  constructor() {
    super(CAMPUS_SEED, campusHeight);
    this.all = data.roads.map((r, i) => this.lay(r, i));
    for (const [i, s, side] of data.stations) { this.all[i].station = Math.min(s, this.all[i].len - 30); this.all[i].stationSide = side; }
    this.stations = this.all.flatMap((e) => stationOf(e) ?? []);
    for (const e of this.all) for (const [from, to, reversed] of [[e.a, e.b, false], [e.b, e.a, true]] as [Node, Node, boolean][]) {
      const l = this.links.get(from[0]) ?? []; l.push({ to, edge: e, reversed }); this.links.set(from[0], l);
    }
  }

  private lay([type, a, b, ...mid]: number[], i: number): Edge {
    const A = this.node(a), B = this.node(b);
    let p: [number, number][] = [[A.x, A.z]];
    for (let q = 0; q < mid.length; q += 2) p.push([mid[q], mid[q + 1]]);
    p.push([B.x, B.z]);
    for (let pass = 0; pass < 2 && p.length > 2; pass++) { // round the corners off
      const o = [p[0]];
      for (let q = 1; q < p.length; q++) {
        const [u, v] = [p[q - 1], p[q]], k = Math.min(0.25, 6 / Math.hypot(v[0] - u[0], v[1] - u[1]));
        if (q > 1) o.push([u[0] + (v[0] - u[0]) * k, u[1] + (v[1] - u[1]) * k]);
        if (q < p.length - 1) o.push([v[0] + (u[0] - v[0]) * k, v[1] + (u[1] - v[1]) * k]);
      }
      p = [...o, p[p.length - 1]];
    }
    const s = [0];
    for (let q = 1; q < p.length; q++) s.push(s[q - 1] + Math.hypot(p[q][0] - p[q - 1][0], p[q][1] - p[q - 1][1]));
    const len = s[s.length - 1], n = Math.max(2, Math.round(len / STEP)) + 1, ds = len / (n - 1);
    const x = new Float64Array(n), z = new Float64Array(n), y = new Float64Array(n);
    for (let q = 0, m = 0; q < n; q++) {
      while (m < s.length - 2 && s[m + 1] < q * ds) m++;
      const f = clamp((q * ds - s[m]) / (s[m + 1] - s[m]), 0, 1);
      x[q] = p[m][0] + (p[m + 1][0] - p[m][0]) * f; z[q] = p[m][1] + (p[m + 1][1] - p[m][1]) * f;
      y[q] = campusHeight(x[q], z[q]);
    }
    return { key: `c${i}`, i: a, j: 0, d: 0, a: [a, 0], b: [b, 0], n, x, z, y, ds, len, ...KINDS[type], station: -1, stationSide: 1, ...bounds(x, z) };
  }

  override node(i: number) { return { x: data.nodes[i * 2], z: data.nodes[i * 2 + 1] }; }
  override nodeY(i: number) { const p = this.node(i); return campusHeight(p.x, p.z); }
  override padR(i: number) { return Math.max(...this.links.get(i)!.map((l) => l.edge.half)) * 1.25; }
  override isVillage() { return false; }
  override neighbours(i: number): Node[] { return this.links.get(i)!.map((l) => l.to); }
  override between(a: Node, b: Node) { return this.links.get(a[0])?.find((l) => l.to[0] === b[0]) ?? null; }
  override nodeNear(x: number, z: number, spread = 0): Node {
    for (let k = 0; spread && k < 40; k++) {
      const i = Math.floor((Math.random() * data.nodes.length) / 2), p = this.node(i);
      if (k === 39 || Math.hypot(p.x - x, p.z - z) < 650) return [i, 0];
    }
    let best = 0, far = Infinity;
    for (let i = 0; i < data.nodes.length / 2; i++) { const p = this.node(i), d = Math.hypot(p.x - x, p.z - z); if (d < far) { far = d; best = i; } }
    return [best, 0];
  }
  override near(x0: number, z0: number, x1: number, z1: number, r: number) {
    return this.all.filter((e) => e.maxX >= x0 - r && e.minX <= x1 + r && e.maxZ >= z0 - r && e.minZ <= z1 + r);
  }
  override stationNear(x: number, z: number) {
    const d = (s: Station) => Math.hypot(s.x - x, s.z - z);
    return this.stations.reduce((m, s) => (d(s) < d(m) ? s : m));
  }
}

/** Building walls whose middle lies in a chunk, for collisions. */
function walls(cx: number, cz: number) {
  const out: number[] = [], X = cx * CHUNK, Z = cz * CHUNK;
  const ring = (p: number[], height: number) => {
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length, x = (p[i] + p[j]) / 2, z = (p[i + 1] + p[j + 1]) / 2, dx = p[j] - p[i], dz = p[j + 1] - p[i + 1];
      if (Math.floor(x / CHUNK) === cx && Math.floor(z / CHUNK) === cz) out.push(x - X, z - Z, Math.hypot(dx, dz) / 2, height, Math.atan2(dx, dz));
    }
  };
  for (const b of buildings) if (Math.abs(b.x - X - CHUNK / 2) < CHUNK / 2 + b.r && Math.abs(b.z - Z - CHUNK / 2) < CHUNK / 2 + b.r) ring(b.p, b.height);
  return new Float32Array(out);
}

const outline = (list: number[][]) => {
  const o = new Path2D();
  for (const p of list) { for (let i = 0; i < p.length; i += 2) i ? o.lineTo(p[i], p[i + 1]) : o.moveTo(p[0], p[1]); o.closePath(); }
  return o;
};
let plan: FixedMap['plan'] | null = null;
export const campusMap = (): FixedMap => ({
  roads: new CampusNet(), height: campusHeight, occupied, walls, start, labels,
  get plan() { return (plan ??= { buildings: outline(buildings.map((b) => b.p)), fields: outline(fields) }); },
});

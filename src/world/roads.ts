import { clamp, rand, smoothstep } from './noise';

/** Size of one road-network cell: one junction per cell. */
export const CELL = 600;
/** Half-width of an ordinary main road. Distances from `Terrain.sample` are scaled so every road's edge sits here. */
export const ROAD_HALF = 5;
export type RoadKind = 'highway' | 'main' | 'country' | 'track';
/** Half-width in metres, and the speed traffic keeps to in m/s. */
export const ROADS: Record<RoadKind, { half: number; limit: number }> = {
  highway: { half: 9.5, limit: 28 }, // two lanes each way
  main: { half: 5, limit: 18 },
  country: { half: 3.6, limit: 14 }, // narrow, no centre line
  track: { half: 3.1, limit: 9 }, // gravel
};
/** Every HIGHWAY_EVERY-th line of the road grid is a highway, unbroken in both directions. */
const HIGHWAY_EVERY = 5;
/** How far right of the centre to drive on a road of this half-width. */
export const laneOf = (half: number, inner = false) => (half > 7 ? (inner ? 2.7 : 6.3) : half * 0.48);
/** Fuel station forecourt: depth beyond the road edge, and half its length along the road. */
export const FORECOURT = 20, FORECOURT_LEN = 20;
/** Road height is constant this close to a junction so crossing roads line up. */
const NODE_FLAT = 24;
const STEP = 6;
export const ROAD_MIN_Y = 2.5;

/** A junction: its cell in the endless world, or [index, 0] on a fixed map. */
export type Node = [number, number];

export interface Edge {
  key: string;
  i: number; j: number;
  /** 0 = towards +x neighbour, 1 = towards +z neighbour */
  d: 0 | 1;
  /** The junctions at each end. */
  a: Node; b: Node;
  n: number;
  x: Float64Array; z: Float64Array; y: Float64Array;
  /** spacing between points (uniform) */
  ds: number;
  len: number;
  kind: RoadKind; half: number;
  /** Distance along the road of a fuel station, or -1; and which side it is on (1 = right). */
  station: number; stationSide: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  /** bounding boxes of runs of BLOCK segments: minX, maxX, minZ, maxZ */
  blocks: Float64Array;
}
const BLOCK = 8;

export interface Hit { dist: number; y: number; s: number; edge: Edge | null;
  /** 1 = right of the road, -1 = left */ side: number }

/** Paved distance from the road's centre at a point along it, including any forecourt. */
export function reach(e: Edge, s: number, side: number) {
  return e.half + (e.station >= 0 && side === e.stationSide ? FORECOURT * smoothstep(FORECOURT_LEN + 9, FORECOURT_LEN, Math.abs(s - e.station)) : 0);
}

/** Place and direction on a road, `off` metres right of its centre. */
export function along(e: Edge, s: number, off = 0) {
  const f = clamp(s / e.ds, 0, e.n - 1.001), q = Math.floor(f), t = f - q;
  const tx = e.x[q + 1] - e.x[q], tz = e.z[q + 1] - e.z[q], l = Math.hypot(tx, tz);
  return { x: e.x[q] + tx * t - (tz / l) * off, z: e.z[q] + tz * t + (tx / l) * off, y: e.y[q] + (e.y[q + 1] - e.y[q]) * t, tx: tx / l, tz: tz / l };
}

export interface Station { x: number; z: number; y: number; /** direction the shop faces, towards the road */ face: number; edge: Edge }
export function stationOf(e: Edge): Station | null {
  if (e.station < 0) return null;
  const p = along(e, e.station, e.stationSide * (e.half + 11));
  return { x: p.x, z: p.z, y: p.y, face: Math.atan2(p.tz * e.stationSide, -p.tx * e.stationSide), edge: e };
}

export class RoadNet {
  /** Distance from a junction where paths start to cut the corner. */
  readonly trim: number = 26;
  /** Junctions in a traffic car's journey. */
  readonly journey: number = 7;
  /** Races laid out by hand; null when they are made up from the world's seed. */
  readonly races: { name: string; kind: 'circuit' | 'sprint'; laps: number; nodes: Node[] }[] | null = null;
  private edges = new Map<string, Edge | null>();
  constructor(readonly seed: number, private base: (x: number, z: number) => number) {}

  node(i: number, j: number): { x: number; z: number } {
    return {
      x: (i + 0.5 + (rand(this.seed, i, j, 1) - 0.5) * 0.5) * CELL,
      z: (j + 0.5 + (rand(this.seed, i, j, 2) - 0.5) * 0.5) * CELL,
    };
  }

  nodeY(i: number, j: number): number {
    const { x, z } = this.node(i, j);
    let s = 0;
    for (const [a, b] of [[0, 0], [70, 0], [-70, 0], [0, 70], [0, -70]]) s += this.base(x + a, z + b);
    const y = s / 5;
    // Keep mountain junctions lower than the peaks so passes stay drivable.
    return Math.max(ROAD_MIN_Y, y > 45 ? 45 + (y - 45) * 0.4 : y);
  }

  /** A junction close to a point; `spread` picks at random from further away. */
  nodeNear(x: number, z: number, spread = 0): Node {
    const pick = () => Math.round((Math.random() * 2 - 1) * spread);
    return [Math.floor(x / CELL) + pick(), Math.floor(z / CELL) + pick()];
  }

  isVillage(i: number, j: number) { return rand(this.seed, i, j, 5) < 0.38; }

  kind(i: number, j: number, d: number): RoadKind {
    const line = (d ? i : j) + Math.floor(rand(this.seed, d, 7, 40) * HIGHWAY_EVERY);
    if (((line % HIGHWAY_EVERY) + HIGHWAY_EVERY) % HIGHWAY_EVERY === 0) return 'highway';
    const r = rand(this.seed, i, j, 42 + d);
    return r < 0.42 ? 'main' : r < 0.82 ? 'country' : 'track';
  }

  /** Radius of the paved circle at a junction. */
  padR(i: number, j: number): number { return this.kind(i, j, 0) === 'highway' || this.kind(i, j, 1) === 'highway' ? 18 : 14; }

  /** Closest fuel station, searching outwards a ring of junctions at a time. */
  stationNear(x: number, z: number, rings = 7): Station | null {
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    let best: Station | null = null, far = Infinity;
    for (let r = 0; r <= rings && far > (r - 1.5) * CELL; r++) for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r) continue;
      for (const d of [0, 1] as const) {
        const e = this.edge(i, j, d), s = e && stationOf(e), w = s ? Math.hypot(s.x - x, s.z - z) : Infinity;
        if (w < far) { best = s; far = w; }
      }
    }
    return best;
  }

  hasEdge(i: number, j: number, d: number) { return this.kind(i, j, d) === 'highway' || rand(this.seed, i, j, 10 + d) > 0.14; }

  /** Neighbouring junctions reachable by road. */
  neighbours(i: number, j: number): [number, number][] {
    const out: [number, number][] = [];
    if (this.hasEdge(i, j, 0)) out.push([i + 1, j]);
    if (this.hasEdge(i, j, 1)) out.push([i, j + 1]);
    if (this.hasEdge(i - 1, j, 0)) out.push([i - 1, j]);
    if (this.hasEdge(i, j - 1, 1)) out.push([i, j - 1]);
    return out;
  }

  between(a: [number, number], b: [number, number]): { edge: Edge; reversed: boolean } | null {
    const reversed = b[0] < a[0] || b[1] < a[1];
    const [p, q] = reversed ? [b, a] : [a, b];
    const edge = this.edge(p[0], p[1], q[0] > p[0] ? 0 : 1);
    return edge && { edge, reversed };
  }

  edge(i: number, j: number, d: 0 | 1): Edge | null {
    const key = `${i},${j},${d}`;
    let e = this.edges.get(key);
    if (e === undefined) {
      if (this.edges.size > 3000) this.edges.clear();
      e = this.hasEdge(i, j, d) ? this.build(key, i, j, d) : null;
      this.edges.set(key, e);
    }
    return e;
  }

  private heading(i: number, j: number, d: number) {
    return (d ? Math.PI / 2 : 0) + (rand(this.seed, i, j, 20 + d) - 0.5) * (this.kind(i, j, d) === 'highway' ? 0.2 : 0.7);
  }

  private build(key: string, i: number, j: number, d: 0 | 1): Edge {
    const bi = d ? i : i + 1, bj = d ? j + 1 : j;
    const a = this.node(i, j), b = this.node(bi, bj);
    const ha = this.heading(i, j, d), hb = this.heading(bi, bj, d);
    const dist = Math.hypot(b.x - a.x, b.z - a.z), k = dist * 0.36;
    const c1x = a.x + Math.cos(ha) * k, c1z = a.z + Math.sin(ha) * k;
    const c2x = b.x - Math.cos(hb) * k, c2z = b.z - Math.sin(hb) * k;
    const nx = -(b.z - a.z) / dist, nz = (b.x - a.x) / dist;
    const kind = this.kind(i, j, d), swing = rand(this.seed, i, j, 30 + d);
    const amp = kind === 'highway' ? 2 + 5 * swing : kind === 'country' ? 16 + 26 * swing : 10 + 28 * swing;
    const waves = 1 + Math.floor(rand(this.seed, i, j, 32 + d) * 2);
    const phase = rand(this.seed, i, j, 34 + d) * Math.PI * 2;

    // Dense samples of the curve, then resampled to even spacing.
    const M = 240, px = new Float64Array(M + 1), pz = new Float64Array(M + 1), ps = new Float64Array(M + 1);
    for (let m = 0; m <= M; m++) {
      const t = m / M, u = 1 - t;
      const w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
      const env = Math.sin(Math.PI * t) ** 2 * Math.sin(Math.PI * 2 * waves * t + phase) * amp;
      px[m] = a.x * w0 + c1x * w1 + c2x * w2 + b.x * w3 + nx * env;
      pz[m] = a.z * w0 + c1z * w1 + c2z * w2 + b.z * w3 + nz * env;
      if (m) ps[m] = ps[m - 1] + Math.hypot(px[m] - px[m - 1], pz[m] - pz[m - 1]);
    }
    const len = ps[M], n = Math.round(len / STEP) + 1, ds = len / (n - 1);
    const x = new Float64Array(n), z = new Float64Array(n);
    for (let q = 0, m = 0; q < n; q++) {
      const s = Math.min(q * ds, len);
      while (m < M - 1 && ps[m + 1] < s) m++;
      const f = (s - ps[m]) / (ps[m + 1] - ps[m]);
      x[q] = px[m] + (px[m + 1] - px[m]) * f;
      z[q] = pz[m] + (pz[m + 1] - pz[m]) * f;
    }
    const y = this.profile(x, z, ds, this.nodeY(i, j), this.nodeY(bi, bj));

    const station = this.placeStation(i, j, d, kind, x, z, y, ds, len);
    return { key, i, j, d, a: [i, j], b: [bi, bj], n, x, z, y, ds, len, kind, half: ROADS[kind].half, station, stationSide: rand(this.seed, i, j, 52 + d) < 0.5 ? 1 : -1, ...bounds(x, z) };
  }

  /** Picks a straight, level stretch away from the junctions, if this road gets a station. */
  private placeStation(i: number, j: number, d: number, kind: RoadKind, x: Float64Array, z: Float64Array, y: Float64Array, ds: number, len: number) {
    if (rand(this.seed, i, j, 50 + d) > { highway: 0.55, main: 0.32, country: 0.1, track: 0 }[kind]) return -1;
    const w = Math.ceil(30 / ds), a = Math.ceil(110 / ds);
    let best = -1, score = 1;
    for (let q = a; q * ds < len - 110; q++) {
      const h0 = Math.atan2(x[q - w + 1] - x[q - w], z[q - w + 1] - z[q - w]), h1 = Math.atan2(x[q + w] - x[q + w - 1], z[q + w] - z[q + w - 1]);
      const bend = Math.abs(Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0))), rise = Math.max(Math.abs(y[q + w] - y[q]), Math.abs(y[q - w] - y[q]));
      const c = bend / 0.35 + rise / 1.8;
      if (c < score && y[q] > ROAD_MIN_Y + 0.5) { score = c; best = q * ds; }
    }
    return best;
  }

  /** Smoothed, grade-limited height profile that meets both junction heights. */
  private profile(x: Float64Array, z: Float64Array, ds: number, ya: number, yb: number) {
    const n = x.length, flat = Math.ceil(NODE_FLAT / ds);
    const grade = Math.max(0.09, (1.25 * Math.abs(yb - ya)) / ((n - 1 - 2 * flat) * ds)) * ds;
    let y = new Float64Array(n), t = new Float64Array(n);
    for (let q = 0; q < n; q++) y[q] = Math.max(ROAD_MIN_Y, this.base(x[q], z[q]));
    const pin = () => {
      for (let q = 0; q <= flat; q++) { y[q] = ya; y[n - 1 - q] = yb; }
    };
    pin();
    const smooth = (passes: number, r: number) => {
      for (let p = 0; p < passes; p++) {
        for (let q = 0; q < n; q++) {
          let s = 0;
          for (let o = -r; o <= r; o++) s += y[clamp(q + o, 0, n - 1)];
          t[q] = s / (2 * r + 1);
        }
        [y, t] = [t, y];
        pin();
      }
    };
    smooth(16, 3);
    for (let q = 1; q < n; q++) y[q] = clamp(y[q], y[q - 1] - grade, y[q - 1] + grade);
    pin();
    for (let q = n - 2; q >= 0; q--) y[q] = clamp(y[q], y[q + 1] - grade, y[q + 1] + grade);
    pin();
    smooth(10, 2);
    return y;
  }

  /** Every road that comes within `r` of the box. */
  near(x0: number, z0: number, x1: number, z1: number, r: number): Edge[] {
    const out: Edge[] = [];
    const i0 = Math.floor((x0 - r) / CELL) - 2, i1 = Math.floor((x1 + r) / CELL) + 1;
    const j0 = Math.floor((z0 - r) / CELL) - 2, j1 = Math.floor((z1 + r) / CELL) + 1;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const d of [0, 1] as const) {
      const e = this.edge(i, j, d);
      if (e && e.maxX >= x0 - r && e.minX <= x1 + r && e.maxZ >= z0 - r && e.minZ <= z1 + r) out.push(e);
    }
    return out;
  }

  /** Closest road to a point, or edge = null when none is within `r`. */
  nearest(x: number, z: number, r = 60): Hit {
    const best: Hit = { dist: r, y: 0, s: 0, edge: null, side: 1 }, h: Hit = { dist: 0, y: 0, s: 0, edge: null, side: 1 };
    for (const e of this.near(x, z, x, z, r)) {
      if (closest(e, x, z, best.dist, h)) Object.assign(best, h);
    }
    return best;
  }
}

/** Bounding boxes of a road and of its runs of BLOCK segments. */
export function bounds(x: Float64Array, z: Float64Array) {
  const n = x.length;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const nb = Math.ceil((n - 1) / BLOCK), blocks = new Float64Array(nb * 4);
  for (let q = 0; q < nb; q++) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let p = q * BLOCK; p <= Math.min(n - 1, (q + 1) * BLOCK); p++) {
      x0 = Math.min(x0, x[p]); x1 = Math.max(x1, x[p]);
      z0 = Math.min(z0, z[p]); z1 = Math.max(z1, z[p]);
    }
    blocks.set([x0, x1, z0, z1], q * 4);
    minX = Math.min(minX, x0); maxX = Math.max(maxX, x1);
    minZ = Math.min(minZ, z0); maxZ = Math.max(maxZ, z1);
  }
  return { minX, maxX, minZ, maxZ, blocks };
}

/** Closest point on one road, if nearer than `max`. Writes into `out`. */
export function closest(e: Edge, x: number, z: number, max: number, out: Hit): boolean {
  let best = max * max, found = false;
  const { blocks, n } = e;
  for (let b = 0, q = 0; b < blocks.length; b += 4, q += BLOCK) {
    const ox = Math.max(blocks[b] - x, 0, x - blocks[b + 1]), oz = Math.max(blocks[b + 2] - z, 0, z - blocks[b + 3]);
    if (ox * ox + oz * oz >= best) continue;
    const end = Math.min(n - 1, q + BLOCK);
    for (let p = q; p < end; p++) {
      const ax = e.x[p], az = e.z[p], vx = e.x[p + 1] - ax, vz = e.z[p + 1] - az;
      const t = clamp(((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz), 0, 1);
      const dx = ax + vx * t - x, dz = az + vz * t - z, d2 = dx * dx + dz * dz;
      if (d2 < best) {
        best = d2; found = true;
        out.y = e.y[p] + (e.y[p + 1] - e.y[p]) * t;
        out.s = (p + t) * e.ds;
        out.side = vz * dx - vx * dz > 0 ? 1 : -1;
      }
    }
  }
  if (found) { out.dist = Math.sqrt(best); out.edge = e; }
  return found;
}

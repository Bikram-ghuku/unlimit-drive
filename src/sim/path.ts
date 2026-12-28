import { clamp } from '../world/noise';
import { type RoadNet, ROAD_HALF } from '../world/roads';

export type Node = [number, number];
/** Distance from a junction where a path leaves the road centre to cut the corner. */
export const TRIM = 26;

/** x, z and, when known, the road's half-width. */
type Pt = [number, number, number?];
export interface PathPoint { x: number; z: number; tx: number; tz: number }

/** An evenly spaced line to drive along; may loop. */
export class Path {
  static readonly DS = 4;
  readonly n: number; readonly len: number; readonly ds: number;
  readonly x: Float64Array; readonly z: Float64Array;
  /** Corner radius limit: curvature at each point (1/m). */
  readonly k: Float64Array;
  /** Half-width of the road at each point. */
  readonly w: Float64Array;

  constructor(raw: Pt[], readonly closed: boolean) {
    const pts = raw.filter((p, i) => !i || Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) > 0.01);
    if (closed) pts.push(pts[0]);
    const s = [0];
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    this.len = s[s.length - 1];
    const seg = Math.round(this.len / Path.DS);
    this.ds = this.len / seg;
    this.n = closed ? seg : seg + 1;
    this.x = new Float64Array(this.n); this.z = new Float64Array(this.n); this.k = new Float64Array(this.n); this.w = new Float64Array(this.n);
    for (let i = 0, m = 0; i < this.n; i++) {
      const d = i * this.ds;
      while (m < s.length - 2 && s[m + 1] < d) m++;
      const f = clamp((d - s[m]) / (s[m + 1] - s[m] || 1), 0, 1);
      this.x[i] = pts[m][0] + (pts[m + 1][0] - pts[m][0]) * f;
      this.z[i] = pts[m][1] + (pts[m + 1][1] - pts[m][1]) * f;
      this.w[i] = pts[m][2] ?? ROAD_HALF;
    }
    for (let i = 0; i < this.n; i++) {
      const a = this.idx(i - 2), b = this.idx(i + 2);
      const h1 = Math.atan2(this.x[i] - this.x[a], this.z[i] - this.z[a]);
      const h2 = Math.atan2(this.x[b] - this.x[i], this.z[b] - this.z[i]);
      this.k[i] = a === i || b === i ? 0 : Math.sin(h2 - h1) / (2 * this.ds);
    }
  }

  idx(i: number) { return this.closed ? ((i % this.n) + this.n) % this.n : clamp(i, 0, this.n - 1); }

  at(s: number): PathPoint {
    const q = this.closed ? s / this.ds : clamp(s / this.ds, 0, this.n - 1.001), i = Math.floor(q), f = q - i;
    const a = this.idx(i), b = this.idx(i + 1);
    const dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a], l = Math.hypot(dx, dz) || 1;
    return { x: this.x[a] + dx * f, z: this.z[a] + dz * f, tx: dx / l, tz: dz / l };
  }

  /** Closest place on the path, searching only near distance `s` (which may be beyond one lap). */
  project(x: number, z: number, s: number, window = 60): { s: number; lateral: number } {
    const w = Math.ceil(window / this.ds), c = Math.round(s / this.ds);
    let best = Infinity, at = s;
    for (let i = c - w; i < c + w; i++) {
      if (!this.closed && (i < 0 || i >= this.n - 1)) continue;
      const a = this.idx(i), b = this.idx(i + 1), vx = this.x[b] - this.x[a], vz = this.z[b] - this.z[a];
      const t = clamp(((x - this.x[a]) * vx + (z - this.z[a]) * vz) / (vx * vx + vz * vz), 0, 1);
      const d = Math.hypot(this.x[a] + vx * t - x, this.z[a] + vz * t - z);
      if (d < best) { best = d; at = (i + t) * this.ds; }
    }
    return { s: at, lateral: best };
  }

  /** Fastest sensible speed at every point, allowing for braking into corners. */
  speeds(grip: number, top: number, decel: number): Float64Array {
    const v = new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const k = Math.max(Math.abs(this.k[i]), Math.abs(this.k[this.idx(i + 1)]), Math.abs(this.k[this.idx(i - 1)]));
      v[i] = Math.min(top, Math.sqrt((grip * 9.81) / Math.max(k, 1e-5)));
    }
    for (let lap = 0; lap < (this.closed ? 2 : 1); lap++)
      for (let i = this.n - 1; i >= 0; i--) {
        if (!this.closed && i === this.n - 1) continue;
        v[i] = Math.min(v[i], Math.sqrt(v[this.idx(i + 1)] ** 2 + 2 * decel * this.ds));
      }
    return v;
  }
}

/**
 * Builds a drivable path through junctions. A closed route starts `start` metres
 * along its first road; an open one starts at the first junction.
 */
export function routePath(roads: RoadNet, nodes: Node[], closed: boolean, start = 0): Path {
  const legs: Pt[][] = [];
  const count = closed ? nodes.length : nodes.length - 1;
  for (let i = 0; i < count; i++) {
    const link = roads.between(nodes[i], nodes[(i + 1) % nodes.length]);
    if (!link) throw new Error('Route uses a road that does not exist');
    const { edge: e, reversed } = link, leg: Pt[] = [];
    for (let q = 0; q < e.n; q++) {
      const s = q * e.ds;
      if (s >= TRIM && s <= e.len - TRIM) leg.push([e.x[q], e.z[q], e.half]);
    }
    legs.push(reversed ? leg.reverse() : leg);
  }
  const corner = (a: Pt, node: Node, b: Pt) => {
    const c = roads.node(...node), out: Pt[] = [];
    for (let i = 1; i < 12; i++) {
      const t = i / 12, u = 1 - t;
      out.push([u * u * a[0] + 2 * u * t * c.x + t * t * b[0], u * u * a[1] + 2 * u * t * c.z + t * t * b[1], Math.min(a[2]!, b[2]!)]);
    }
    return out;
  };
  const pts: Pt[] = [];
  legs.forEach((leg, i) => {
    if (i) pts.push(...corner(legs[i - 1][legs[i - 1].length - 1], nodes[i], leg[0]));
    pts.push(...leg);
  });
  if (closed) {
    pts.push(...corner(pts[pts.length - 1], nodes[0], pts[0]));
    const skip = Math.min(legs[0].length - 2, Math.round(start / 6));
    pts.push(...pts.splice(0, skip));
  }
  return new Path(pts, closed);
}

import { rand } from '../world/noise';
import type { RoadNet } from '../world/roads';
import { type Node, type Path, routePath } from './path';

export interface Route {
  id: string; name: string; kind: 'circuit' | 'sprint';
  nodes: Node[];
  /** Where the race begins, for map markers. */
  x: number; z: number;
  laps: number;
}
/** Junction cells per race cell. */
export const RACE_CELL = 2;
const FIRST = ['Harrow', 'Copper', 'Larch', 'Saltmarsh', 'Quarry', 'Ember', 'Kestrel', 'Millstone', 'Juniper', 'Flint', 'Heron', 'Briar', 'Tarn', 'Ochre', 'Wren', 'Drift', 'Alder', 'Cinder', 'Falcon', 'Granite', 'Hollow', 'Iron', 'Lantern', 'Marrow', 'North', 'Otter', 'Pike', 'Raven', 'Slate', 'Thistle', 'Umber', 'Willow'];
const LOOP = ['Loop', 'Ring', 'Circuit', 'Round'], RUN = ['Run', 'Dash', 'Mile', 'Pass'];

const cache = new WeakMap<RoadNet, Map<string, Route | null>>();

/** The race that starts in a race cell, or null when that cell has none. */
export function routeAt(roads: RoadNet, cx: number, cz: number): Route | null {
  let map = cache.get(roads);
  if (!map) cache.set(roads, (map = new Map()));
  const id = `${cx},${cz}`;
  let r = map.get(id);
  if (r === undefined) map.set(id, (r = generate(roads, id, cx, cz)));
  return r;
}

function generate(roads: RoadNet, id: string, cx: number, cz: number): Route | null {
  if (roads.races) {
    const r = cz ? undefined : roads.races[cx];
    if (!r) return null;
    const p = routePath(roads, r.nodes, r.kind === 'circuit', START_CIRCUIT).at(r.kind === 'circuit' ? 0 : START_SPRINT);
    return { id, ...r, x: p.x, z: p.z };
  }
  const R = (c: number) => rand(roads.seed, cx, cz, 900 + c);
  if (R(0) > 0.75 && (cx || cz)) return null;
  const i = cx * RACE_CELL, j = cz * RACE_CELL;
  let nodes: Node[] | null = null, kind: Route['kind'] = 'circuit';
  if (R(1) < 0.6) {
    const shapes: [number, number][] = [[1, 1], [2, 1], [1, 2], [2, 2], [3, 1], [1, 3], [3, 2]];
    const valid = shapes.map(([w, h]) => loop(roads, i, j, w, h)).filter((n) => n !== null);
    if (valid.length) nodes = valid[Math.floor(R(2) * valid.length)];
  }
  if (!nodes) { kind = 'sprint'; nodes = walk(roads, i, j, 4 + Math.floor(R(3) * 5), (n) => R(20 + n)); }
  if (!nodes || nodes.length < 4) return null;
  if (kind === 'circuit' && R(4) < 0.5) nodes = [nodes[0], ...nodes.slice(1).reverse()];
  const first = roads.between(nodes[0], nodes[1])!, along = kind === 'circuit' ? START_CIRCUIT + roads.trim : roads.trim + START_SPRINT;
  const e = first.edge, q = Math.round((first.reversed ? e.len - along : along) / e.ds);
  const word = FIRST[Math.floor(R(5) * FIRST.length)], tail = (kind === 'circuit' ? LOOP : RUN)[Math.floor(R(6) * 4)];
  return { id, name: `${word} ${tail}`, kind, nodes, x: e.x[q], z: e.z[q], laps: kind === 'circuit' ? (nodes.length > 6 ? 2 : 3) : 1 };
}
const START_CIRCUIT = 120, START_SPRINT = 60;

function loop(roads: RoadNet, i: number, j: number, w: number, h: number): Node[] | null {
  const n: Node[] = [];
  for (let a = 0; a < w; a++) n.push([i + a, j]);
  for (let b = 0; b < h; b++) n.push([i + w, j + b]);
  for (let a = w; a > 0; a--) n.push([i + a, j + h]);
  for (let b = h; b > 0; b--) n.push([i, j + b]);
  return n.every((p, q) => roads.between(p, n[(q + 1) % n.length])) ? n : null;
}

function walk(roads: RoadNet, i: number, j: number, legs: number, R: (n: number) => number): Node[] {
  const nodes: Node[] = [[i, j]];
  while (nodes.length <= legs) {
    const last = nodes[nodes.length - 1];
    // Heading away from the start keeps sprints from doubling back.
    const next = roads.neighbours(...last).filter((n) => !nodes.some((m) => m[0] === n[0] && m[1] === n[1]))
      .map((n) => ({ n, w: Math.abs(n[0] - i) + Math.abs(n[1] - j) + R(nodes.length * 4 + (n[0] - last[0]) + 2 * (n[1] - last[1])) * 2.5 }))
      .sort((a, b) => b.w - a.w);
    if (!next.length) break;
    nodes.push(next[0].n);
  }
  return nodes;
}

export function routesNear(roads: RoadNet, x: number, z: number, radius: number, cell: number): Route[] {
  if (roads.races) return roads.races.map((_, i) => routeAt(roads, i, 0)!).filter((r) => Math.hypot(r.x - x, r.z - z) < radius);
  const c = cell * RACE_CELL, out: Route[] = [];
  for (let a = Math.floor((x - radius) / c) - 1; a <= Math.floor((x + radius) / c); a++)
    for (let b = Math.floor((z - radius) / c) - 1; b <= Math.floor((z + radius) / c); b++) {
      const r = routeAt(roads, a, b);
      if (r && Math.hypot(r.x - x, r.z - z) < radius) out.push(r);
    }
  return out;
}

/** The measured course: path, start line, checkpoints and finish. */
export class Course {
  readonly path: Path;
  /** Path distance of the start line. */
  readonly startS: number;
  /** Distance from the start line to the finish. */
  readonly total: number;
  /** Distances from the start line; the last one is the finish. */
  readonly gates: number[] = [];
  readonly gatesPerLap: number;
  constructor(roads: RoadNet, readonly route: Route, readonly laps: number) {
    const closed = route.kind === 'circuit';
    this.path = routePath(roads, route.nodes, closed, START_CIRCUIT);
    this.startS = closed ? 0 : START_SPRINT;
    const lap = closed ? this.path.len : this.path.len - START_SPRINT - 40;
    this.laps = closed ? laps : 1;
    this.total = lap * this.laps;
    this.gatesPerLap = Math.max(3, Math.round(lap / 220));
    for (let g = 1; g <= this.gatesPerLap * this.laps; g++) this.gates.push((lap * g) / this.gatesPerLap);
  }
  at(dist: number) { return this.path.at(this.startS + dist); }
  /** Starting place for grid position 0, 1, 2... */
  grid(slot: number) {
    const p = this.at(-7 - Math.floor(slot / 2) * 9 - (slot % 2) * 4), side = slot % 2 ? 2.3 : -2.3;
    return { x: p.x - p.tz * side, z: p.z + p.tx * side, heading: Math.atan2(p.tx, p.tz), dist: -7 - Math.floor(slot / 2) * 9 - (slot % 2) * 4 };
  }
}

/** Follows one car round a course. Gates must be passed in order, near the road. */
export class Progress {
  gate = 0;
  /** True after going past a gate too far from the road. */
  missed = false;
  dist: number;
  finishedAt: number | null = null;
  readonly splits: number[] = [];
  constructor(readonly course: Course, startDist = -7) { this.dist = startDist; }

  get lap() { return Math.min(this.course.laps, Math.floor(this.gate / this.course.gatesPerLap) + 1); }
  get lapTimes() {
    const ends = this.splits.filter((_, i) => (i + 1) % this.course.gatesPerLap === 0);
    return ends.map((t, i) => t - (i ? ends[i - 1] : 0));
  }

  /** Returns true when a gate was passed on this update. */
  update(x: number, z: number, time: number): boolean {
    if (this.finishedAt !== null) return false;
    const c = this.course, next = c.gates[this.gate];
    const p = c.path.project(x, z, c.startS + this.dist);
    const d = p.s - c.startS;
    if (d < next) { this.dist = d; return false; }
    if (p.lateral > 14) { this.dist = next - 0.01; this.missed = true; return false; } // go back for it
    this.dist = d; this.missed = false;
    this.splits.push(time);
    if (++this.gate === c.gates.length) { this.finishedAt = time; this.dist = c.total; }
    return true;
  }
  /** Where to put the car after a reset: the last gate passed. */
  resetPoint() {
    const d = this.gate ? this.course.gates[this.gate - 1] : -4, p = this.course.at(d);
    this.dist = d; this.missed = false;
    return { x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz) };
  }
}

/** Finishers by time, then everyone else by distance covered. */
export function standings<T extends { progress: Progress }>(entries: T[]): T[] {
  return [...entries].sort((a, b) => {
    const fa = a.progress.finishedAt ?? Infinity, fb = b.progress.finishedAt ?? Infinity;
    return fa !== fb ? fa - fb : b.progress.dist - a.progress.dist;
  });
}

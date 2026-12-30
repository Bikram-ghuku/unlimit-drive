import { clamp, fbm, hashSeed, lerp, noise, rand, smoothstep } from './noise';
import { along, closest, type Edge, FORECOURT, type Hit, reach, RoadNet, ROAD_HALF, stationOf } from './roads';

export const CHUNK = 256;
/** The world name `iitkgp` opens a fixed map of IIT Kharagpur. */
export const CAMPUS_SEED = hashSeed('iitkgp');
/** Grid cells per chunk side for each level of detail. */
export const LOD_CELLS = [64, 32, 16];
export const WATER_Y = 0;
const CORE = ROAD_HALF + 5;
const BLEND = 110;
/** Roads can influence ground this far from their centre line. */
const REACH = BLEND + FORECOURT + 5;

/** `road` is the distance to a road, shifted so that ROAD_HALF is always the edge of the paving, whatever its width. */
export interface Sample { h: number; road: number }

/** What a fixed map supplies in place of the endless world. */
export interface FixedMap { roads: RoadNet; height(x: number, z: number): number; occupied(x: number, z: number, gap: number): boolean; walls(cx: number, cz: number): Float32Array;
  start: { x: number; z: number; tx: number; tz: number }; labels: [string, number, number][]; /** outlines for the map screen */ readonly plan: { buildings: Path2D; fields: Path2D } }

export const KINDS = ['pine', 'oak', 'cactus', 'rock', 'house', 'lamp', 'post', 'station'] as const;
export type Kind = (typeof KINDS)[number];
/** Six numbers per item: x, y, z (chunk-local), scale, rotation, tint 0..1 */
export type Scenery = Partial<Record<Kind, Float32Array>>;
export const ITEM = 6;

export interface MeshData { positions: Float32Array; normals: Float32Array; tint: Uint8Array; splat: Uint8Array; scenery: Scenery | null; grass: Float32Array | null }
export interface ColliderData { heights: Float32Array; scenery: Scenery; /** x, z (chunk-local), half length, height and turn of each building wall */ walls?: Float32Array }

function shuffled(n: number) {
  const a = Uint32Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand(5, i, 9, 74) * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}

export class Terrain {
  readonly roads: RoadNet;
  private hit: Hit = { dist: 0, y: 0, s: 0, edge: null, side: 1 };
  constructor(readonly seed: number, readonly fixed: FixedMap | null = null) {
    this.roads = fixed ? fixed.roads : new RoadNet(seed, (x, z) => this.base(x, z));
  }

  /** Natural ground height, before roads are cut in. */
  base(x: number, z: number): number {
    if (this.fixed) return this.fixed.height(x, z);
    const s = this.seed;
    const mask = smoothstep(0.0, 0.5, noise(s + 11, x / 4300, z / 4300));
    let h = 15 + fbm(s + 1, x / 2600, z / 2600, 2) * 60;
    h += fbm(s + 2, x / 380, z / 380, 4) * (16 + 30 * mask);
    if (mask > 0) {
      const r = 1 - Math.abs(noise(s + 3, x / 850, z / 850));
      h += mask * r * r * 190;
    }
    return h;
  }

  /** Biome weights: [grass, forest, desert, snow], summing to 1. */
  biome(x: number, z: number): [number, number, number, number] {
    if (this.fixed) { const w = 0.25 + 0.35 * smoothstep(-0.3, 0.4, noise(this.seed + 22, x / 240, z / 240)); return [1 - w, w, 0, 0]; }
    const t = noise(this.seed + 21, x / 5200, z / 5200) + noise(this.seed + 23, x / 300, z / 300) * 0.04;
    const m = noise(this.seed + 22, x / 2400, z / 2400);
    const desert = smoothstep(0.2, 0.32, t), snow = smoothstep(0.24, 0.36, -t);
    const rest = 1 - desert - snow, forest = smoothstep(-0.05, 0.2, m) * rest;
    return [rest - forest, forest, desert, snow];
  }

  sample(x: number, z: number, edges: Edge[], out: Sample): Sample {
    const base = this.base(x, z);
    let min = BLEND, wsum = 0, ysum = 0;
    const hit = this.hit;
    for (const e of edges) {
      if (x < e.minX - REACH || x > e.maxX + REACH || z < e.minZ - REACH || z > e.maxZ + REACH) continue;
      if (!closest(e, x, z, REACH, hit)) continue;
      const dist = Math.max(0, hit.dist - reach(e, hit.s, hit.side) + ROAD_HALF);
      if (dist >= BLEND) continue;
      // Fades to zero at the blend limit so a road coming into range never causes a step.
      const w = ((1 - dist / BLEND) / (Math.max(dist - ROAD_HALF, 0) + 0.15)) ** 2;
      wsum += w; ysum += w * hit.y;
      if (dist < min) min = dist;
    }
    out.road = min;
    out.h = wsum > 0 ? lerp(ysum / wsum, base, smoothstep(CORE, BLEND, min)) : base;
    if (this.fixed) out.h = base; // laid level with the ground, so nothing to cut
    return out;
  }

  height(x: number, z: number): number {
    return this.sample(x, z, this.roads.near(x, z, x, z, REACH), { h: 0, road: 0 }).h;
  }

  private edgesFor(cx: number, cz: number) {
    return this.roads.near(cx * CHUNK - 20, cz * CHUNK - 20, (cx + 1) * CHUNK + 20, (cz + 1) * CHUNK + 20, REACH);
  }

  /** Physics heights, in the column-major order Rapier expects (rows = z, columns = x). */
  collider(cx: number, cz: number): ColliderData {
    const n = LOD_CELLS[0], step = CHUNK / n, edges = this.edgesFor(cx, cz), s = { h: 0, road: 0 };
    const heights = new Float32Array((n + 1) * (n + 1));
    for (let c = 0; c <= n; c++) for (let r = 0; r <= n; r++) {
      heights[c * (n + 1) + r] = this.sample(cx * CHUNK + c * step, cz * CHUNK + r * step, edges, s).h;
    }
    return { heights, scenery: this.scenery(cx, cz, edges), walls: this.fixed?.walls(cx, cz) };
  }

  /** Render mesh: grid vertices followed by a skirt that hides gaps between detail levels. */
  mesh(cx: number, cz: number, lod: number, withScenery: boolean): MeshData {
    const n = LOD_CELLS[lod], step = CHUNK / n, w = n + 1, edges = this.edgesFor(cx, cz), count = w * w + 4 * w;
    const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
    const tint = new Uint8Array(count * 4), splat = new Uint8Array(count * 4);
    const s = { h: 0, road: 0 }, sink = [0.1, 0.5, 1.6][lod], sinkR = ROAD_HALF + step * (lod ? 1.3 : 0.9);
    // One extra ring of samples gives smooth normals that match across chunks.
    const W = n + 3, hs = new Float32Array(W * W), roads = new Float32Array(W * W);
    for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) {
      this.sample(cx * CHUNK + (c - 1) * step, cz * CHUNK + (r - 1) * step, edges, s);
      hs[r * W + c] = s.h; roads[r * W + c] = s.road;
    }
    let v = 0;
    for (let r = 0; r <= n; r++) for (let c = 0; c <= n; c++, v++) {
      const q = (r + 1) * W + c + 1, h = hs[q], road = roads[q];
      const dx = (hs[q + 1] - hs[q - 1]) / (2 * step), dz = (hs[q + W] - hs[q - W]) / (2 * step), l = Math.hypot(dx, 1, dz);
      positions.set([c * step, h - (road < sinkR ? sink : 0), r * step], v * 3);
      normals.set([-dx / l, 1 / l, -dz / l], v * 3);
      this.surface(cx * CHUNK + c * step, cz * CHUNK + r * step, h, road, Math.hypot(dx, dz), tint, splat, v * 4);
    }
    for (let side = 0; side < 4; side++) for (let q = 0; q <= n; q++, v++) {
      const src = side === 0 ? q : side === 1 ? n * w + q : side === 2 ? q * w : q * w + n;
      positions.set(positions.subarray(src * 3, src * 3 + 3), v * 3); normals.set(normals.subarray(src * 3, src * 3 + 3), v * 3);
      tint.set(tint.subarray(src * 4, src * 4 + 4), v * 4); splat.set(splat.subarray(src * 4, src * 4 + 4), v * 4);
      positions[v * 3 + 1] -= 4 + step;
    }
    return { positions, normals, tint, splat, scenery: withScenery ? this.scenery(cx, cz, edges) : null, grass: lod ? null : this.grass(cx, cz, hs, roads, W, step) };
  }

  /** Material weights (forest floor, sand, snow, rock; the rest is grass), a colour tint, and road-shoulder gravel. */
  private surface(x: number, z: number, h: number, road: number, slope: number, tint: Uint8Array, splat: Uint8Array, p: number) {
    const [, f, d, sn] = this.biome(x, z), patch = noise(this.seed + 51, x / 19, z / 19) * 0.12;
    const rock = smoothstep(0.55, 0.85, slope + patch);
    const snow = clamp(sn + smoothstep(85, 115, h + patch * 60) * (1 - d), 0, 1) * (1 - rock * 0.85);
    const beach = smoothstep(2.6, 0.8, h) * (1 - sn), sand = Math.max(d, beach) * (1 - rock) * (1 - snow);
    const left = Math.max(0, 1 - rock - snow - sand);
    splat[p] = 255 * Math.min(left, clamp(f + patch, 0, 1) * left); splat[p + 1] = 255 * sand; splat[p + 2] = 255 * snow; splat[p + 3] = 255 * Math.min(1, rock);
    // Broad dry and lush areas stop the ground reading as one repeated tile.
    const dry = noise(this.seed + 52, x / 210, z / 210) * 0.5 + noise(this.seed + 53, x / 47, z / 47) * 0.3, k = 1 - Math.abs(dry) * 0.18, green = 1 - snow - sand;
    tint[p] = 215 * clamp(k + dry * 0.22 * green, 0, 1.18); tint[p + 1] = 215 * clamp(k, 0, 1.18); tint[p + 2] = 215 * clamp(k - dry * 0.15 * green, 0, 1.18);
    tint[p + 3] = 255 * smoothstep(ROAD_HALF + 3.6, ROAD_HALF + 0.6, road);
  }

  private order: Uint32Array | null = null;
  /** Grass tufts: x, height, z (chunk-local) and a random number each, in shuffled order so any first part covers the chunk evenly. */
  private grass(cx: number, cz: number, hs: Float32Array, roads: Float32Array, W: number, step: number): Float32Array {
    const N = 230, cell = CHUNK / N, total = N * N, out = new Float32Array(total * 4), at = (a: Float32Array, x: number, z: number) => {
      const c = Math.floor(x / step), r = Math.floor(z / step), fx = x / step - c, fz = z / step - r, q = (r + 1) * W + c + 1;
      // Same diagonal as the drawn triangles, so tufts sit exactly on the ground.
      return fx + fz < 1 ? a[q] + (a[q + 1] - a[q]) * fx + (a[q + W] - a[q]) * fz
        : a[q + W + 1] + (a[q + W] - a[q + W + 1]) * (1 - fx) + (a[q + 1] - a[q + W + 1]) * (1 - fz);
    };
    let k = 0;
    const order = (this.order ??= shuffled(total));
    const cover = new Float32Array(17 * 17);
    for (let r = 0; r < 17; r++) for (let c = 0; c < 17; c++) { const [g, f] = this.biome(cx * CHUNK + c * 16, cz * CHUNK + r * 16); cover[r * 17 + c] = g + f * 0.75; }
    for (let i = 0; i < total; i++) {
      const id = order[i], a = id % N, b = (id / N) | 0, gx = cx * N + a, gz = cz * N + b, R = rand(this.seed, gx, gz, 71);
      const x = (a + rand(this.seed, gx, gz, 72) * 0.98) * cell, z = (b + rand(this.seed, gx, gz, 73) * 0.98) * cell;
      if (cover[Math.round(z / 16) * 17 + Math.round(x / 16)] < 0.25 + R * 0.6) continue;
      if (at(roads, x, z) < ROAD_HALF + 1.6 + R) continue;
      const h = at(hs, x, z), slope = Math.abs(at(hs, Math.min(x + 2, CHUNK - 0.01), z) - h) + Math.abs(at(hs, x, Math.min(z + 2, CHUNK - 0.01)) - h);
      if (h < 2 || h > 92 || slope > 1.3) continue;
      out[k++] = x; out[k++] = h; out[k++] = z; out[k++] = R;
    }
    return out.slice(0, k);
  }

  scenery(cx: number, cz: number, edges = this.edgesFor(cx, cz)): Scenery {
    const lists: Partial<Record<Kind, number[]>> = {}, s = { h: 0, road: 0 }, s2 = { h: 0, road: 0 };
    const X = cx * CHUNK, Z = cz * CHUNK;
    const put = (k: Kind, x: number, y: number, z: number, scale: number, rot: number, tint: number) =>
      (lists[k] ??= []).push(x - X, y, z - Z, scale, rot, tint);

    if (this.fixed) this.lamps(cx, cz, edges, put);
    const houses = this.buildings(cx, cz, edges, put);
    for (const e of edges) {
      const f = stationOf(e);
      if (f && Math.floor(f.x / CHUNK) === cx && Math.floor(f.z / CHUNK) === cz) put('station', f.x, f.y, f.z, 1, f.face, 0);
    }
    if (!this.fixed) for (const e of edges) if (e.half >= ROAD_HALF) for (let q = 7; q < e.n - 6; q += 7) for (const side of [-1, 1]) { // reflector posts
      const tx = e.x[q + 1] - e.x[q - 1], tz = e.z[q + 1] - e.z[q - 1], l = Math.hypot(tx, tz), off = (e.half + 1.3) * side;
      const x = e.x[q] - (tz / l) * off, z = e.z[q] + (tx / l) * off;
      if (Math.floor(x / CHUNK) !== cx || Math.floor(z / CHUNK) !== cz || this.sample(x, z, edges, s).road < ROAD_HALF + 1) continue;
      put('post', x, s.h, z, 1, Math.atan2(tx, tz), 0);
    }
    const G = 16, step = CHUNK / G;
    for (let a = 0; a < G; a++) for (let b = 0; b < G; b++) {
      const gx = cx * G + a, gz = cz * G + b, R = (c: number) => rand(this.seed, gx, gz, 100 + c);
      const x = (gx + 0.1 + 0.8 * R(0)) * step, z = (gz + 0.1 + 0.8 * R(1)) * step;
      const [g, f, d, sn] = this.biome(x, z);
      const clump = smoothstep(-0.15, 0.35, noise(this.seed + 41, x / 130, z / 130));
      const trees = g * 0.22 * clump + f * (0.35 + 0.6 * clump) + d * 0.1 + sn * 0.45 * clump;
      const roll = R(2);
      if (roll > trees + 0.035) continue;
      this.sample(x, z, edges, s);
      if (s.road < ROAD_HALF + 5 || s.h < 1.5) continue;
      if (houses.some((o) => Math.hypot(o[0] - x, o[1] - z) < 11)) continue;
      if (this.fixed) { if (roll <= trees && !this.fixed.occupied(x, z, 4.5)) put('oak', x, s.h - 0.2, z, 0.9 + 0.7 * R(4), R(3) * Math.PI * 2, R(5) * 0.6); continue; }
      const slope = Math.abs(this.sample(x + 3, z, edges, s2).h - s.h) / 3;
      const rot = R(3) * Math.PI * 2, size = 0.75 + 0.6 * R(4);
      if (roll > trees) { put('rock', x, s.h - 0.2, z, 0.5 + 1.5 * R(4) ** 2, rot, R(5)); continue; }
      if (slope > 0.7 || s.h > 130) continue;
      if (d > 0.5) put('cactus', x, s.h - 0.1, z, size, rot, R(5));
      else if (sn > 0.4 || s.h > 70 || R(6) < 0.3 + f * 0.4) put('pine', x, s.h - 0.2, z, size * 1.15, rot, sn > 0.4 || s.h > 85 ? 1 : R(5) * 0.5);
      else put('oak', x, s.h - 0.2, z, size, rot, R(5));
    }
    const out: Scenery = {};
    for (const k of KINDS) if (lists[k]) out[k] = new Float32Array(lists[k]!);
    return out;
  }

  /** Street lights down one side of the wider campus roads. */
  private lamps(cx: number, cz: number, edges: Edge[], put: (k: Kind, x: number, y: number, z: number, scale: number, rot: number, tint: number) => void) {
    const s = { h: 0, road: 0 };
    for (const e of edges) if (e.kind === 'main') for (let q = 5; q < e.n - 2; q += 11) {
      const p = along(e, q * e.ds, e.half + 1.4);
      if (Math.floor(p.x / CHUNK) !== cx || Math.floor(p.z / CHUNK) !== cz || this.sample(p.x, p.z, edges, s).road < ROAD_HALF + 1 || this.fixed!.occupied(p.x, p.z, 0.5)) continue;
      put('lamp', p.x, s.h, p.z, 1, Math.atan2(p.tz, -p.tx), 0);
    }
  }

  /** Houses and lamps along the roads around village junctions. */
  private buildings(cx: number, cz: number, edges: Edge[],
    put: (k: Kind, x: number, y: number, z: number, scale: number, rot: number, tint: number) => void) {
    const placed: [number, number][] = [], s = { h: 0, road: 0 };
    for (const e of edges) for (const end of [0, 1]) {
      const ni = e.i + (end && !e.d ? 1 : 0), nj = e.j + (end && e.d ? 1 : 0);
      if (!this.roads.isVillage(ni, nj)) continue;
      const salt = 200 + e.d * 50 + end * 100;
      for (let k = 0; k < 9; k++) for (const side of [-1, 1]) {
        const R = (c: number) => rand(this.seed, e.i * 31 + k, e.j * 17 + side, salt + c);
        const along = 34 + k * 20, q = Math.round((end ? e.len - along : along) / e.ds);
        if (q < 1 || q >= e.n - 1) continue;
        const tx = e.x[q + 1] - e.x[q - 1], tz = e.z[q + 1] - e.z[q - 1], l = Math.hypot(tx, tz);
        const at = (off: number): [number, number] => [e.x[q] - (tz / l) * side * off, e.z[q] + (tx / l) * side * off];
        const face = Math.atan2(tz * side, -tx * side); // front door towards the road
        const inChunk = ([x, z]: [number, number]) =>
          Math.floor(x / CHUNK) === cx && Math.floor(z / CHUNK) === cz;
        const lamp = at(e.half + 1.6);
        if (k % 2 === 0 && side === (k % 4 ? 1 : -1) && inChunk(lamp) && this.sample(...lamp, edges, s).road > ROAD_HALF + 1) {
          put('lamp', lamp[0], s.h, lamp[1], 1, Math.atan2(tz * side, -tx * side), 0);
        }
        if (R(0) > 0.72) continue;
        const pos = at(e.half + 9 + R(1) * 5);
        this.sample(...pos, edges, s);
        if (s.road < ROAD_HALF + 7.5) continue;
        placed.push(pos);
        if (inChunk(pos)) put('house', pos[0], s.h, pos[1], 0.9 + R(2) * 0.35, face, R(3));
      }
    }
    return placed;
  }
}

/** Makes the world for a seed. The campus map is only downloaded when it is wanted. */
export async function makeTerrain(seed: number): Promise<Terrain> {
  if (seed !== CAMPUS_SEED) return new Terrain(seed);
  return new Terrain(seed, (await import('./campus')).campusMap());
}

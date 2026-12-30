import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Building, buildings, campusHeight, CampusNet, FLOOR, tower } from '../world/campus';
import type { Edge, RoadKind } from '../world/roads';
import { facade } from './textures';

const PIECE = 512, BAY = 3.2;
const PAINT = [0xe9dfc6, 0xdcc9a0, 0xe4e0d4, 0xd9b48f, 0xcfa88c, 0xe6d3b0].map((c) => new THREE.Color(c)), CREAM = new THREE.Color(0xf1ead8), ROOF = new THREE.Color(0x9b958a);
interface Piece { edges: Edge[]; pads: number[]; blocks: Building[]; made: THREE.Group | null }

/** Draws the fixed campus in 512 m pieces, each a handful of draw calls. */
export class CampusView {
  private pieces = new Map<string, Piece>();
  private wall: THREE.MeshStandardMaterial;
  private roof = new THREE.MeshStandardMaterial({ color: ROOF, roughness: 0.95 });

  constructor(private net: CampusNet, private parent: THREE.Object3D, private origin: { x: number; z: number },
    private road: Record<RoadKind, THREE.Material>, private pad: THREE.Material, private ribbon: (e: Edge) => THREE.Mesh) {
    this.wall = new THREE.MeshStandardMaterial({ map: facade(false), emissiveMap: facade(true), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.92, vertexColors: true });
    const at = (x: number, z: number) => {
      const k = `${Math.floor(x / PIECE)},${Math.floor(z / PIECE)}`;
      let p = this.pieces.get(k);
      if (!p) this.pieces.set(k, (p = { edges: [], pads: [], blocks: [], made: null }));
      return p;
    };
    const seen = new Set<number>();
    for (const e of net.all) {
      at(e.x[e.n >> 1], e.z[e.n >> 1]).edges.push(e);
      for (const [i] of [e.a, e.b]) if (!seen.has(i)) { seen.add(i); const p = net.node(i); at(p.x, p.z).pads.push(i); }
    }
    for (const b of buildings) at(b.x, b.z).blocks.push(b);
  }

  update(x: number, z: number, far: number, glow: number) {
    this.wall.emissiveIntensity = glow * 0.32;
    let built = false;
    for (const [k, p] of this.pieces) {
      const [a, b] = k.split(',').map(Number), dx = Math.max(a * PIECE - x, 0, x - (a + 1) * PIECE), dz = Math.max(b * PIECE - z, 0, z - (b + 1) * PIECE), d = Math.hypot(dx, dz);
      if (!p.made && d < far && !built) { built = true; p.made = this.build(p, a * PIECE, b * PIECE); this.parent.add(p.made); }
      else if (p.made && d > far + 200) {
        for (const m of p.made.children) (m as THREE.Mesh).geometry.dispose();
        p.made.removeFromParent(); p.made = null;
      }
    }
  }

  private build(p: Piece, X: number, Z: number) {
    const g = new THREE.Group();
    g.position.set(X - this.origin.x, 0, Z - this.origin.z);
    const add = (parts: THREE.BufferGeometry[], m: THREE.Material, shadow = false) => {
      if (!parts.length) return;
      const mesh = new THREE.Mesh(mergeGeometries(parts)!, m);
      mesh.castShadow = shadow; mesh.receiveShadow = true;
      for (const q of parts) q.dispose();
      g.add(mesh);
    };
    const strips: Partial<Record<RoadKind, THREE.BufferGeometry[]>> = {}, paving: THREE.BufferGeometry[] = [];
    for (const e of p.edges) {
      const m = this.ribbon(e);
      (strips[e.kind] ??= []).push(m.geometry.translate(e.x[0] - X, 0, e.z[0] - Z));
      for (const c of m.children as THREE.Mesh[]) paving.push(c.geometry.translate(e.x[0] - X, 0, e.z[0] - Z));
    }
    for (const k of Object.keys(strips) as RoadKind[]) add(strips[k]!, this.road[k]);
    for (const i of p.pads) {
      const c = this.net.node(i), d = new THREE.CircleGeometry(this.net.padR(i), 18).rotateX(-Math.PI / 2), q = d.attributes.position;
      for (let v = 0; v < q.count; v++) d.attributes.uv.setXY(v, q.getX(v), q.getZ(v));
      paving.push(d.translate(c.x - X, this.net.nodeY(i) + 0.05, c.z - Z));
    }
    add(paving, this.pad);
    const walls = new Walls(), roofs: THREE.BufferGeometry[] = [];
    for (const b of p.blocks) {
      const y = campusHeight(b.x, b.z) - 0.6, paint = b.main ? CREAM : PAINT[Math.abs(Math.round(b.x * 7 + b.z * 13)) % PAINT.length], local = b.p.map((v, i) => v - (i % 2 ? Z : X));
      walls.ring(local, y, b.height + 0.6, paint); roofs.push(lid(local, y + b.height + 0.6 - 0.5));
      if (b.main) {
        const c = Math.cos(tower.turn) * tower.half, s = Math.sin(tower.turn) * tower.half, tx = tower.x - X, tz = tower.z - Z;
        const sq = (k: number) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].flatMap(([u, v]) => [tx + (u * c + v * s) * k, tz + (-u * s + v * c) * k]);
        const four = sq(1), top = sq(1.18);
        walls.ring(four, y, tower.height, CREAM); walls.ring(top, y + tower.height, 1.2, CREAM); roofs.push(lid(top, y + tower.height + 1.2), lid(top, y + tower.height, true));
      }
    }
    if (p.blocks.length) { add([walls.geometry()], this.wall, true); add(roofs, this.roof, true); }
    return g;
  }
}

/** Flat walls with a window per bay and storey. */
class Walls {
  private pos: number[] = []; private nor: number[] = []; private uv: number[] = []; private col: number[] = []; private idx: number[] = [];
  /** `p` runs anticlockwise seen in x, z. */
  ring(p: number[], y: number, h: number, paint: THREE.Color) {
    const area = p.reduce((s, v, i) => { const n = p.length; return i % 2 ? s : s + v * p[(i + 3) % n] - p[(i + 2) % n] * p[i + 1]; }, 0), dir = Math.sign(area);
    for (let i = 0; i < p.length; i += 2) {
      const j = (i + 2) % p.length, dx = p[j] - p[i], dz = p[j + 1] - p[i + 1], l = Math.hypot(dx, dz), k = this.pos.length / 3;
      // Short returns stay blank; the plain strip of the drawing sits at its edge.
      const bays = l < 2.2 ? 0.12 : Math.max(1, Math.round(l / BAY)), v0 = 0.6 / FLOOR, floors = h / FLOOR;
      for (const [x, z, u] of [[p[i], p[i + 1], 0], [p[j], p[j + 1], bays]]) for (const t of [0, 1]) {
        this.pos.push(x, y + h * t, z); this.nor.push((dz / l) * dir, 0, (-dx / l) * dir); this.uv.push(u, t * floors - v0); this.col.push(paint.r, paint.g, paint.b);
      }
      dir > 0 ? this.idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3) : this.idx.push(k, k + 2, k + 1, k + 2, k + 3, k + 1);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

/** A flat roof (or, with `under`, the soffit below an overhang). */
function lid(p: number[], y: number, under = false) {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < p.length; i += 2) pts.push(new THREE.Vector2(p[i], p[i + 1]));
  const idx: number[] = [];
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(pts, [])) {
    const up = (pts[b].y - pts[a].y) * (pts[c].x - pts[a].x) - (pts[b].x - pts[a].x) * (pts[c].y - pts[a].y) > 0;
    up !== under ? idx.push(a, b, c) : idx.push(a, c, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap((q) => [q.x, y, q.y]), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pts.flatMap(() => [0, under ? -1 : 1, 0]), 3));
  g.setIndex(idx);
  return g;
}

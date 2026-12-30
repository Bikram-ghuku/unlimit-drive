import RAPIER from '@dimforge/rapier3d-compat';
import { CHUNK, ITEM, LOD_CELLS, type ColliderData } from '../world/terrain';

export const DT = 1 / 60;
export type XZ = { x: number; z: number };
type Request = (cx: number, cz: number, done: (d: ColliderData) => void) => void;
const key = (cx: number, cz: number) => `${cx},${cz}`;
interface Tile { x: number; z: number; colliders: { c: RAPIER.Collider; x: number; y: number; z: number }[] | null }

/**
 * Rapier world with a moving origin. Everything outside this class uses absolute
 * world coordinates (64-bit); Rapier only ever sees small numbers near the origin.
 */
export class Physics {
  readonly world: RAPIER.World;
  readonly origin: XZ = { x: 0, z: 0 };
  private tiles = new Map<string, Tile>();
  private bodies = new Set<RAPIER.RigidBody>();

  constructor(private request: Request) {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = DT;
  }

  static init() { return RAPIER.init(); }

  addBody(desc: RAPIER.RigidBodyDesc) {
    const b = this.world.createRigidBody(desc);
    this.bodies.add(b);
    return b;
  }
  removeBody(b: RAPIER.RigidBody) { this.bodies.delete(b); this.world.removeRigidBody(b); }

  /** Re-centres on the point when it is far from the origin. Returns the shift, if any. */
  recentre(p: XZ, limit = 1000): XZ | null {
    if (Math.abs(p.x - this.origin.x) < limit && Math.abs(p.z - this.origin.z) < limit) return null;
    const nx = Math.round(p.x / CHUNK) * CHUNK, nz = Math.round(p.z / CHUNK) * CHUNK;
    const dx = nx - this.origin.x, dz = nz - this.origin.z;
    this.origin.x = nx; this.origin.z = nz;
    for (const b of this.bodies) {
      const t = b.translation();
      b.setTranslation({ x: t.x - dx, y: t.y, z: t.z - dz }, true);
    }
    for (const tile of this.tiles.values()) for (const o of tile.colliders ?? []) {
      o.c.setTranslation({ x: tile.x + o.x - nx, y: o.y, z: tile.z + o.z - nz });
    }
    this.world.propagateModifiedBodyPositionsToColliders();
    return { x: dx, z: dz };
  }

  hasGround(x: number, z: number) {
    return !!this.tiles.get(key(Math.floor(x / CHUNK), Math.floor(z / CHUNK)))?.colliders;
  }

  /** Loads solid ground within `margin` of each point and drops the rest. */
  keepGround(points: XZ[], margin = 90) {
    const want = new Set<string>();
    for (const p of points) {
      const x1 = Math.floor((p.x + margin) / CHUNK), z1 = Math.floor((p.z + margin) / CHUNK);
      for (let cx = Math.floor((p.x - margin) / CHUNK); cx <= x1; cx++)
        for (let cz = Math.floor((p.z - margin) / CHUNK); cz <= z1; cz++) {
          const k = key(cx, cz);
          want.add(k);
          if (!this.tiles.has(k)) this.load(k, cx, cz);
        }
    }
    for (const [k, t] of this.tiles) if (!want.has(k) && t.colliders) {
      for (const o of t.colliders) this.world.removeCollider(o.c, false);
      this.tiles.delete(k);
    }
  }

  private load(k: string, cx: number, cz: number) {
    const tile: Tile = { x: cx * CHUNK, z: cz * CHUNK, colliders: null };
    this.tiles.set(k, tile);
    this.request(cx, cz, (data) => {
      if (this.tiles.get(k) !== tile) return;
      const list: NonNullable<Tile['colliders']> = (tile.colliders = []);
      const add = (d: RAPIER.ColliderDesc, x: number, y: number, z: number, rot = 0) => {
        d.setTranslation(tile.x + x - this.origin.x, y, tile.z + z - this.origin.z).setFriction(0.4);
        d.setRotation({ x: 0, y: Math.sin(rot / 2), z: 0, w: Math.cos(rot / 2) });
        list.push({ c: this.world.createCollider(d), x, y, z });
      };
      const n = LOD_CELLS[0];
      add(RAPIER.ColliderDesc.heightfield(n, n, data.heights, { x: CHUNK, y: 1, z: CHUNK }), CHUNK / 2, 0, CHUNK / 2);
      const each = (a: Float32Array | undefined, f: (x: number, y: number, z: number, s: number, r: number) => void) => {
        for (let i = 0; a && i < a.length; i += ITEM) f(a[i], a[i + 1], a[i + 2], a[i + 3], a[i + 4]);
      };
      const trunk = (r: number) => (x: number, y: number, z: number, s: number) =>
        add(RAPIER.ColliderDesc.cylinder(2, r * s), x, y + 2, z);
      each(data.scenery.pine, trunk(0.3)); each(data.scenery.oak, trunk(0.35));
      each(data.scenery.cactus, trunk(0.35)); each(data.scenery.lamp, trunk(0.12));
      each(data.scenery.rock, (x, y, z, s) => { if (s > 0.8) add(RAPIER.ColliderDesc.ball(s * 0.8), x, y, z); });
      each(data.scenery.station, (x, y, z, _s, r) => {
        const part = (w: number, h: number, d: number, px: number, pz: number) =>
          add(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2), x + px * Math.cos(r) + pz * Math.sin(r), y + h / 2, z - px * Math.sin(r) + pz * Math.cos(r), r);
        part(13, 3.4, 4.5, 0, -6.4); part(8.4, 1.6, 1, 0, 2); part(0.4, 6, 0.4, -16, 8);
      });
      for (let i = 0, w = data.walls; w && i < w.length; i += 5) { // half a metre thick, tall enough to stop a car anywhere
        const y = data.heights[Math.round((w[i] / CHUNK) * n) * (n + 1) + Math.round((w[i + 1] / CHUNK) * n)];
        add(RAPIER.ColliderDesc.cuboid(0.25, w[i + 3] / 2, w[i + 2]), w[i], y + w[i + 3] / 2 - 0.5, w[i + 1], w[i + 4]);
      }
      each(data.scenery.house, (x, y, z, s, r) => add(RAPIER.ColliderDesc.cuboid(4 * s, 3 * s, 5 * s), x, y + 2, z, r));
    });
  }

  step() { this.world.step(); }
}
export { RAPIER };

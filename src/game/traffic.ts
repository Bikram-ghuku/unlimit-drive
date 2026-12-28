import type * as THREE from 'three';
import { Driver, TRAFFIC } from '../sim/ai';
import { Car } from '../sim/car';
import { type Node, routePath } from '../sim/path';
import type { Physics, XZ } from '../sim/physics';
import { CarView } from '../view/car';
import type { Terrain } from '../world/terrain';
import { CELL, laneOf } from '../world/roads';

const PAINTS = [0xe8e6df, 0x3d4a57, 0x9aa3a8, 0x2f5d8a, 0x8a3b32, 0xc7a94b, 0x46614a, 0x1f2326];

/** Keeps a handful of ordinary cars driving the roads around the player. */
export class Traffic {
  list: { car: Car; view: CarView; driver: Driver }[] = [];
  private wait = 0;
  constructor(private scene: THREE.Object3D, private phys: Physics, private terrain: Terrain) {}

  clear() { for (const t of this.list) this.remove(t); this.list = []; }
  private remove(t: Traffic['list'][number]) { t.car.dispose(); t.view.dispose(); }

  update(dt: number, player: XZ, count: number, wet: number, cars: Car[]) {
    this.list = this.list.filter((t) => {
      const d = Math.hypot(t.car.pose.x - player.x, t.car.pose.z - player.z);
      const done = t.driver.s > t.driver.path.len - 30 || t.driver.stuckFor > 8 || t.car.stuck;
      if (d < 650 && !(done && d > 120) && !(t.car.stuck)) return true;
      this.remove(t);
      return false;
    });
    this.wait -= dt;
    if (this.list.length < count && this.wait <= 0) { this.wait = 0.25; this.spawn(player); }
    for (const t of this.list) { t.driver.update(dt, wet, cars, false); t.car.update(wet); }
  }

  private spawn(player: XZ) {
    const roads = this.terrain.roads, pick = () => Math.floor(Math.random() * 3) - 1;
    const nodes: Node[] = [[Math.floor(player.x / CELL) + pick(), Math.floor(player.z / CELL) + pick()]];
    while (nodes.length < 7) {
      const last = nodes[nodes.length - 1];
      const next = roads.neighbours(...last).filter((n) => !nodes.some((m) => m[0] === n[0] && m[1] === n[1]));
      if (!next.length) break;
      nodes.push(next[Math.floor(Math.random() * next.length)]);
    }
    if (nodes.length < 3) return;
    const path = routePath(roads, nodes, false), s = 20 + Math.random() * 400, p = path.at(s);
    const inner = Math.random() < 0.4, lane = laneOf(path.w[path.idx(Math.round(s / path.ds))], inner);
    const x = p.x - p.tz * lane, z = p.z + p.tx * lane, d = Math.hypot(x - player.x, z - player.z);
    if (d < 230 || d > 560 || this.list.some((t) => Math.hypot(t.car.pose.x - x, t.car.pose.z - z) < 25)) return;
    const car = new Car(this.phys, this.terrain, x, z, Math.atan2(p.tx, p.tz));
    const driver = new Driver(car, path, s, TRAFFIC, lane);
    driver.traffic = inner ? 'inner' : 'outer';
    this.list.push({ car, view: new CarView(this.scene, PAINTS[Math.floor(Math.random() * PAINTS.length)]), driver });
  }
}

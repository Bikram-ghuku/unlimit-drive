import { beforeAll, describe, expect, it } from 'vitest';
import { Driver, SKILLS } from '../src/sim/ai';
import { Car } from '../src/sim/car';
import { DT, Physics } from '../src/sim/physics';
import { Course, routeAt, routesNear } from '../src/sim/race';
import { buildings, CampusNet, occupied, start, tower, within } from '../src/world/campus';
import { along, CELL, stationOf } from '../src/world/roads';
import { CAMPUS_SEED, CHUNK, makeTerrain, type Terrain } from '../src/world/terrain';

let t: Terrain, net: CampusNet;
beforeAll(async () => { await Physics.init(); t = await makeTerrain(CAMPUS_SEED); net = t.roads as CampusNet; });

describe('IIT Kharagpur map', () => {
  it('is one connected network whose roads meet at their junctions', () => {
    const seen = new Set([0]), todo = [0];
    while (todo.length) for (const [n] of net.neighbours(todo.pop()!)) if (!seen.has(n)) { seen.add(n); todo.push(n); }
    expect(seen.size).toBe(new Set(net.all.flatMap((e) => [e.a[0], e.b[0]])).size);
    for (const e of net.all) for (const [n, q] of [[e.a, 0], [e.b, e.n - 1]] as const) {
      const p = net.node(n[0]);
      expect(Math.hypot(p.x - e.x[q], p.z - e.z[q])).toBeLessThan(0.01);
      expect(e.y[q]).toBeCloseTo(net.nodeY(n[0]), 5);
    }
  });
  it('keeps buildings, trees and lamps off the roads', () => {
    for (const e of net.all) for (let s = 0; s <= e.len; s += 2) { const p = along(e, s); for (const b of buildings) if (Math.hypot(b.x - p.x, b.z - p.z) < b.r) expect(within(b.p, p.x, p.z), `${e.key} at ${s}`).toBe(false); }
    let trees = 0;
    for (let cx = -3; cx <= 3; cx++) for (let cz = -3; cz <= 3; cz++) for (const [k, a] of Object.entries(t.scenery(cx, cz))) for (let i = 0; i < a.length; i += 6) {
      const x = cx * CHUNK + a[i], z = cz * CHUNK + a[i + 2];
      if (k === 'station') continue;
      trees++;
      const h = net.nearest(x, z); if (h.edge) expect(h.dist, k).toBeGreaterThan(h.edge.half + 0.9);
      if (k === 'oak') expect(occupied(x, z, 4)).toBe(false);
    }
    expect(trees).toBeGreaterThan(500);
  });
  it('is level across roads and forecourts', () => {
    for (const e of net.all) { const s = stationOf(e), c = along(e, e.len / 2), p = along(e, e.len / 2, e.half); expect(Math.abs(t.height(p.x, p.z) - c.y)).toBeLessThan(0.06); if (s) expect(Math.abs(t.height(s.x, s.z) - s.y)).toBeLessThan(0.15); }
  });
  it('starts on the road in front of the Main Building', () => {
    const h = net.nearest(start.x, start.z);
    expect(h.dist).toBeLessThan(h.edge!.half); expect(occupied(start.x, start.z, 3)).toBe(false);
    expect(Math.hypot(tower.x - start.x, tower.z - start.z)).toBeLessThan(90);
  });
  it('has walls that stop a car', () => {
    const e = net.all.find((q) => q.half > 4 && q.len > 200)!, p = along(e, 100), phys = new Physics((cx, cz, done) => done(t.collider(cx, cz)));
    const b = buildings.find((q) => q.main)!; let hit = 0;
    for (let i = 0; i < b.p.length && !hit; i += 2) { // drive straight at a long wall from outside
      const j = (i + 2) % b.p.length, dx = b.p[j] - b.p[i], dz = b.p[j + 1] - b.p[i + 1], l = Math.hypot(dx, dz);
      if (l < 25) continue;
      const mx = (b.p[i] + b.p[j]) / 2, mz = (b.p[i + 1] + b.p[j + 1]) / 2, nx = dz / l, nz = -dx / l;
      if ([3, 6, 9, 12, 15, 18, 21].some((d) => occupied(mx + nx * d, mz + nz * d, 2))) continue;
      phys.recentre({ x: mx, z: mz }, 0);
      const car = new Car(phys, t, mx + nx * 20, mz + nz * 20, Math.atan2(-nx, -nz));
      for (let q = 0; q < 5; q += DT) { phys.keepGround([car.pose]); car.controls.throttle = 1; car.update(0); phys.step(); car.sync(); }
      expect(within(b.p, car.pose.x, car.pose.z)).toBe(false);
      expect(Math.hypot(car.pose.x - mx, car.pose.z - mz)).toBeLessThan(19); hit++;
    }
    expect(hit).toBe(1); expect(p).toBeTruthy();
  });
});

describe('campus races', () => {
  it('are all on the map', () => { expect(routesNear(net, 0, 0, 5000, CELL).map((r) => r.name)).toHaveLength(5); });
  for (let k = 0; k < 5; k++) it(`AI driver finishes race ${k}`, () => {
    const c = new Course(net, routeAt(net, k, 0)!, 1), g = c.grid(0), phys = new Physics((cx, cz, done) => done(t.collider(cx, cz)));
    phys.recentre(g, 0);
    const car = new Car(phys, t, g.x, g.z, g.heading), ai = new Driver(car, c.path, c.startS + g.dist, SKILLS.medium);
    let time = 0, off = 0;
    while (ai.s - c.startS < c.total && time < 500) {
      phys.keepGround([car.pose]); ai.update(DT, 0, [car], true); car.update(0); phys.step(); car.sync(); phys.recentre(car.pose); time += DT;
      if (!car.onRoad) off += DT;
    }
    console.log(`${c.route.name}: ${(c.total / 1000).toFixed(2)} km in ${time.toFixed(0)} s, ${off.toFixed(1)} s off the road`);
    expect(ai.s - c.startS).toBeGreaterThanOrEqual(c.total); expect(off).toBeLessThan(time * 0.06);
  }, 60000);
});

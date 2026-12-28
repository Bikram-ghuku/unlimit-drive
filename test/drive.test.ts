import { beforeAll, describe, expect, it } from 'vitest';
import { Terrain } from '../src/world/terrain';
import { CELL } from '../src/world/roads';
import { DT, Physics, RAPIER } from '../src/sim/physics';
import { Car } from '../src/sim/car';
import { Driver, SKILLS } from '../src/sim/ai';
import { Course, Progress, routesNear } from '../src/sim/race';

const world = (seed: number) => {
  const terrain = new Terrain(seed);
  return { terrain, phys: new Physics((cx, cz, done) => done(terrain.collider(cx, cz))) };
};
beforeAll(() => Physics.init());

describe('driving', () => {
  it('gives Rapier the same ground the mesh shows', () => {
    const { terrain, phys } = world(4);
    phys.keepGround([{ x: 128, z: 128 }]);
    phys.step();
    for (let q = 0; q < 60; q++) {
      const x = 20 + q * 3.3, z = 230 - q * 2.9;
      const hit = phys.world.castRay(new RAPIER.Ray({ x, y: 400, z }, { x: 0, y: -1, z: 0 }), 800, true,
        undefined, undefined, undefined, undefined, (c) => c.shapeType() === RAPIER.ShapeType.HeightField)!;
      expect(Math.abs(400 - hit.timeOfImpact - terrain.height(x, z))).toBeLessThan(0.6);
    }
  });

  const straight = () => {
    const w = world(7), e = w.terrain.roads.near(0, 0, CELL, CELL, 0)[0], q = 8;
    const heading = Math.atan2(e.x[q + 1] - e.x[q], e.z[q + 1] - e.z[q]);
    w.phys.recentre({ x: e.x[q], z: e.z[q] }, 0);
    const car = new Car(w.phys, w.terrain, e.x[q], e.z[q], heading);
    const run = (secs: number) => {
      for (let t = 0; t < secs; t += DT) { w.phys.keepGround([car.pose]); car.update(0); w.phys.step(); car.sync(); }
    };
    return { ...w, car, run };
  };

  it('settles, accelerates, brakes, reverses, and steers right for positive steer', () => {
    const { car, run } = straight();
    run(1);
    expect(Math.abs(car.speed)).toBeLessThan(0.3);
    expect(car.grounded).toBe(4);
    car.controls.throttle = 1; run(3);
    console.log('speed after 3s', car.speed);
    expect(car.speed).toBeGreaterThan(15);
    const h = car.heading;
    car.controls.throttle = 0; car.controls.steer = 1; run(0.5);
    expect(Math.sin(car.heading - h)).toBeLessThan(-0.05);
    car.controls.steer = 0; car.controls.brake = 1; run(2.2);
    expect(car.speed).toBeLessThan(2);
    run(2);
    expect(car.speed).toBeLessThan(-2);
  });

  it.each([['easy', 0], ['medium', 0], ['hard', 0], ['hard', 1]] as const)('AI (%s, wet %s) completes races cleanly', (level, wet) => {
    const { terrain, phys } = world(7);
    const routes = routesNear(terrain.roads, 0, 0, 4000, CELL).slice(0, 5);
    for (const route of routes) {
      const c = new Course(terrain.roads, route, 1), g = c.grid(0), p = new Progress(c, g.dist);
      phys.recentre(g, 0);
      const car = new Car(phys, terrain, g.x, g.z, g.heading);
      const ai = new Driver(car, c.path, c.startS + g.dist, SKILLS[level]);
      let t = 0, off = 0, top = 0, resets = 0;
      while (p.finishedAt === null && t < 400) {
        phys.recentre(car.pose); phys.keepGround([car.pose]);
        ai.update(DT, wet, [], true); car.update(wet); phys.step(); car.sync();
        t += DT; p.update(car.pose.x, car.pose.z, t);
        if (!car.onRoad) off += DT;
        top = Math.max(top, car.speed);
        if (car.stuck || ai.stuckFor > 3) { resets++; p.resetPoint(); ai.reset(c.startS + p.dist); }
      }
      console.log(level, wet, route.name, route.kind, `${c.total.toFixed(0)}m ${t.toFixed(1)}s avg ${(c.total / t * 3.6).toFixed(0)}km/h top ${(top * 3.6).toFixed(0)} off ${off.toFixed(1)}s resets ${resets}`);
      expect(p.finishedAt).not.toBeNull();
      expect(resets).toBeLessThanOrEqual(1);
      car.dispose();
    }
  }, 120000);

  it.each([42, 7, 1001])('gets a full grid of eight cars to the finish (world %s)', (seed) => {
    const { terrain, phys } = world(seed);
    const route = routesNear(terrain.roads, 0, 0, 5000, CELL).find((r) => r.kind === 'circuit')!;
    const c = new Course(terrain.roads, route, 1);
    phys.recentre(c.grid(0), 0);
    const grid = Array.from({ length: 8 }, (_, i) => {
      const g = c.grid(i), car = new Car(phys, terrain, g.x, g.z, g.heading), k = 1 - i * 0.022, s = SKILLS.medium;
      return { car, p: new Progress(c, g.dist), resets: 0, ai: new Driver(car, c.path, c.startS + g.dist, { ...s, grip: s.grip * k, top: s.top * k }, (i % 2 ? 1 : -1) * (0.6 + (i % 3) * 0.6)) };
    });
    const cars = grid.map((g) => g.car);
    let t = 0;
    while (grid.some((g) => g.p.finishedAt === null) && t < 400) {
      phys.recentre(cars[0].pose); phys.keepGround(cars.map((q) => q.pose));
      for (const g of grid) {
        g.ai.update(DT, 0, cars, true);
        if (g.car.stuck || g.ai.stuckFor > 3) { g.resets++; g.p.resetPoint(); g.ai.reset(c.startS + g.p.dist); }
        g.car.update(0);
      }
      phys.step(); t += DT;
      for (const g of grid) { g.car.sync(); g.p.update(g.car.pose.x, g.car.pose.z, t); }
    }
    console.log('grid', c.total.toFixed(0) + 'm', grid.map((g) => `${g.p.finishedAt?.toFixed(1)}s/${g.resets}`).join(' '));
    for (const g of grid) { expect(g.p.finishedAt).not.toBeNull(); expect(g.resets).toBeLessThan(4); }
  }, 60000);

  it('survives an origin shift at speed', () => {
    const { car, run, phys } = straight();
    run(1); car.controls.throttle = 0.6; run(2);
    const before = { ...car.pose }, v = car.speed;
    phys.recentre({ x: car.pose.x + 5000, z: car.pose.z }, 1);
    phys.recentre(car.pose, 1);
    run(0.1);
    expect(Math.hypot(car.pose.x - before.x, car.pose.z - before.z)).toBeLessThan(v * 0.2);
    expect(Math.abs(car.speed - v)).toBeLessThan(3);
  });
});

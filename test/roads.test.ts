import { beforeAll, describe, expect, it } from 'vitest';
import { DT, Physics } from '../src/sim/physics';
import { Car } from '../src/sim/car';
import { along, CELL, type Edge, ROAD_HALF, stationOf } from '../src/world/roads';
import { Terrain } from '../src/world/terrain';

beforeAll(() => Physics.init());
const edges = (t: Terrain, n = 8) => t.roads.near(-n * CELL, -n * CELL, n * CELL, n * CELL, 0);

describe('road types', () => {
  it('has all four, with highways that never break', () => {
    const t = new Terrain(7), all = edges(t), count: Record<string, number> = {};
    for (const e of all) count[e.kind] = (count[e.kind] ?? 0) + 1;
    console.log(count);
    for (const k of ['highway', 'main', 'country', 'track']) expect(count[k]).toBeGreaterThan(10);
    for (const e of all.filter((q) => q.kind === 'highway')) {
      const next = e.d ? t.roads.edge(e.i, e.j + 1, 1) : t.roads.edge(e.i + 1, e.j, 0);
      expect(next?.kind).toBe('highway');
      expect(Math.hypot(next!.x[0] - e.x[e.n - 1], next!.z[0] - e.z[e.n - 1])).toBeLessThan(0.01);
    }
  });
  it('is level from edge to edge on every kind of road', () => {
    const t = new Terrain(42), seen = new Set<string>();
    for (const e of edges(t, 4)) for (const f of [0.3, 0.5, 0.7]) for (const side of [-1, 1]) {
      const c = along(e, e.len * f), p = along(e, e.len * f, side * e.half);
      if (t.roads.near(p.x, p.z, p.x, p.z, 60).length > 1) continue;
      seen.add(e.kind);
      expect(Math.abs(t.height(p.x, p.z) - c.y), e.key).toBeLessThan(0.5);
    }
    expect(seen.size).toBe(4);
  });
});

describe('fuel stations', () => {
  it('stand on level paving clear of scenery, never far away', () => {
    for (const seed of [7, 42, 1001]) {
      const t = new Terrain(seed), list = edges(t).filter((e) => e.station >= 0) as Edge[];
      let worst = 0;
      for (const e of list) for (const s of [-18, 0, 18]) for (const off of [2, 10, 19]) {
        const p = along(e, e.station + s, e.stationSide * (e.half + off));
        worst = Math.max(worst, Math.abs(t.height(p.x, p.z) - p.y));
        expect(t.sample(p.x, p.z, [e], { h: 0, road: 0 }).road).toBeLessThan(ROAD_HALF + 0.5);
      }
      let far = 0;
      for (let a = 0; a < 60; a++) { const x = ((a * 7919) % 40000) - 20000, z = ((a * 104729) % 40000) - 20000, s = t.roads.stationNear(x, z); far = Math.max(far, s ? Math.hypot(s.x - x, s.z - z) : Infinity); }
      console.log(`seed ${seed}: ${list.length} of ${edges(t).length} roads have one, worst step ${worst.toFixed(2)} m, farthest ${(far / 1000).toFixed(1)} km`);
      expect(worst).toBeLessThan(1.2); expect(far).toBeLessThan(4500);
    }
  });
});

describe('fuel', () => {
  const setup = (mode: 'automatic' | 'manual' | 'clutch') => {
    const t = new Terrain(7), s = stationOf(edges(t).find((e) => e.station >= 0 && e.half >= 5)!)!, e = s.edge;
    const p = along(e, 40, e.half * 0.48), phys = new Physics((cx, cz, done) => done(t.collider(cx, cz)));
    phys.recentre(p, 0);
    const car = new Car(phys, t, p.x, p.z, Math.atan2(p.tx, p.tz));
    car.setTransmission(mode); car.usesFuel = true;
    const run = (secs: number) => { for (let q = 0; q < secs; q += DT) { phys.keepGround([car.pose]); car.update(0); phys.step(); car.sync(); } };
    return { car, run, s, t };
  };
  it('burns faster under power, and an empty tank stops the engine in every gearbox', () => {
    for (const mode of ['automatic', 'manual', 'clutch'] as const) {
      const { car, run } = setup(mode);
      run(1); const idle = 1 - car.fuel; expect(idle).toBeGreaterThan(0);
      if (mode === 'automatic') { car.controls.throttle = 1; run(2); expect(1 - car.fuel).toBeGreaterThan(idle * 5); }
      car.controls.throttle = 0; car.controls.brake = 1; if (mode === 'automatic') run(1.5); car.controls.brake = 0;
      car.fuel = 0; const v = Math.abs(car.speed);
      car.controls.throttle = 1; run(2);
      expect(Math.abs(car.speed), mode).toBeLessThan(v + 1); expect(car.rpm).toBe(0);
      car.fuel = 1; if (mode === 'automatic') { run(2); expect(car.speed).toBeGreaterThan(5); }
      if (mode === 'manual') { run(3); expect(car.speed).toBeGreaterThan(5); }
    }
  });
  it('counts the forecourt as paved', () => {
    const { car, run, s } = setup('automatic');
    car.place(s.x + Math.sin(s.face) * 4.6, s.z + Math.cos(s.face) * 4.6, s.face + Math.PI / 2);
    run(1);
    expect(car.onRoad).toBe(true); expect(car.grounded).toBe(4); expect(Math.abs(car.speed)).toBeLessThan(0.3);
  });
});

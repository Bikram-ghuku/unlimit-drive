import { describe, expect, it } from 'vitest';
import { Terrain } from '../src/world/terrain';
import { CELL, ROAD_HALF } from '../src/world/roads';
import { Course, Progress, routesNear } from '../src/sim/race';

describe('races', () => {
  it('generates connected routes that stay on the road', () => {
    let circuits = 0, sprints = 0;
    for (const seed of [1, 7, 42]) {
      const { roads } = new Terrain(seed);
      const routes = routesNear(roads, 0, 0, 6000, CELL);
      expect(routes.length).toBeGreaterThan(20);
      for (const r of routes) {
        r.kind === 'circuit' ? circuits++ : sprints++;
        const c = new Course(roads, r, r.laps), s = c.at(0);
        expect(Math.hypot(s.x - r.x, s.z - r.z)).toBeLessThan(12);
        for (let i = 0; i < c.path.n; i += 3) {
          const j = Math.min(...r.nodes.map((n) => Math.hypot(roads.node(...n).x - c.path.x[i], roads.node(...n).z - c.path.z[i])));
          const d = roads.nearest(c.path.x[i], c.path.z[i]).dist;
          expect(d < ROAD_HALF || j < 14, `${r.id} off road by ${d}`).toBe(true);
        }
      }
    }
    expect(circuits).toBeGreaterThan(10);
    expect(sprints).toBeGreaterThan(10);
  });

  const setup = () => {
    const { roads } = new Terrain(7);
    const r = routesNear(roads, 0, 0, 6000, CELL).find((q) => q.kind === 'circuit')!;
    return new Course(roads, r, 2);
  };

  it('finishes after every gate has been passed, counting laps', () => {
    const c = setup(), p = new Progress(c);
    for (let d = -7; d < c.total + 5; d += 2) { const q = c.at(d); p.update(q.x, q.z, d); }
    expect(p.finishedAt).not.toBeNull();
    expect(p.gate).toBe(c.gates.length);
    expect(p.lapTimes).toHaveLength(2);
  });

  it('cannot be finished by cutting across or by reversing over the line', () => {
    const c = setup(), cut = new Progress(c), back = new Progress(c);
    for (let d = -7; d < 100; d += 2) { const q = c.at(d); cut.update(q.x, q.z, d); }
    for (let d = c.path.len * 0.6; d < c.total; d += 2) { const q = c.at(d); cut.update(q.x, q.z, d); }
    expect(cut.finishedAt).toBeNull();
    for (let d = -7; d > -c.path.len * 2; d -= 2) { const q = c.at(d); back.update(q.x, q.z, -d); }
    expect(back.gate).toBe(0);
  });
});

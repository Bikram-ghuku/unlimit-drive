import { describe, expect, it } from 'vitest';
import { CHUNK, LOD_CELLS, Terrain } from '../src/world/terrain';
import { CELL, reach } from '../src/world/roads';

const spots: [number, number][] = [[0, 0], [7, -4], [-31, 22], [4000, -9000]];

describe('world', () => {
  it('is identical for the same seed and different for another', () => {
    const a = new Terrain(5).mesh(3, -2, 1, true), b = new Terrain(5).mesh(3, -2, 1, true), c = new Terrain(6).mesh(3, -2, 1, true);
    expect(a).toEqual(b);
    expect(a.positions).not.toEqual(c.positions);
  });

  it('matches heights along chunk edges', () => {
    const t = new Terrain(12), n = LOD_CELLS[0], w = n + 1;
    for (const [cx, cz] of spots) {
      const a = t.collider(cx, cz).heights, right = t.collider(cx + 1, cz).heights, down = t.collider(cx, cz + 1).heights;
      for (let q = 0; q <= n; q++) {
        expect(a[n * w + q]).toBeCloseTo(right[q], 3);
        expect(a[q * w + n]).toBeCloseTo(down[q * w], 3);
      }
    }
  });

  it('has no cliffs caused by roads', () => {
    const t = new Terrain(3);
    let worst = 0;
    for (const [cx, cz] of spots) {
      const h = t.collider(cx, cz).heights, w = LOD_CELLS[0] + 1;
      for (let i = 0; i < h.length; i++) if (i % w) worst = Math.max(worst, Math.abs(h[i] - h[i - 1]) / (CHUNK / (w - 1)));
    }
    expect(worst).toBeLessThan(2.5);
  });

  it('joins roads at junctions at the same place and height, with drivable grades', () => {
    for (const seed of [1, 2, 99]) {
      const { roads } = new Terrain(seed);
      for (let i = -6; i < 6; i++) for (let j = -6; j < 6; j++) for (const d of [0, 1] as const) {
        const e = roads.edge(i, j, d);
        if (!e) continue;
        const a = roads.node(i, j), b = roads.node(i + (d ? 0 : 1), j + d), last = e.n - 1;
        expect(Math.hypot(e.x[0] - a.x, e.z[0] - a.z)).toBeLessThan(0.01);
        expect(Math.hypot(e.x[last] - b.x, e.z[last] - b.z)).toBeLessThan(0.01);
        expect(e.y[0]).toBeCloseTo(roads.nodeY(i, j), 5);
        expect(e.y[last]).toBeCloseTo(roads.nodeY(i + (d ? 0 : 1), j + d), 5);
        for (let q = 1; q < e.n; q++) expect(Math.abs(e.y[q] - e.y[q - 1]) / e.ds).toBeLessThan(0.3);
      }
    }
  });

  it('is flat across the road and keeps scenery off it', () => {
    const t = new Terrain(8);
    const e = t.roads.near(0, 0, CELL, CELL, 0)[0];
    for (let q = 8; q < e.n - 8; q += 5) {
      expect(t.height(e.x[q], e.z[q])).toBeCloseTo(e.y[q], 1);
      expect(e.y[q]).toBeGreaterThan(1);
    }
    for (const [cx, cz] of spots) for (const [kind, a] of Object.entries(t.scenery(cx, cz))) {
      for (let i = 0; i < a.length; i += 6) {
        if (kind === 'station') continue; // stands on its own paving
        const h = t.roads.nearest(cx * CHUNK + a[i], cz * CHUNK + a[i + 2]);
        if (h.edge) expect(h.dist, kind).toBeGreaterThan(reach(h.edge, h.s, h.side) + 0.9);
      }
    }
  });
});

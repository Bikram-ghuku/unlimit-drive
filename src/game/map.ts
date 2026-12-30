import type { Course, Route } from '../sim/race';
import { routesNear } from '../sim/race';
import { CELL, type RoadKind, stationOf } from '../world/roads';
import type { Terrain } from '../world/terrain';
import type { XZ } from '../sim/physics';

export interface MapScene { me: XZ; heading: number; cars: XZ[]; course: Course | null; ahead: number }

/** Draws roads, cars and races on a canvas. Up is the driving direction, or +z on the full map. */
export function drawMap(cv: HTMLCanvasElement, terrain: Terrain, centre: XZ, up: number, radius: number, s: MapScene, labels: boolean): { route: Route; px: number; py: number }[] {
  const dpr = Math.min(devicePixelRatio, 2), w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d')!, k = Math.min(w, h) / 2 / radius, S = Math.sin(up), C = Math.cos(up);
  const P = (x: number, z: number): [number, number] => {
    const dx = x - centre.x, dz = z - centre.z;
    return [w / 2 + (-dx * C + dz * S) * k, h / 2 - (dx * S + dz * C) * k];
  };
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#23282b'; g.fillRect(0, 0, w, h);
  g.imageSmoothingEnabled = true;
  g.save();
  g.translate(w / 2, h / 2); g.rotate(up);
  const tile = groundImage(terrain, centre, radius * (labels ? Math.max(w, h) / Math.min(w, h) : 1.45), labels);
  // The image is drawn with +z up and +x to the left, matching P() at up = 0.
  g.drawImage(tile.canvas, (tile.x - centre.x) * -k - tile.half * k, (tile.z - centre.z) * -k - tile.half * k, tile.half * 2 * k, tile.half * 2 * k);
  g.restore();
  if (terrain.fixed) {
    g.save(); g.transform(-C * k, -S * k, S * k, -C * k, w / 2 + (centre.x * C - centre.z * S) * k, h / 2 + (centre.x * S + centre.z * C) * k);
    g.fillStyle = '#6f8a4c'; g.fill(terrain.fixed.plan.fields); g.fillStyle = '#b9a98c'; g.fill(terrain.fixed.plan.buildings);
    g.restore();
  }
  g.lineCap = g.lineJoin = 'round';
  const rx = w / 2 / k, rz = h / 2 / k, r = Math.hypot(rx, rz);
  const step = radius > 1500 ? 6 : 3;
  const edges = terrain.roads.near(centre.x - r, centre.z - r, centre.x + r, centre.z + r, 0);
  const trace = (kinds: RoadKind[]) => {
    g.beginPath();
    for (const e of edges) if (kinds.includes(e.kind)) {
      g.moveTo(...P(e.x[0], e.z[0]));
      for (let q = step; q < e.n - 1; q += step) g.lineTo(...P(e.x[q], e.z[q]));
      g.lineTo(...P(e.x[e.n - 1], e.z[e.n - 1]));
    }
  };
  const line = (color: string, width: number) => { g.strokeStyle = color; g.lineWidth = width; g.stroke(); };
  trace(['highway', 'main', 'country', 'track']); line('#23282b', Math.max(3, 11 * k));
  trace(['track']); g.setLineDash([5, 4]); line('#c9b48c', Math.max(1.4, 6 * k)); g.setLineDash([]);
  trace(['country']); line('#c3c4be', Math.max(1.2, 7 * k));
  trace(['main']); line('#e4e5df', Math.max(2, 10 * k));
  trace(['highway']); line('#23282b', Math.max(6, 24 * k)); line('#e9a53a', Math.max(4, 19 * k)); line('#23282b', Math.max(0.8, 1.5 * k));
  if (radius < 3600) for (const e of edges) { const f = stationOf(e); if (f) pump(g, ...P(f.x, f.z), labels ? 8 : 6); }

  if (s.course) {
    const p = s.course.path;
    g.beginPath();
    for (let q = 0; q < p.n; q += 4) g.lineTo(...P(p.x[q], p.z[q]));
    if (p.closed) g.closePath();
    g.strokeStyle = '#f2b51d'; g.lineWidth = Math.max(3, 12 * k); g.stroke();
    const next = s.course.gates[s.ahead];
    if (next !== undefined) { const c = s.course.at(next); dot(g, ...P(c.x, c.z), 5, '#fff', '#23282b'); }
  }
  const found: { route: Route; px: number; py: number }[] = [];
  if (!s.course) for (const route of routesNear(terrain.roads, centre.x, centre.z, r, CELL)) {
    const [px, py] = P(route.x, route.z);
    found.push({ route, px, py });
    flag(g, px, py, labels ? 9 : 6);
    if (labels && radius < 3200) {
      g.font = '500 13px "Overpass Variable", sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
      g.lineWidth = 4; g.strokeStyle = '#23282b'; g.strokeText(route.name, px + 13, py);
      g.fillStyle = '#f4f1e8'; g.fillText(route.name, px + 13, py);
    }
  }
  if (labels && terrain.fixed) names(g, terrain.fixed.labels, P, w, h, found);
  for (const c of s.cars) dot(g, ...P(c.x, c.z), s.course ? 4 : 2.5, s.course ? '#7cc4ee' : '#c4c9c8', '#23282b');
  const [mx, my] = P(s.me.x, s.me.z), a = up - s.heading;
  g.save(); g.translate(mx, my); g.rotate(a);
  g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 7); g.lineTo(0, 4); g.lineTo(-6, 7); g.closePath();
  g.fillStyle = '#ff5a3c'; g.fill(); g.lineWidth = 1.5; g.strokeStyle = '#fff'; g.stroke(); g.restore();
  return found;
}

/** Place names, biggest places first, skipping any that would overlap. */
function names(g: CanvasRenderingContext2D, list: [string, number, number][], P: (x: number, z: number) => [number, number], w: number, h: number, flags: { route: Route; px: number; py: number }[]) {
  g.font = '500 12px "Overpass Variable", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3.5; g.strokeStyle = '#23282b';
  const used = flags.map((f) => [f.px - 12, f.py - 12, f.px + 20 + f.route.name.length * 7.5, f.py + 12]);
  for (const [name, x, z] of list) {
    const [px, y0] = P(x, z), r = g.measureText(name).width / 2 + 5, box = (y: number) => [px - r, y - 9, px + r, y + 9];
    // Shift a name a little to clear another before giving up on it.
    const py = [y0, y0 + 14, y0 - 14].find((y) => { const b = box(y); return !used.some((u) => u[0] < b[2] && u[2] > b[0] && u[1] < b[3] && u[3] > b[1]); });
    if (py === undefined || px < 0 || py < 0 || px > w || py > h) continue;
    used.push(box(py)); g.strokeText(name, px, py); g.fillStyle = '#e6dcc4'; g.fillText(name, px, py);
  }
}

interface Ground { canvas: HTMLCanvasElement; x: number; z: number; half: number }
const grounds: Record<string, Ground | undefined> = {};
/** A small shaded picture of the land, redrawn only when the view leaves it. */
function groundImage(t: Terrain, c: XZ, need: number, large: boolean): Ground {
  const old = grounds[String(large)];
  if (old && Math.abs(old.x - c.x) + need <= old.half && Math.abs(old.z - c.z) + need <= old.half && old.half < need * 1.8) return old;
  const n = large ? 150 : 64, half = need * 1.35, canvas = old?.canvas ?? document.createElement('canvas');
  canvas.width = canvas.height = n;
  const g = canvas.getContext('2d')!, img = g.createImageData(n, n), px = (2 * half) / n, row = new Float32Array(n);
  for (let j = 0; j < n; j++) for (let i = 0, prev = 0; i < n; i++) {
    const x = c.x + half - (i + 0.5) * px, z = c.z + half - (j + 0.5) * px, h = t.base(x, z), o = (j * n + i) * 4;
    const [gr, f, d, s] = t.biome(x, z);
    const light = i && j ? Math.max(-0.3, Math.min(0.3, ((h - prev) + (h - row[i])) / px * 1.1)) : 0;
    prev = h; row[i] = h;
    const snow = Math.min(1, s + Math.max(0, Math.min(1, (h - 85) / 30)) * (1 - d)), keep = 1 - snow;
    const rgb = h < 0 ? [58, 98, 116] : [[92, 66, 158, 0], [116, 92, 134, 0], [66, 58, 92, 0]].map((m, q) =>
      ((m[0] * gr + m[1] * f + m[2] * d) / Math.max(gr + f + d, 0.001) * keep + [172, 182, 188][q] * snow) * (1 + light));
    img.data.set([rgb[0], rgb[1], rgb[2], 255], o);
  }
  g.putImageData(img, 0, 0);
  return (grounds[String(large)] = { canvas, x: c.x, z: c.z, half });
}

function dot(g: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, line: string) {
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill(); g.lineWidth = 1.5; g.strokeStyle = line; g.stroke();
}
/** Fuel station: a white tile with a pump on it. */
function pump(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  g.fillStyle = '#f4f4f2'; g.strokeStyle = '#17181a'; g.lineWidth = 1; g.beginPath(); g.roundRect(x - r, y - r, r * 2, r * 2, r * 0.4); g.fill(); g.stroke();
  const u = r / 8;
  g.fillStyle = '#17181a'; g.fillRect(x - 4.5 * u, y - 5 * u, 6 * u, 10 * u); g.fillStyle = '#f4f4f2'; g.fillRect(x - 3.2 * u, y - 3.6 * u, 3.4 * u, 2.6 * u);
  g.lineWidth = 1.2 * u; g.beginPath(); g.moveTo(x + 1.5 * u, y); g.lineTo(x + 3.2 * u, y); g.lineTo(x + 3.2 * u, y + 3 * u); g.lineTo(x + 4.8 * u, y + 3 * u); g.lineTo(x + 4.8 * u, y - 2.5 * u); g.lineTo(x + 3 * u, y - 4.4 * u); g.stroke();
}
function flag(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  dot(g, x, y, r, '#f2b51d', '#23282b');
  const q = r * 0.42;
  g.fillStyle = '#23282b'; g.fillRect(x - q, y - q, q, q); g.fillRect(x, y, q, q);
}

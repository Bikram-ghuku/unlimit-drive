// Turns OpenStreetMap data into src/world/campus.json, the fixed IIT Kharagpur map.
// Only needed to refresh the map:
//   curl https://overpass-api.de/api/interpreter --data-urlencode data@scripts/campus.overpassql -o /tmp/kgp.json
//   node scripts/campus.mjs /tmp/kgp.json
import { readFileSync, writeFileSync } from 'node:fs';

const LAT = 22.3165, LON = 87.3085; // world origin
// The game's map has +z up and +x to the left, so east is -x.
const XZ = (p) => [-(p.lon - LON) * 111320 * Math.cos((LAT * Math.PI) / 180), (p.lat - LAT) * 110700];
const at = (lat, lon) => XZ({ lat, lon });
const ways = JSON.parse(readFileSync(process.argv[2], 'utf8')).elements.filter((e) => e.type === 'way' && e.geometry);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const segDist = (p, a, b) => {
  const vx = b[0] - a[0], vz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vz) / (vx * vx + vz * vz || 1)));
  return Math.hypot(a[0] + vx * t - p[0], a[1] + vz * t - p[1]);
};
const inside = (p, g) => { let r = false; for (let i = 0, j = g.length - 1; i < g.length; j = i++) if ((g[i][1] > p[1]) !== (g[j][1] > p[1]) && p[0] < ((g[j][0] - g[i][0]) * (p[1] - g[i][1])) / (g[j][1] - g[i][1]) + g[i][0]) r = !r; return r; };
const ringDist = (p, g) => g.reduce((m, q, i) => Math.min(m, segDist(p, q, g[(i + 1) % g.length])), Infinity);
const area = (g) => g.reduce((s, p, i) => { const q = g[(i + 1) % g.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const simplify = (g, tol) => {
  if (g.length < 3) return g;
  let far = 0, k = 0;
  for (let i = 1; i < g.length - 1; i++) { const d = segDist(g[i], g[0], g[g.length - 1]); if (d > far) { far = d; k = i; } }
  return far <= tol ? [g[0], g[g.length - 1]] : [...simplify(g.slice(0, k + 1), tol).slice(0, -1), ...simplify(g.slice(k), tol)];
};
const campus = ways.find((e) => e.tags.name === 'Indian Institute of Technology Kharagpur').geometry.map(XZ);
const near = (p, m) => inside(p, campus) || ringDist(p, campus) < m;

// ---------------------------------------------------------------- roads
const CLASS = { primary: 0, primary_link: 0, secondary: 0, tertiary: 1, unclassified: 1, residential: 2, service: 2 };
const pos = new Map(); let edges = [], fresh = -1;
for (const w of ways) {
  const c = CLASS[w.tags.highway];
  if (c === undefined) continue;
  let run = [];
  const flush = () => { if (run.length > 1) edges.push({ c, n: run, name: w.tags.name }); run = []; };
  w.nodes.forEach((id, i) => { const p = XZ(w.geometry[i]); if (near(p, c ? 45 : 380) && w.geometry[i].lat < 22.3258) { // the main roads outside join up past the gate
      pos.set(id, p); run.push(id); } else flush(); });
  flush();
}
// Split where roads meet.
const uses = new Map();
for (const e of edges) e.n.forEach((id, i) => uses.set(id, (uses.get(id) ?? 0) + (i && i < e.n.length - 1 ? 1 : 2)));
edges = edges.flatMap((e) => {
  const out = []; let from = 0;
  for (let i = 1; i < e.n.length; i++) if (i === e.n.length - 1 || uses.get(e.n[i]) > 1) { out.push({ ...e, n: e.n.slice(from, i + 1) }); from = i; }
  return out;
});
const ends = (e) => [e.n[0], e.n[e.n.length - 1]];
const len = (e) => e.n.reduce((s, id, i) => (i ? s + dist(pos.get(id), pos.get(e.n[i - 1])) : 0), 0);
const byNode = () => { const m = new Map(); for (const e of edges) for (const id of ends(e)) m.set(id, [...(m.get(id) ?? []), e]); return m; };
// Pull junctions that nearly touch into one.
for (;;) {
  const e = edges.find((q) => len(q) < 13);
  if (!e) break;
  const [a, b] = ends(e); edges.splice(edges.indexOf(e), 1);
  if (a === b) continue;
  const pa = pos.get(a), pb = pos.get(b); pos.set(a, [(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]);
  for (const q of edges) q.n = q.n.map((id) => (id === b ? a : id));
}
{ // Lanes that end inside a courtyard run through archways the game doesn't have.
  const solid = ways.filter((w) => w.tags.building && w.tags.building !== 'no').map((w) => w.geometry.map(XZ)).filter((g) => near(g[0], 0));
  const pierces = (e) => e.n.some((id, i) => {
    if (!i) return false;
    const a = pos.get(e.n[i - 1]), b = pos.get(id), k = Math.ceil(dist(a, b) / 2);
    for (let q = 0; q <= k; q++) { const p = [a[0] + ((b[0] - a[0]) * q) / k, a[1] + ((b[1] - a[1]) * q) / k]; if (solid.some((g) => dist(g[0], p) < 260 && inside(p, g))) return true; }
    return false;
  });
  // The Main Building matters more than the lane squeezed between its wings.
  const hall = ways.find((w) => /Main Building/.test(w.tags.name)).geometry.map(XZ);
  edges = edges.filter((e) => e.c < 2 || !e.n.some((id, i) => { if (!i) return false; const a = pos.get(e.n[i - 1]), b = pos.get(id); for (let q = 0; q <= 1; q += 0.02) { const p = [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q]; if (inside(p, hall) || ringDist(p, hall) < 1.6) return true; } return false; }));
  const bad = new Set(edges.filter((e) => e.c === 2 && pierces(e)));
  for (let again = true; again;) {
    again = false; const m = byNode();
    for (const e of bad) if (edges.includes(e) && ends(e).some((id) => m.get(id).length === 1)) { edges = edges.filter((q) => q !== e); again = true; break; }
  }
}
for (let again = true; again;) { // drop stubs, then join pieces of the same road
  again = false;
  const m = byNode();
  const stub = edges.find((e) => len(e) < 28 && ends(e).some((id) => m.get(id).length === 1));
  if (stub) { edges.splice(edges.indexOf(stub), 1); again = true; continue; }
  for (const [id, l] of m) if (l.length === 2 && l[0] !== l[1] && l[0].c === l[1].c) {
    const [a, b] = l, x = a.n[0] === id ? [...a.n].reverse() : a.n, y = b.n[0] === id ? b.n : [...b.n].reverse();
    if (x[0] === y[y.length - 1]) continue;
    edges = edges.filter((e) => e !== a && e !== b); edges.push({ c: a.c, name: a.name ?? b.name, n: [...x, ...y.slice(1)] });
    again = true; break;
  }
}
{ // keep the one connected network
  const m = byNode(), seen = new Set(); let best = [];
  for (const id of m.keys()) if (!seen.has(id)) {
    const q = [id], got = new Set(); seen.add(id);
    while (q.length) for (const e of m.get(q.pop())) { got.add(e); for (const o of ends(e)) if (!seen.has(o)) { seen.add(o); q.push(o); } }
    if (got.size > best.length) best = [...got];
  }
  edges = best;
}
// Every road needs a unique pair of ends: cut loops and doubled roads in the middle.
const pairs = new Set();
edges = edges.flatMap((e) => {
  const [a, b] = ends(e), k = [a, b].sort((x, y) => x - y).join();
  if (a !== b && !pairs.has(k)) { pairs.add(k); return [e]; }
  const parts = a === b ? 3 : 2, L = len(e), out = []; let s = 0, cut = 1, cur = [a];
  for (let i = 1; i < e.n.length; i++) {
    let p = pos.get(e.n[i - 1]); const q = pos.get(e.n[i]), d = dist(p, q);
    while (cut < parts && s + d >= (L * cut) / parts) {
      const t = ((L * cut) / parts - s) / d, id = fresh--; pos.set(id, [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      cur.push(id); out.push({ ...e, n: cur }); cur = [id]; cut++;
    }
    s += d; cur.push(e.n[i]);
  }
  out.push({ ...e, n: cur });
  return out;
});
const ids = [...new Set(edges.flatMap(ends))], index = new Map(ids.map((id, i) => [id, i]));
const HALF = [5, 4.2, 2.6];
const lines = edges.map((e) => simplify(e.n.map((id) => pos.get(id)), 0.4));

// ---------------------------------------------------------------- buildings
const SMALL = new Set(['of', 'and', 'for', 'the']), KEEP = new Set(['IIT', 'MMM', 'BRH', 'LBS', 'NA', 'HJB', 'VS', 'AC', 'J', 'C', 'A', 'B', 'D', 'E', 'AISEC', 'TSG']);
const tidy = (n) => n.replace(/\s+/g, ' ').replace('Terese', 'Teresa').replace(' - Annex', '').replace('Swimming pool', 'Pool').replace(' Annex Building', ' Annex').replace(/ of Residence/, '').replace(/^(DEPT|Department) OF /i, '').replace(/IIT K(HARAGPUR|haragpur)( - )?/, '').trim()
  .split(' ').map((w) => (KEEP.has(w) ? w : SMALL.has(w.toLowerCase()) ? w.toLowerCase() : w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w)).join(' ');
const buildings = [], labels = new Map(); let dropped = 0;
for (const w of ways) {
  if (!w.tags.building || w.tags.building === 'no') continue;
  let g = w.geometry.map(XZ).slice(0, -1);
  const c = [g.reduce((s, p) => s + p[0], 0) / g.length, g.reduce((s, p) => s + p[1], 0) / g.length];
  if (!near(c, 0)) continue;
  g = simplify([...g, g[0]], 0.5).slice(0, -1);
  if (g.length < 3) continue;
  if (area(g) < 0) g.reverse();
  const A = Math.abs(area(g)), name = w.tags.name ? tidy(w.tags.name) : '';
  if (A < 25) continue;
  if (name && !/ Block$|osm-/.test(name)) { const old = labels.get(name); if (!old || old[2] < A) labels.set(name, [...c, A]); }
  // Walls that brush a road move back to its edge; a building right on a road is left out.
  const beside = edges.map((e, i) => ({ L: lines[i], h: HALF[e.c] + 0.6 })).filter(({ L }) => L.some((p, k) => k && segDist(c, L[k - 1], p) < 160));
  const brushed = beside.filter(({ L, h }) => L.some((p, k) => k && g.some((q, i) => { const r = g[(i + 1) % g.length], n = Math.ceil(dist(q, r) / 2); for (let j = 0; j < n; j++) if (segDist([q[0] + ((r[0] - q[0]) * j) / n, q[1] + ((r[1] - q[1]) * j) / n], L[k - 1], p) < h) return true; return false; })));
  if (brushed.length) g = g.flatMap((q, i) => { const r = g[(i + 1) % g.length], n = Math.ceil(dist(q, r) / 3); return Array.from({ length: n }, (_, j) => [q[0] + ((r[0] - q[0]) * j) / n, q[1] + ((r[1] - q[1]) * j) / n]); });
  for (let pass = 0; pass < 3; pass++) for (const { L, h } of brushed) for (let k = 1; k < L.length; k++) for (const q of g) {
    const [u, v] = [L[k - 1], L[k]], d = segDist(q, u, v);
    if (d >= h || d < 0.05) continue;
    const vx = v[0] - u[0], vz = v[1] - u[1], t = Math.max(0, Math.min(1, ((q[0] - u[0]) * vx + (q[1] - u[1]) * vz) / (vx * vx + vz * vz))), x = u[0] + vx * t, z = u[1] + vz * t;
    q[0] = x + ((q[0] - x) / d) * h; q[1] = z + ((q[1] - z) / d) * h;
  }
  if (brushed.length) g = simplify([...g, g[0]], 0.3).slice(0, -1);
  if (beside.some(({ L, h }) => L.some((p, k) => {
    if (!k) return false;
    const o = L[k - 1], n = Math.ceil(dist(o, p) / 1.5);
    for (let q = 0; q <= n; q++) { const r = [o[0] + ((p[0] - o[0]) * q) / n, o[1] + ((p[1] - o[1]) * q) / n]; if (inside(r, g) || ringDist(r, g) < h - 0.9) return true; }
    return false;
  }))) { dropped++; if (name) console.log('left out:', name); continue; }
  const floors = +w.tags['building:levels'] || (/Main Building/.test(name) ? 3 : / Hall$|Nalanda|Takshashila/.test(name) ? 4 : A > 700 ? 3 : 2);
  buildings.push([floors, ...g.flat().map((v) => Math.round(v * 10) / 10)]);
}
for (const w of ways) if (w.tags.name && !w.tags.building && ['stadium', 'pitch', 'swimming_pool'].includes(w.tags.leisure)) {
  const g = w.geometry.map(XZ), c = [g.reduce((s, p) => s + p[0], 0) / g.length, g.reduce((s, p) => s + p[1], 0) / g.length];
  if (near(c, 0)) labels.set(tidy(w.tags.name.replace(/ IIT ?KGP/i, '')), [...c, 1500]);
}
const open = ways.filter((w) => ['pitch', 'stadium', 'swimming_pool'].includes(w.tags.leisure)).map((w) => w.geometry.map(XZ)).filter((g) => near(g[0], 0)).map((g) => simplify(g, 1).slice(0, -1).flat().map(Math.round));

// ---------------------------------------------------------------- fuel stations: a clear straight verge by a wide road
const spots = [];
lines.forEach((L, i) => {
  if (edges[i].c > 1) return;
  for (let k = 1, s = 0; k < L.length; s += dist(L[k - 1], L[k]), k++) {
    const [a, b] = [L[k - 1], L[k]], d = dist(a, b);
    if (d < 62) continue;
    for (let u = 31; u <= d - 31; u += 10) for (const side of [-1, 1]) {
      const tx = (b[0] - a[0]) / d, tz = (b[1] - a[1]) / d, P = (o, f) => [a[0] + tx * (u + o) - tz * f * side, a[1] + tz * (u + o) + tx * f * side];
      const pts = []; for (let o = -30; o <= 30; o += 6) for (let f = 9; f <= 28; f += 5) pts.push(P(o, f));
      const clear = Math.min(...pts.map((p) => Math.min(
        ...lines.map((M, m) => (m === i ? Infinity : M.reduce((z, q, n) => (n ? Math.min(z, segDist(p, M[n - 1], q) - HALF[edges[m].c]) : z), Infinity))),
        ...buildings.map((B) => { const g = []; for (let n = 1; n < B.length; n += 2) g.push([B[n], B[n + 1]]); return dist(p, g[0]) > 250 ? 250 : inside(p, g) ? -1 : ringDist(p, g); }))));
      if (clear > 2) spots.push({ e: i, s: s + u, side, p: P(0, 15) });
    }
  }
});
const gate = at(22.3231, 87.3098), stations = [];
spots.sort((a, b) => dist(a.p, gate) - dist(b.p, gate));
for (const s of spots) if (stations.length < 4 && stations.every((t) => dist(t.p, s.p) > 1000)) stations.push(s);

// ---------------------------------------------------------------- races
const adj = new Map(ids.map((id) => [id, []]));
edges.forEach((e) => { const [a, b] = ends(e), l = len(e) * [1, 1.02, 3][e.c]; adj.get(a).push([b, l, e.c]); adj.get(b).push([a, l, e.c]); });
const wide = ids.filter((id) => ((l) => l.length > 1 && l.some((e) => e.c < 2))(edges.filter((e) => ends(e).includes(id))));
const closest = (p, most) => wide.filter((id) => adj.get(id).some((l) => l[2] <= most)).reduce((m, id) => (dist(pos.get(id), p) < dist(pos.get(m), p) ? id : m));
const path = (a, b, avoid, most) => {
  const D = new Map([[a, 0]]), from = new Map(), todo = new Set([a]);
  while (todo.size) {
    const u = [...todo].reduce((m, q) => (D.get(q) < D.get(m) ? q : m)); todo.delete(u);
    if (u === b) break;
    for (const [v, l, c] of adj.get(u)) if (c <= most && (v === b || !avoid.has(v)) && D.get(u) + l < (D.get(v) ?? Infinity)) { D.set(v, D.get(u) + l); from.set(v, u); todo.add(v); }
  }
  if (a !== b && !from.has(b)) return null;
  const out = [b]; while (out[0] !== a) out.unshift(from.get(out[0]));
  return out;
};
/** Shortest way through the points, on roads no narrower than class `most`. */
const race = (name, kind, laps, pts, most = 2) => {
  const stops = pts.map((p) => closest(at(...p), most)); if (kind === 'circuit') stops.push(stops[0]);
  let n = [stops[0]];
  for (let i = 1; i < stops.length; i++) { const p = path(stops[i - 1], stops[i], new Set(n), most); if (!p) { console.log('no way round', name, i, stops.map((id) => { const q = pos.get(id); return [LAT + q[1] / 110700, LON - q[0] / 102990].map((v) => v.toFixed(4)).join(); })); return null; } n.push(...p.slice(1)); }
  if (kind === 'circuit') n.pop();
  const km = n.reduce((s, id, i) => s + (i || kind === 'circuit' ? dist(pos.get(id), pos.get(n[(i || n.length) - 1])) : 0), 0) / 1000;
  console.log(name, kind, n.length, 'junctions,', km.toFixed(2), 'km', new Set(n).size === n.length ? '' : 'REPEATS');
  return { name, kind, laps, n: n.map((id) => index.get(id)) };
};
const races = [
  race("Scholars' Avenue Loop", 'circuit', 3, [[22.3197, 87.3087], [22.3171, 87.3072], [22.3165, 87.3012], [22.3192, 87.3012]]),
  race('Academic Circuit', 'circuit', 3, [[22.3172, 87.3095], [22.3184, 87.3142], [22.3142, 87.316]]),
  race('Boundary Road Run', 'sprint', 1, [[22.3229, 87.3045], [22.3195, 87.2962], [22.3088, 87.3045]], 0),
  race('East Fence Run', 'sprint', 1, [[22.3186, 87.3194], [22.3118, 87.3283], [22.3072, 87.3167]]),
  race('Puri Gate Dash', 'sprint', 1, [[22.3223, 87.3101], [22.3171, 87.3072], [22.3118, 87.3057], [22.3092, 87.3051]]),
].filter(Boolean);

const r1 = (v) => Math.round(v * 10) / 10;
const start = [-95, 345, ...at(22.3197, 87.31005)].map(r1); // on the drive, facing the Main Building's tower
const out = {
  nodes: ids.flatMap((id) => pos.get(id).map(r1)),
  roads: edges.map((e, i) => [e.c, ...ends(e).map((id) => index.get(id)), ...lines[i].slice(1, -1).flat().map(r1)]),
  buildings, open, stations: stations.map((s) => [s.e, Math.round(s.s), s.side]), races, start,
  tower: at(22.3197, 87.31005).map(r1),
  labels: [...labels].sort((a, b) => (b[0] === 'Main Building') - (a[0] === 'Main Building') || b[1][2] - a[1][2]).map(([n, p]) => [n, Math.round(p[0]), Math.round(p[1])]),
};
writeFileSync(new URL('../src/world/campus.json', import.meta.url), JSON.stringify(out) + '\n');
console.log(`${ids.length} junctions, ${edges.length} roads (${(edges.reduce((s, e) => s + len(e), 0) / 1000).toFixed(1)} km), ${buildings.length} buildings, ${dropped} left out for standing on a road, ${stations.length} stations, ${out.labels.length} names, ${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);

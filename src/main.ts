import * as THREE from 'three';
import { clamp, hashSeed, noise } from './world/noise';
import { CHUNK, makeTerrain } from './world/terrain';
import { along, CELL, laneOf, type Station } from './world/roads';
import { Jobs } from './world/jobs';
import { DT, Physics, type XZ } from './sim/physics';
import { Car } from './sim/car';
import { Driver, SKILLS } from './sim/ai';
import { Course, routeAt, type Route, routesNear, standings } from './sim/race';
import { routePath, type Node } from './sim/path';
import { QUALITY, WorldView } from './view/world';
import { Sky } from './view/sky';
import { CarView } from './view/car';
import { loadPhotos } from './view/textures';
import { Post } from './view/post';
import { Marks } from './view/marks';
import { drawDial } from './game/dial';
import '@fontsource-variable/overpass/wght.css';
import { type Action, Input } from './game/input';
import { Sound } from './game/audio';
import { Traffic } from './game/traffic';
import { drawMap, type MapScene } from './game/map';
import { gate, type RaceOptions, RaceSession, recordKey } from './game/raceSession';
import { DEFAULTS, type Settings, store } from './game/store';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const clockText = (t: number) => `${Math.floor(t / 60)}:${(Math.floor((t % 60) * 100) / 100).toFixed(2).padStart(5, '0')}`;

const params = new URLSearchParams(location.search);
/** The campus map answers to a few spellings, and has its own page at /iitkgp. */
const tidySeed = (s: string) => (/^\s*(iit[\s-]*(kgp|kharagpur)|kharagpur|kgp)\s*$/i.test(s) ? 'iitkgp' : s);
const seedText = tidySeed(params.get('seed') || (/\/iitkgp\/?$/.test(location.pathname) ? 'iitkgp' : store.get('seed', 'home')));
store.set('seed', seedText);
const settings: Settings = { ...DEFAULTS, ...store.get<Partial<Settings>>('settings', {}) };
if (!(settings.quality in QUALITY)) settings.quality = 'medium';

const [photos, terrain] = await Promise.all([loadPhotos(), makeTerrain(hashSeed(seedText)), Physics.init(), document.fonts.load('600 40px "Overpass Variable"')]);
const jobs = new Jobs(terrain.seed);
const phys = new Physics((cx, cz, done) => jobs.collider(cx, cz, done));

const renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>('view'), antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 1, 0.25, 6000);
const sky = new Sky(scene, renderer), sound = new Sound();

// ---------------------------------------------------------------- start position
function roadSpot(near: XZ): { x: number; z: number; heading: number; lane: number } {
  for (const r of [60, 300, 900, 2500]) {
    const h = terrain.roads.nearest(near.x, near.z, r), e = h.edge;
    if (!e) continue;
    const m = Math.min(30, e.len / 2), p = along(e, clamp(h.s, m, e.len - m), laneOf(e.half));
    return { x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz), lane: laneOf(e.half) };
  }
  return { ...near, heading: 0, lane: 0 };
}
const spotKey = `spot:${seedText}`;
const saved = store.get<{ x: number; z: number; heading: number } | null>(spotKey, null);
const first = terrain.fixed?.start, home = roadSpot(first ?? { x: 300, z: 300 });
if (first && Math.sin(home.heading) * (first.tx - home.x) + Math.cos(home.heading) * (first.tz - home.z) < 0) home.heading = oppositeLane(home);
const spot = saved && Number.isFinite(saved.x + saved.z + saved.heading) ? saved : home;
phys.recentre(spot, 0);
const player = new Car(phys, terrain, spot.x, spot.z, spot.heading);
player.engineBraking = true;
player.fuel = clamp(store.get('fuel', 1), 0, 1);
player.setTransmission(settings.gearbox);
const playerView = new CarView(scene, new THREE.Color(settings.color).getHex());
const world = new WorldView(scene, terrain, jobs, phys.origin, QUALITY[settings.quality], photos);
if (terrain.fixed) world.useCampus((await import('./view/campus')).CampusView);
const post = new Post(renderer, scene, camera), marks = new Marks(scene);
const traffic = new Traffic(scene, phys, terrain);

const beam = new THREE.SpotLight(0xfff0d0, 0, 140, 0.62, 1, 1.15);
beam.position.set(0, 0.35, 2.2); beam.target.position.set(0, -1.2, 22);
playerView.group.add(beam, beam.target);

// ---------------------------------------------------------------- state
type Screen = 'title' | 'pause' | 'map' | 'setup' | 'results' | null;
let screen: Screen = 'title', session: RaceSession | null = null, setupRoute: Route | null = null, nearby: Route | null = null;
let cameraMode = 0, lights: boolean | null = null, playTime = 0, last = performance.now(), acc = 0, splitUntil = 0;
let autopilot: Driver | null = null;
let lastRace: { route: Route; options: RaceOptions } | null = null;
const mapView = { x: 0, z: 0, radius: 1800 };
let flags: ReturnType<typeof drawMap> = [];

function show(s: Screen) {
  screen = s;
  for (const id of ['title', 'pause', 'map', 'setup', 'results']) $(id).hidden = id !== s;
  $('hud').hidden = s === 'title' || s === 'map';
  $('hud').classList.toggle('behind', !!s);
  $('raceActions').hidden = !session;
  if (s) document.querySelector<HTMLElement>(`#${s} .main, #${s} button`)?.focus();
  else (document.activeElement as HTMLElement | null)?.blur();
}

const input = new Input((a: Action) => {
  if (a === 'pause') { if (screen === 'title') return; show(screen ? (session?.state === 'finished' && screen === 'pause' ? 'results' : null) : 'pause'); return; }
  if (a === 'map') { if (screen === 'map') show(null); else if (!screen && !session) openMap(); return; }
  if (a === 'confirm') {
    if (screen) { (screen === 'title' || screen === 'setup' || screen === 'results' || screen === 'pause') && document.querySelector<HTMLElement>(`#${screen} .main`)?.click(); }
    else if (nearby && !session) openSetup(nearby);
    return;
  }
  if (screen) return;
  if (a === 'gearUp' || a === 'gearDown') {
    const r = player.shift(a === 'gearUp' ? 1 : -1);
    if (r === 'clutch') { sound.grind(); hint('Hold Shift for the clutch, then change gear'); }
    else if (r === 'too fast') { sound.grind(); hint('Too fast for that gear'); }
  }
  if (a === 'camera') cameraMode = (cameraMode + 1) % 4;
  if (a === 'lights') lights = !(lights ?? sky.night > 0.3);
  if (a === 'reset') session ? session.resetPlayer() : player.fuel <= 0 ? tow() : toRoad();
});

let hintText = '', hintUntil = 0;
function hint(t: string) { hintText = t; hintUntil = performance.now() + 1800; }

function toRoad() { const r = roadSpot(player.pose); player.place(r.x, r.z, Math.cos(r.heading - player.heading) < 0 ? oppositeLane(r) : r.heading); snapCamera = true; }
/** Same place, facing the other way, moved across to the correct lane. */
function oppositeLane(r: { x: number; z: number; heading: number; lane: number }) {
  r.x += Math.cos(r.heading) * r.lane * 2; r.z -= Math.sin(r.heading) * r.lane * 2;
  return r.heading + Math.PI;
}

// ---------------------------------------------------------------- fuel
let station: Station | null = null, stationWait = 0, filling = false;
/** Position of the car in the station's own axes: x along the road, z towards it. */
function atPumps(s: Station) {
  const dx = player.pose.x - s.x, dz = player.pose.z - s.z, c = Math.cos(s.face), n = Math.sin(s.face);
  return Math.abs(dx * c - dz * n) < 8 && Math.abs(dx * n + dz * c - 2) < 5.5;
}
function updateFuel(dt: number) {
  player.usesFuel = !session && screen !== 'title';
  if ((stationWait -= dt) <= 0) { stationWait = 1; station = terrain.roads.stationNear(player.pose.x, player.pose.z); store.set('fuel', player.fuel); }
  filling = !session && !!station && player.fuel < (filling ? 1 : 0.97) && Math.abs(player.speed) < 0.8 && atPumps(station);
  if (filling) player.fuel = Math.min(1, player.fuel + dt / 7);
}
/** Out of fuel: get dropped beside the nearest pump. */
function tow() {
  const s = station ?? terrain.roads.stationNear(player.pose.x, player.pose.z, 14);
  if (!s) { player.fuel = 0.3; return; }
  player.place(s.x + Math.sin(s.face) * 4.6, s.z + Math.cos(s.face) * 4.6, s.face + Math.PI / 2);
  station = s; snapCamera = true;
}
function fuelNote() {
  if (filling) return `Filling up, ${Math.round(player.fuel * 100)}%`;
  if (player.fuel <= 0) return 'Out of fuel. Press R for a tow to the nearest station';
  if (player.fuel > 0.15) return '';
  const d = station && Math.hypot(station.x - player.pose.x, station.z - player.pose.z) / (settings.units === 'mph' ? 1609 : 1000);
  return d ? `Fuel low. Nearest station ${d.toFixed(1)} ${settings.units === 'mph' ? 'mi' : 'km'} away` : 'Fuel low';
}

// ---------------------------------------------------------------- races
function openSetup(route: Route) {
  setupRoute = route;
  const f = $<HTMLFormElement>('raceForm').elements as any;
  f.laps.value = String(route.laps);
  $('routeName').textContent = route.name;
  const c = new Course(terrain.roads, route, 1);
  $('routeInfo').textContent = route.kind === 'circuit' ? `Circuit, ${(c.total / 1000).toFixed(1)} km a lap.` : `Sprint, ${(c.total / 1000).toFixed(1)} km from start to finish.`;
  $('share').textContent = 'Copy link';
  refreshSetup(); show('setup');
}
function raceOptions(): RaceOptions {
  const f = $<HTMLFormElement>('raceForm').elements as any;
  return { mode: f.mode.value, laps: +f.laps.value, level: f.level.value, opponents: +f.opponents.value };
}
function refreshSetup() {
  if (!setupRoute) return;
  const o = raceOptions(), best = store.get<number | null>(recordKey(seedText, setupRoute, o.laps, o.mode), null);
  for (const l of document.querySelectorAll<HTMLElement>('#raceForm [data-for]')) l.hidden = l.dataset.for === 'race' ? o.mode !== 'race' : setupRoute.kind !== 'circuit';
  $('routeBest').textContent = best ? `Your best time: ${clockText(best)}${o.mode === 'trial' ? '. Your ghost will be on the road with you.' : ''}`
    : o.mode === 'trial' ? 'Set a time and your ghost will drive it next time.' : 'You have not finished this race yet.';
}
function startRace(route: Route, options: RaceOptions) {
  leaveRace();
  traffic.clear();
  autopilot = null;
  if (player.fuel < 0.05) player.fuel = 0.05; // races don't use fuel, but the engine has to run
  lastRace = { route, options };
  session = new RaceSession(scene, phys, terrain, player, route, options, seedText);
  const s = session;
  s.onBeep = (go) => sound.beep(go ? 880 : 440, go ? 0.5 : 0.18);
  s.onGate = (end) => {
    sound.beep(end ? 990 : 660, end ? 0.6 : 0.12);
    const p = s.me.progress, lapped = p.gate % s.course.gatesPerLap === 0;
    const text = lapped && s.course.laps > 1 ? `Lap ${p.gate / s.course.gatesPerLap}: ${clockText(p.lapTimes[p.lapTimes.length - 1])}` : `Checkpoint ${p.gate} of ${s.course.gates.length}: ${clockText(s.clock)}`;
    $('split').textContent = end ? '' : text; splitUntil = s.clock + 2.5;
    if (end) setTimeout(() => { if (session === s && !screen) show('results'); }, 1200);
  };
  snapCamera = true;
  $('split').textContent = '';
  show(null);
}
function leaveRace() {
  session?.dispose(); session = null;
  $('race').hidden = true; $('count').textContent = ''; $('split').textContent = '';
}
let resultsText = '';
function renderResults() {
  if (!session) return;
  const list = standings(session.entries), me = session.me, t = me.progress.finishedAt ?? 0;
  const rows = list.map((e, i) => [i + 1, e.name, e.progress.finishedAt !== null ? clockText(e.progress.finishedAt) : 'Still racing', e === me] as const);
  const key = JSON.stringify(rows);
  if (key === resultsText) return;
  resultsText = key;
  const pos = list.indexOf(me) + 1, trial = session.options.mode === 'trial';
  $('resTitle').textContent = trial ? clockText(t) : pos === 1 ? 'You won' : `You finished ${pos}${['th', 'st', 'nd', 'rd'][pos] ?? 'th'}`;
  const laps = me.progress.lapTimes, fast = laps.length > 1 ? ` Fastest lap ${clockText(Math.min(...laps))}.` : '';
  $('resNote').textContent = (session.newBest ? (session.best === null ? 'First time on the board.' : `New best, ${(session.best - t).toFixed(2)} s quicker than before.`) : `${(t - session.best!).toFixed(2)} s off your best.`) + fast;
  $('resList').replaceChildren(...(trial ? [] : rows).map(([n, name, time, mine]) => {
    const li = document.createElement('li');
    if (mine) li.className = 'me';
    for (const v of [n, name, time]) { const s = document.createElement('span'); s.textContent = String(v); li.append(s); }
    return li;
  }));
}

// A start gantry stands over the road wherever a race begins
const beacons = Array.from({ length: 6 }, () => { const m = gate('Race start'); m.visible = false; scene.add(m); return m; });
let beaconRoutes: { r: Route; y: number; turn: number }[] = [], beaconWait = 0;
function updateBeacons(dt: number) {
  beaconWait -= dt;
  if (beaconWait <= 0) {
    beaconWait = 1;
    const p = player.pose, d = (r: Route) => Math.hypot(r.x - p.x, r.z - p.z);
    beaconRoutes = routesNear(terrain.roads, p.x, p.z, 1500, CELL).sort((a, b) => d(a) - d(b)).slice(0, 6)
      .map((r) => {
        const h = terrain.roads.nearest(r.x, r.z, 20), e = h.edge!, q = clamp(Math.round(h.s / e.ds), 1, e.n - 2);
        return { r, y: h.y, turn: Math.atan2(e.x[q + 1] - e.x[q - 1], e.z[q + 1] - e.z[q - 1]) };
      });
  }
  beacons.forEach((m, i) => {
    const b = beaconRoutes[i];
    m.visible = !!b && !session;
    if (b) { m.position.set(b.r.x - phys.origin.x, b.y, b.r.z - phys.origin.z); m.rotation.y = b.turn; }
  });
  nearby = session ? null : beaconRoutes.find((b) => Math.hypot(b.r.x - player.pose.x, b.r.z - player.pose.z) < 28)?.r ?? null;
}

// ---------------------------------------------------------------- map
function openMap() {
  mapView.x = player.pose.x; mapView.z = player.pose.z;
  if (terrain.fixed) Object.assign(mapView, { x: -150, z: -50, radius: 1200 }); // the whole campus
  show('map');
}
const big = $<HTMLCanvasElement>('bigmap');
let drag: { x: number; y: number; moved: number } | null = null;
big.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; big.setPointerCapture(e.pointerId); });
big.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const k = mapView.radius / (Math.min(big.clientWidth, big.clientHeight) / 2), dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  mapView.x += dx * k; mapView.z += dy * k;
  drag = { x: e.clientX, y: e.clientY, moved: drag.moved + Math.abs(dx) + Math.abs(dy) };
});
big.addEventListener('pointerup', (e) => {
  const click = drag && drag.moved < 5; drag = null;
  if (!click) return;
  const b = big.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
  const hit = flags.map((f) => ({ f, d: Math.hypot(f.px - x, f.py - y) })).sort((a, c) => a.d - c.d)[0];
  if (hit && hit.d < 22) openSetup(hit.f.route);
});
big.addEventListener('wheel', (e) => { e.preventDefault(); mapView.radius = clamp(mapView.radius * Math.exp(e.deltaY * 0.0012), 500, 6000); }, { passive: false });

// ---------------------------------------------------------------- menus
$('go').onclick = () => {
  sound.volume = settings.volume; sound.start();
  const id = params.get('race')?.match(/^(-?\d+),(-?\d+)$/), r = id && routeAt(terrain.roads, +id[1], +id[2]);
  show(null);
  if (r) openSetup(r);
};
$('resume').onclick = () => show(session?.state === 'finished' ? 'results' : null);
$('menuBtn').onclick = () => show('pause');
$('closeMap').onclick = () => show(null);
$('cancelSetup').onclick = () => show(null);
$('quit').onclick = () => { leaveRace(); show(null); };
$('restart').onclick = $('again').onclick = () => { if (lastRace) startRace(lastRace.route, lastRace.options); };
$('done').onclick = () => { leaveRace(); show(null); };
$('raceForm').oninput = refreshSetup;
$('raceForm').onsubmit = (e) => { e.preventDefault(); sound.start(); if (setupRoute) startRace(setupRoute, raceOptions()); };
$('share').onclick = async () => {
  const u = new URL(location.href); u.search = new URLSearchParams({ seed: seedText, race: setupRoute!.id }).toString();
  try { await navigator.clipboard.writeText(u.href); $('share').textContent = 'Link copied'; } catch { prompt('Copy this link', u.href); }
};
$('world').onsubmit = (e) => {
  e.preventDefault();
  const v = $<HTMLInputElement>('seed').value.trim();
  if (v) { savePosition(); location.href = new URL('?' + new URLSearchParams({ seed: v }), document.baseURI).href; }
};
$<HTMLInputElement>('seed').value = seedText;
if (terrain.fixed) {
  $('pitch').textContent = 'You are at IIT Kharagpur, on the real campus roads. Start at the Main Building and drive, or find a race on the map.';
  $('campusLink').hidden = true; $('credit').hidden = false;
}
const form = $<HTMLFormElement>('settings');
for (const [k, v] of Object.entries(settings)) { const el = (form.elements as any)[k]; if (el) el.value = String(v); }
form.oninput = () => {
  const f = form.elements as any, q = settings.quality;
  Object.assign(settings, { quality: f.quality.value, clock: f.clock.value, weather: f.weather.value, units: f.units.value, color: f.color.value, volume: +f.volume.value, gearbox: f.gearbox.value });
  applyGearbox();
  store.set('settings', settings);
  if (q !== settings.quality) applyQuality();
  playerView.color = new THREE.Color(settings.color).getHex(); sound.volume = settings.volume;
};
const titleBox = $<HTMLSelectElement>('titleGearbox');
function applyGearbox() {
  player.setTransmission(settings.gearbox);
  titleBox.value = (form.elements as any).gearbox.value = settings.gearbox;
  for (const r of document.querySelectorAll<HTMLElement>('[data-gear]')) r.hidden = !r.dataset.gear!.split(' ').includes(settings.gearbox);
}
titleBox.onchange = () => { settings.gearbox = titleBox.value as Settings['gearbox']; store.set('settings', settings); applyGearbox(); };
applyGearbox();
form.onsubmit = (e) => e.preventDefault();

function applyQuality() {
  const q = QUALITY[settings.quality];
  world.quality = q;
  renderer.setPixelRatio(Math.min(devicePixelRatio, q.pixelRatio));
  sky.configure(q.view * CHUNK, q.shadows);
  resize();
}
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  post.configure(QUALITY[settings.quality].post);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
applyQuality();

function savePosition() { if (!session) store.set(spotKey, { x: player.pose.x, z: player.pose.z, heading: player.heading }); }
setInterval(savePosition, 5000);
addEventListener('pagehide', savePosition);
document.addEventListener('visibilitychange', () => { if (document.hidden && !screen && !testing) show('pause'); });
const testing = params.has('test');

// ---------------------------------------------------------------- camera
const cam = { x: spot.x, y: 0, z: spot.z, yaw: spot.heading };
let snapCamera = true;
const quat = new THREE.Quaternion(), vec = new THREE.Vector3();
function updateCamera(dt: number, t: number) {
  const p = playerView.pos, o = phys.origin, sp = Math.max(player.speed, 0), h = headingOf(playerView.group.quaternion);
  camera.fov += (54 + sp * 0.2 - camera.fov) * Math.min(1, dt * 4);
  if (screen === 'title') {
    const a = t * 0.06 + 2.4;
    cam.x = p.x + Math.sin(a) * 7.5; cam.z = p.z + Math.cos(a) * 7.5; cam.y = Math.max(p.y + 1.7, terrain.height(cam.x, cam.z) + 0.7);
    camera.position.set(cam.x - o.x, cam.y, cam.z - o.z); camera.up.set(0, 1, 0);
    // Look to one side so the car isn't hidden behind the panel.
    const off = innerWidth > 900 ? 2 : 0;
    camera.lookAt(p.x - o.x - Math.cos(a) * off, p.y + 0.5, p.z - o.z + Math.sin(a) * off);
  } else if (cameraMode >= 2) {
    vec.set(0, cameraMode === 2 ? 0.98 : 0.4, cameraMode === 2 ? 0.75 : 2.35).applyQuaternion(playerView.group.quaternion).add(playerView.group.position);
    camera.position.copy(vec);
    camera.quaternion.copy(playerView.group.quaternion).multiply(quat.setFromAxisAngle(vec.set(0, 1, 0), Math.PI));
    snapCamera = true;
  } else {
    const back = cameraMode ? 9.8 : 6.6, high = cameraMode ? 3.4 : 1.75;
    const want = player.speed < -2 ? h + Math.PI : h;
    if (snapCamera) cam.yaw = want;
    cam.yaw += Math.atan2(Math.sin(want - cam.yaw), Math.cos(want - cam.yaw)) * Math.min(1, dt * 5.5);
    const d = back + sp * 0.022, x = p.x - Math.sin(cam.yaw) * d, z = p.z - Math.cos(cam.yaw) * d;
    const y = Math.max(p.y + high, terrain.height(x, z) + 0.9);
    cam.x = x; cam.z = z; cam.y += snapCamera ? y - cam.y : (y - cam.y) * Math.min(1, dt * 9);
    snapCamera = false;
    camera.position.set(x - o.x, cam.y, z - o.z); camera.up.set(0, 1, 0);
    camera.lookAt(p.x - o.x + Math.sin(cam.yaw) * 3, p.y + 1, p.z - o.z + Math.cos(cam.yaw) * 3);
  }
  // The camera is a real object being carried along: it trembles with speed and rough ground.
  if (screen !== 'title') {
    const j = clamp(sp / 60, 0, 1) ** 2 * 0.006 + (player.onRoad || !player.grounded ? 0 : clamp(sp / 20, 0, 1) * 0.02);
    camera.position.x += Math.sin(t * 47) * j; camera.position.y += (Math.sin(t * 61) + Math.sin(t * 38.7)) * j * 0.6;
  }
  camera.updateProjectionMatrix();
}
const headingOf = (q: THREE.Quaternion) => Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));

// ---------------------------------------------------------------- simulation
function step() {
  playTime += DT;
  const c = player.controls;
  if (autopilot && !session) autopilot.update(DT, sky.wet, traffic.list.map((t) => t.car), true);
  else input.update(DT, player.speed, c);
  player.hold = !!session?.locked;
  if (session?.locked) Object.assign(c, { throttle: player.transmission === 'automatic' ? 0 : c.throttle, brake: 0, handbrake: true });
  if (session?.state === 'finished') Object.assign(c, { throttle: 0, brake: player.speed > 2 ? 0.5 : 0, handbrake: player.speed <= 2 });

  const cars = session ? session.entries.map((e) => e.car) : [player, ...traffic.list.map((t) => t.car)];
  if (session) session.before(DT, sky.wet, cars.every((q) => phys.hasGround(q.pose.x, q.pose.z)));
  else traffic.update(DT, player.pose, QUALITY[settings.quality].traffic, sky.wet, cars);
  if (player.stuck) session ? session.resetPlayer() : toRoad();
  player.update(sky.wet);
  phys.step();
  const all = new Set([player, ...(session ? session.entries.map((e) => e.car) : traffic.list.map((t) => t.car))]);
  for (const q of all) q.sync();
  session?.after(DT);
  phys.keepGround([...all].map((q) => q.pose));
}

function weather(dt: number) {
  const fixed = { morning: 8.5, noon: 13, sunset: 17.9, night: 23 } as const;
  if (settings.clock === 'moving') sky.time = (sky.time + dt / 60) % 24; // a full day lasts 24 minutes
  else sky.time = fixed[settings.clock];
  const want = settings.weather === 'rain' ? 1 : settings.weather === 'clear' ? 0 : clamp((noise(terrain.seed + 61, playTime / 210 + 0.3, 0.5) - 0.22) * 6, 0, 1);
  sky.wet += clamp(want - sky.wet, -dt / 8, dt / 8);
  world.wet = sky.wet;
}

// ---------------------------------------------------------------- HUD
const set = (id: string, v: string) => { const e = $(id); if (e.textContent !== v) e.textContent = v; };
let mapWait = 0;
function mapScene(): MapScene {
  return {
    me: player.pose, heading: player.heading, course: session?.course ?? null, ahead: session?.me.progress.gate ?? 0,
    cars: session ? session.entries.filter((e) => e !== session!.me).map((e) => e.car.pose) : traffic.list.map((t) => t.car.pose),
  };
}
function hud(dt: number) {
  const mph = settings.units === 'mph';
  set('speed', String(Math.round(Math.abs(player.speed) * (mph ? 2.237 : 3.6)))); set('units', settings.units);
  set('gear', player.gear < 0 ? 'R' : player.gear ? String(player.gear) : 'N');
  drawDial($<HTMLCanvasElement>('dial'), player.rpm, player.transmission === 'clutch' ? player.gearbox.pedal : null, player.fuel);
  let note = '';
  if (session) {
    const s = session, p = s.me.progress;
    $('race').hidden = false;
    set('place', String(s.position)); set('of', `/ ${s.entries.length}`);
    ($('place').parentElement as HTMLElement).hidden = s.entries.length === 1;
    set('laplabel', s.course.laps > 1 ? 'Lap' : 'Checkpoint');
    set('lap', s.course.laps > 1 ? `${p.lap} / ${s.course.laps}` : `${Math.min(p.gate + 1, s.course.gates.length)} / ${s.course.gates.length}`);
    set('time', clockText(p.finishedAt ?? Math.max(0, s.clock))); set('best', s.newBest ? clockText(p.finishedAt!) : s.best ? clockText(s.best) : 'None yet');
    set('count', s.clock < 0 ? (s.clock > -3 ? String(s.lights) : '') : s.clock < 1 ? 'Go' : '');
    if (s.clock > splitUntil) set('split', '');
    if (p.missed) note = 'You missed a checkpoint. Press R to go back';
    else if (s.wrongWay > 1.2) note = 'Wrong way. Turn around, or press R for the last checkpoint';
  } else if (nearby) note = `${nearby.name}: press Enter to race`;
  const box = player.gearbox, fuel = session ? '' : fuelNote();
  if (fuel && (filling || player.fuel <= 0)) note = fuel;
  else if (player.transmission === 'clutch' && box.stalled) note = 'Engine stalled. Hold Shift and press the throttle to restart';
  else if (box.labouring) note = 'Engine struggling. Clutch in, or change down';
  else if (performance.now() < hintUntil) note = hintText;
  else if (!note && player.transmission === 'clutch' && !box.gear && Math.abs(player.speed) < 1) note = 'Neutral. Hold Shift, press E for first, rev up, then let go of Shift';
  else if (!note) note = fuel;
  set('notice', note);
  mapWait -= dt;
  if (mapWait <= 0) {
    mapWait = 0.066;
    drawMap($<HTMLCanvasElement>('minimap'), terrain, player.pose, player.heading, session ? 330 : 420, mapScene(), false);
  }
}

// ---------------------------------------------------------------- main loop
const perf = { frames: 0, worst: 0, slow: 0, ms: 0 };
let begun = false;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000), t0 = performance.now();
  last = now;
  input.pollButtons();
  const running = !screen || screen === 'title' || screen === 'results';
  if (running) {
    acc = Math.min(acc + dt, 0.1);
    while (acc >= DT) { step(); acc -= DT; }
    weather(dt); updateFuel(dt);
  }
  const moved = phys.recentre(player.pose);
  if (moved) { world.shift(moved); marks.shift(moved); }
  sky.shifted = phys.origin;
  const alpha = acc / DT, o = phys.origin;
  playerView.update(player, alpha, o, sky.night);
  for (const t of traffic.list) t.view.update(t.car, alpha, o, sky.night);
  session?.render(dt, alpha, o, sky.night);
  playerView.group.visible = cameraMode < 2 || screen === 'title';
  world.update(player.pose.x, player.pose.z);
  updateBeacons(dt);
  updateCamera(dt, now / 1000);

  const on = lights ?? (sky.night > 0.3 || sky.wet > 0.6);
  beam.intensity = on ? 420 * (0.25 + 0.75 * sky.night) : 0;
  CarView.headlights = on ? 1 : 0; world.glow.emissiveIntensity = sky.night * 2.2;
  // A light on a hidden parent is skipped, so keep it with the camera in first person.
  if (!playerView.group.visible) { if (beam.parent !== camera) { scene.add(camera); camera.add(beam, beam.target); beam.position.set(0, 0, 0); beam.target.position.set(0, -1.2, -20); } }
  else if (beam.parent !== playerView.group) { playerView.group.add(beam, beam.target); beam.position.set(0, 0.35, 2.2); beam.target.position.set(0, -1.2, 22); }

  const v = player.body.linvel();
  sky.update(running ? dt : 0, playerView.group.position, camera.position, v);
  const seen = [{ car: player, group: playerView.group }, ...(session ? session.entries.filter((e) => e.view).map((e) => ({ car: e.car, group: e.view!.group })) : traffic.list.map((q) => ({ car: q.car, group: q.view.group })))];
  marks.update(running ? dt : 0, seen, 0.12 + 0.88 * (1 - sky.night), sky.wet);
  sound.update({ rpm: player.rpm, throttle: player.controls.throttle, speed: player.speed, slip: player.slip, wet: sky.wet, offroad: !player.onRoad }, !running || screen === 'title');
  if (screen === 'map') flags = drawMap(big, terrain, mapView, 0, mapView.radius, mapScene(), true);
  else if (screen !== 'title') hud(dt);
  if (screen === 'results') renderResults(); else resultsText = '';
  post.render(sky.night);
  if (!begun && world.settled && phys.hasGround(player.pose.x, player.pose.z)) {
    begun = true;
    const go = $<HTMLButtonElement>('go'); go.disabled = false; go.textContent = 'Drive'; go.focus();
  }
  const ms = performance.now() - t0;
  perf.frames++; perf.ms += ms; perf.worst = Math.max(perf.worst, ms); if (ms > 25) perf.slow++;
}
requestAnimationFrame(frame);

// Handles for the automated browser check (?test in the address).
if (testing) {
  const nodeNear = (p: XZ): Node => terrain.roads.nodeNear(p.x, p.z);
  Object.assign(window, {
    game: {
      player, terrain, phys, world, sky, perf, traffic, renderer, startRace, settings,
      get session() { return session; },
      set camera(n: number) { cameraMode = n; },
      routes: (r: number) => routesNear(terrain.roads, player.pose.x, player.pose.z, r, CELL),
      get station() { return station; }, tow,
      teleport: (x: number, z: number) => { const r = roadSpot({ x, z }); player.place(r.x, r.z, r.heading); snapCamera = true; autopilot = null; },
      /** Lets the AI drive the player's car along a long random route. */
      cruise(level: 'easy' | 'medium' | 'hard') {
        const nodes: Node[] = [nodeNear(player.pose)];
        for (let k = 0; k < 40; k++) {
          const l = nodes[nodes.length - 1], n = terrain.roads.neighbours(...l).filter((q) => !nodes.some((m) => m[0] === q[0] && m[1] === q[1]));
          if (!n.length) break;
          nodes.push(n.sort((a, b) => b[0] - a[0])[0]);
        }
        const path = routePath(terrain.roads, nodes, false), p = path.at(5);
        player.place(p.x, p.z, Math.atan2(p.tx, p.tz)); snapCamera = true;
        autopilot = new Driver(player, path, 5, SKILLS[level]);
        return path.len;
      },
    },
  });
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Kind } from '../world/terrain';
import { dice, leafSpray, needleBranch, type Photos, roofTiles } from './textures';

const plain = (g: THREE.BufferGeometry) => { const o = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'uv'].includes(k)) o.deleteAttribute(k); return o; };
export const join = (...g: THREE.BufferGeometry[]) => mergeGeometries(g.map(plain))!;
/** Joins parts that each keep their own material. */
const stack = (...g: THREE.BufferGeometry[]) => mergeGeometries(g.map(plain), true)!;
export const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const tube = (r0: number, r1: number, h: number, seg: number, y: number) => new THREE.CylinderGeometry(r0, r1, h, seg, 1, true).translate(0, y, 0);

/** Texture coordinates in metres, chosen by which way each face points. */
function metres(g: THREE.BufferGeometry, scale: number) {
  const o = plain(g), p = o.attributes.position, n = o.attributes.normal, uv = o.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ay > 0.9) uv.setXY(i, p.getX(i) / scale, p.getZ(i) / scale);
    else if (ax > az) uv.setXY(i, p.getZ(i) / scale, p.getY(i) / scale / (ay > 0.3 ? 0.8 : 1));
    else uv.setXY(i, p.getX(i) / scale, p.getY(i) / scale / (ay > 0.3 ? 0.8 : 1));
  }
  return o;
}

/** Merges leaf cards, lighting them as one rounded crown instead of separate sheets. */
function crown(cards: THREE.BufferGeometry[], centre: THREE.Vector3, squash: number) {
  const g = join(...cards), p = g.attributes.position, n = g.attributes.normal, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).sub(centre); v.y = v.y * squash + 0.5; v.normalize(); n.setXYZ(i, v.x, v.y, v.z); }
  return g;
}

function pine(lite: boolean) {
  const R = dice(17), cards: THREE.BufferGeometry[] = [], H = 8.4, rings = lite ? 7 : 17;
  for (let r = 0; r < rings; r++) {
    const t = r / (rings - 1), y = 1.5 + t * (H - 2.1), reach = (1 - t) * 2.5 + 0.45, n = lite ? 4 : Math.round(7 - t * 3);
    for (let k = 0; k < n; k++) {
      const len = reach * (0.68 + R() * 0.5), w = Math.min(len * 1.05, 2) * (lite ? 1.5 : 1);
      // The branch texture hangs from its top edge; lay it outwards and droop it.
      const g = new THREE.PlaneGeometry(w, len, 1, 2).translate(0, -len / 2, 0), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const o = -p.getY(i) / len; p.setZ(i, -Math.abs(p.getX(i)) * 0.35 - o * o * len * 0.22); }
      g.computeVertexNormals();
      cards.push(g.rotateX(-(Math.PI / 2 - 0.28 - (1 - t) * 0.16 + t * 0.55 + (R() - 0.5) * 0.35)).rotateY((k / n) * 6.283 + r * 1.9 + R() * 0.5).translate(0, y + (R() - 0.5) * 0.6, 0));
    }
  }
  for (let k = 0; k < 2; k++) cards.push(new THREE.PlaneGeometry(0.42, 1.3).translate(0, H - 0.35, 0).rotateY(k * 1.57));
  return stack(new THREE.CylinderGeometry(0.03, 0.24, H, lite ? 4 : 7, 1, true).translate(0, H / 2, 0), crown(cards, new THREE.Vector3(0, 3, 0), 0.35));
}

function oak(lite: boolean) {
  const R = dice(29), cards: THREE.BufferGeometry[] = [], wood: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.17, 0.33, 2.8, lite ? 5 : 8, 1, true).translate(0, 1.4, 0)];
  if (!lite) for (let k = 0; k < 6; k++) wood.push(new THREE.CylinderGeometry(0.04, 0.13, 2.4, 5, 1, true).translate(0, 1.2, 0).rotateZ(0.45 + R() * 0.45).rotateY(k * 1.05 + R()).translate(0, 2.3 + R() * 0.4, 0));
  const n = lite ? 20 : 58;
  for (let k = 0; k < n; k++) {
    const a = k * 2.399, y = 1 - (2 * (k + 0.5)) / n, r = Math.sqrt(1 - y * y), d = 0.62 + R() * 0.42, lump = 1 + 0.22 * Math.sin(a * 2 + 1) * r;
    const s = (lite ? 2.5 : 1.65) * (0.85 + R() * 0.4);
    cards.push(new THREE.PlaneGeometry(s, s).rotateZ(R() * 6.28).rotateX((R() - 0.5) * 2.4).rotateY(R() * 6.28)
      .translate(Math.cos(a) * r * 2.25 * d * lump, 4.5 + y * 1.75 * d, Math.sin(a) * r * 2.25 * d * lump));
  }
  return stack(join(...wood), crown(cards, new THREE.Vector3(0, 4, 0), 1.1));
}

function cactus() {
  const rib = (r: number, h: number) => {
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 4; i++) pts.push(new THREE.Vector2(r * (i ? 1 : 0.86), (h - r) * (i / 4)));
    for (let i = 1; i <= 5; i++) pts.push(new THREE.Vector2(r * Math.cos((i / 5) * 1.57), h - r + r * Math.sin((i / 5) * 1.57)));
    const g = new THREE.LatheGeometry(pts, 26), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 1 - 0.13 * (0.5 + 0.5 * Math.cos(Math.atan2(p.getZ(i), p.getX(i)) * 13)); p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k); }
    g.computeVertexNormals();
    return g;
  };
  const arm = (side: number, y: number, up: number) => [
    rib(0.17, 0.95).rotateZ(-side * 1.35).translate(side * 0.12, y, 0), rib(0.17, up).translate(side * 0.95, y + 0.16, 0)];
  return join(rib(0.32, 3.9), ...arm(1, 1.5, 1.5), ...arm(-1, 2, 1.1));
}

function rock() {
  const g = plain(new THREE.IcosahedronGeometry(1, 3)), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = 0.84 + 0.13 * Math.sin(v.x * 3.1 + v.z * 2) + 0.09 * Math.sin(v.y * 5 + v.x * 4.2) + 0.05 * Math.sin(v.z * 9 + v.y * 6);
    // Flattened sides give broken faces rather than a pebble.
    p.setXYZ(i, Math.max(-0.78, Math.min(0.8, v.x * k * 1.1)), Math.min(0.62, v.y * k * 0.85), Math.max(-0.75, Math.min(0.7, v.z * k)));
  }
  g.computeVertexNormals();
  return metres(g, 1.8);
}

const windows: [number, number, number][] = [ // x, z, turn
  [-2.5, 5, 0], [2.5, 5, 0], [-2.5, -5, Math.PI], [2.5, -5, Math.PI], [4, -2.6, 1.571], [4, 2.6, 1.571], [-4, -2.6, -1.571], [-4, 2.6, -1.571]];
function house() {
  const shape = new THREE.Shape([[-4, -1], [4, -1], [4, 3.4], [0, 6], [-4, 3.4]].map(([x, y]) => new THREE.Vector2(x, y)));
  const wall = new THREE.ExtrudeGeometry(shape, { depth: 10, bevelEnabled: false }).translate(0, 0, -5);
  const a = Math.atan2(2.6, 4), side = (s: number) => new THREE.BoxGeometry(5.35, 0.16, 11).translate(0, 0, 0).rotateZ(-s * a).translate(s * 2.2, 4.68, 0);
  const trim: THREE.BufferGeometry[] = [box(1.25, 2.3, 0.1, 0, 1.1, 5.03), box(1.55, 0.18, 0.5, 0, 2.38, 5.2), box(1.9, 0.22, 0.9, 0, -0.05, 5.4)];
  for (const [x, z, t] of windows) for (const f of [box(1.5, 0.12, 0.14, 0, 0.72, 0), box(1.7, 0.12, 0.22, 0, -0.72, 0), box(0.12, 1.4, 0.14, -0.7, 0, 0), box(0.12, 1.4, 0.14, 0.7, 0, 0), box(0.06, 1.3, 0.1, 0, 0, 0)]) trim.push(f.rotateY(t).translate(x, 1.9, z));
  for (const s of [-1, 1]) trim.push(box(0.14, 0.14, 11, s * 4.45, 3.18, 0), box(0.09, 4, 0.09, s * 4.08, 1.2, 4.8)); // gutters
  return stack(join(metres(wall, 3.2), metres(box(8.12, 0.7, 10.12, 0, -0.3, 0), 1.2)), metres(join(side(1), side(-1)), 2.6), join(...trim), metres(box(0.8, 2.2, 0.8, 1.7, 5.7, -2.6), 1.1));
}
const panes = () => join(...windows.map(([x, z, t]) => new THREE.PlaneGeometry(1.32, 1.34).rotateY(t).translate(x + Math.sin(t) * 0.03, 1.9, z + Math.cos(t) * 0.03)));

/** Fuel station. +z faces the road, x runs along it. Parts: walls, white trim, colour band, dark metal and glass. */
function station() {
  const trim = [box(14, 0.7, 8, 0, 4.95, 2), box(13.4, 0.35, 5, 0, 3.4, -6.4), box(1.9, 6, 0.32, -16, 3, 8)];
  const band = [box(14.06, 0.26, 8.06, 0, 4.88, 2), box(1.94, 0.9, 0.36, -16, 5.4, 8)], dark = [box(9.4, 0.18, 1.5, 0, 0.06, 2)];
  for (const x of [-4.2, 4.2]) dark.push(box(0.3, 4.7, 0.3, x, 2.35, 2));
  for (const x of [-2, 2]) {
    trim.push(box(0.95, 1.55, 0.6, x, 0.9, 2)); band.push(box(0.97, 0.3, 0.62, x, 1.75, 2));
    for (const s of [-1, 1]) dark.push(box(0.55, 0.34, 0.04, x, 1.32, 2 + s * 0.31), box(0.09, 0.3, 0.12, x + 0.55, 1.15, 2 + s * 0.18), box(0.03, 0.9, 0.03, x + 0.56, 0.75, 2 + s * 0.22));
  }
  dark.push(box(1.3, 2.3, 0.06, 0, 1.15, -4.13));
  return stack(metres(box(13, 3.4, 4.5, 0, 1.7, -6.4), 3.2), join(...trim), join(...band), join(...dark));
}
const stationLights = () => join(box(4.6, 1.5, 0.05, -3.9, 1.7, -4.13), box(4.6, 1.5, 0.05, 3.9, 1.7, -4.13),
  ...[-4.5, 0, 4.5].flatMap((x) => [0, 4].map((z) => box(1.3, 0.04, 0.5, x, 4.58, z))), ...[-1, 1].map((s) => box(1.5, 2.6, 0.02, -16, 3.2, 8 + s * 0.17)));

export interface Model { full: THREE.BufferGeometry; lite?: THREE.BufferGeometry; material: THREE.Material | THREE.Material[]; glow?: THREE.BufferGeometry; shadow: boolean }

export function sceneryModels(p: Photos): Record<Kind, Model> {
  const bark = new THREE.MeshStandardMaterial({ map: p.rock, roughness: 1 });
  bark.color.setRGB(1.7, 1.35, 1.05);
  const leaf = (map: THREE.Texture) => {
    const m = new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.85 });
    // Light the crown by its overall shape from both sides, with a little sun glowing through.
    m.onBeforeCompile = (s) => {
      s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
          #if NUM_DIR_LIGHTS > 0
            reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * pow(max(dot(-geometryViewDir, directionalLights[0].direction), 0.), 3.) * .12;
          #endif`);
    };
    return m;
  };
  const steel = new THREE.MeshStandardMaterial({ color: 0x74797c, roughness: 0.55, metalness: 0.7 });
  const pole = join(tube(0.055, 0.1, 5.8, 10, 2.9), new THREE.CylinderGeometry(0.04, 0.05, 1.7, 8).rotateX(1.45).translate(0, 5.82, 0.8), box(0.24, 0.1, 0.62, 0, 5.92, 1.6));
  const white = new THREE.MeshStandardMaterial({ color: 0xdedcd4, roughness: 0.7 });
  white.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight = min(outgoingLight, vec3(.9));\n#include <opaque_fragment>'); };
  return {
    pine: { full: pine(false), lite: pine(true), material: [bark, leaf(needleBranch())], shadow: true },
    oak: { full: oak(false), lite: oak(true), material: [bark, leaf(leafSpray())], shadow: true },
    cactus: { full: cactus(), material: new THREE.MeshStandardMaterial({ roughness: 0.8 }), shadow: true },
    rock: { full: rock(), material: new THREE.MeshStandardMaterial({ map: p.rock, normalMap: p.rock_n, roughness: 0.95 }), shadow: true },
    house: { full: house(), glow: panes(), shadow: true, material: [
      new THREE.MeshStandardMaterial({ map: p.plaster, roughness: 0.95 }), new THREE.MeshStandardMaterial({ map: roofTiles(), roughness: 0.85 }),
      new THREE.MeshStandardMaterial({ color: 0x8a8379, roughness: 0.7 }), new THREE.MeshStandardMaterial({ color: 0x9a7360, map: p.plaster, roughness: 1 })] },
    lamp: { full: pole, glow: box(0.18, 0.03, 0.46, 0, 5.86, 1.6), material: steel, shadow: true },
    station: { full: station(), glow: stationLights(), shadow: true, material: [
      new THREE.MeshStandardMaterial({ map: p.plaster, roughness: 0.9 }), new THREE.MeshStandardMaterial({ color: 0xdad8d0, roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ color: 0xc23a22, roughness: 0.45 }), new THREE.MeshStandardMaterial({ color: 0x26282a, roughness: 0.5, metalness: 0.4 })] },
    post: { full: stack(box(0.11, 1.05, 0.05, 0, 0.45, 0), join(box(0.07, 0.17, 0.06, 0, 0.8, 0))), shadow: false, material: [
      white, new THREE.MeshStandardMaterial({ color: 0xc4561f, roughness: 0.3, emissive: 0x551c06 })] },
  };
}

const A = new THREE.Color(), B = new THREE.Color();
const ramp = (a: number, b: number) => (t: number, out: THREE.Color) => out.copy(A.set(a)).lerp(B.set(b), t);
const white = (_: number, out: THREE.Color) => out.set(0xffffff);
export const tint: Record<Kind, (t: number, out: THREE.Color) => THREE.Color> = {
  pine: (t, out) => (t >= 1 ? out.setRGB(1.5, 1.6, 1.75) : ramp(0xa8b8a4, 0xe6ead2)(t, out)),
  oak: ramp(0xb9cba0, 0xffe9b0),
  cactus: ramp(0x55704a, 0x748457),
  rock: (t, out) => ramp(0xd8d4ce, 0xfff0dc)(t, out).multiplyScalar(1.7),
  house: ramp(0xf3e4cc, 0xdfe4e6),
  lamp: white, post: white, station: white,
};

import * as THREE from 'three';
import { type Pose, REST, WHEEL_R, WHEEL_Y, WHEELS } from '../sim/car';
import { box, join } from './models';
import { canvasTexture } from './textures';

type Pt = [number, number];
/** Smooth curve through points, looked up by the first value. */
function curve(...p: Pt[]) {
  return (x: number) => {
    if (x <= p[0][0]) return p[0][1];
    for (let i = 1; i < p.length; i++) if (x <= p[i][0]) {
      const [x0, y0] = p[i - 1], [x1, y1] = p[i], h = x1 - x0, t = (x - x0) / h, a = p[i - 2] ?? p[i - 1], b = p[i + 1] ?? p[i];
      const m0 = ((y1 - a[1]) / (x1 - a[0])) * h, m1 = ((b[1] - y0) / (b[0] - x0)) * h, t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * y1 + (t3 - t2) * m1;
    }
    return p[p.length - 1][1];
  };
}

/** Skins a row of half cross-sections (x >= 0), mirrored, into one smooth surface. */
function loft(stations: number[], section: (z: number) => Pt[]) {
  const pos: number[] = [], idx: number[] = [];
  let w = 0;
  for (const z of stations) {
    const half = section(z), ring = [...half.map(([x, y]) => [x, y]), ...half.slice(0, -1).reverse().map(([x, y]) => [-x, y])];
    w = ring.length;
    for (const [x, y] of ring) pos.push(x, y, z);
  }
  for (let s = 0; s < stations.length - 1; s++) for (let k = 0; k < w - 1; k++) { const a = s * w + k; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Even steps with extra ones packed into both ends, where the body curves away. */
const steps = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return a + (b - a) * (t - 0.11 * Math.sin(t * Math.PI * 2)); });

const Z0 = -2.16, Z1 = 2.18;
const width = curve([Z0, 0.77], [-1.95, 0.845], [-1.3, 0.905], [-0.5, 0.872], [0.5, 0.872], [1.3, 0.9], [1.85, 0.835], [Z1, 0.66]);
const top = curve([Z0, 0.5], [-1.9, 0.565], [-1.3, 0.56], [-0.4, 0.5], [0.6, 0.47], [1.0, 0.43], [1.6, 0.34], [2.0, 0.245], [Z1, 0.15]);
const floor = curve([Z0, 0.0], [-1.85, -0.12], [-1.0, -0.2], [1.2, -0.2], [2.0, -0.17], [Z1, -0.11]);

function section(z: number): Pt[] {
    const cap = Math.sqrt(Math.max(0, 1 - Math.max(0, (Z0 + 0.1 - z) / 0.1, (z - Z1 + 0.16) / 0.16) ** 2)), k = 0.55 + 0.45 * cap;
    const W = width(z) * (0.86 + 0.14 * cap), T = top(z), F = floor(z), mid = (T + F) / 2, y = (t: number) => mid + (F + (T - F) * t - mid) * k;
    const crease = 0.012 * cap;
    const p: Pt[] = [[0, y(0)], [W * 0.7, y(0)], [W * 0.9, y(0.015)], [W * 0.955, y(0.07)], [W * 0.975, y(0.17)], [W * 0.985, y(0.3)], [W, y(0.45)], [W * 1.002 + crease, y(0.6)],
      [W * 0.996 + crease, y(0.69)], [W * 0.978, y(0.76)], [W * 0.95, y(0.85)], [W * 0.905, y(0.93)], [W * 0.83, y(0.98)], [W * 0.7, y(1.005)], [W * 0.45, y(1.03)], [W * 0.2, y(1.045)], [0, y(1.05)]];
    return p;
}
const bodyShell = () => loft(steps(Z0, Z1, 72), section);
const roof = curve([-1.72, 0.55], [-1.35, 0.72], [-0.9, 0.9], [-0.5, 0.965], [-0.1, 0.975], [0.2, 0.93], [0.6, 0.72], [1.06, 0.42]);
function cabin() {
  return loft(steps(-1.72, 1.06, 40), (z) => {
    const T = roof(z), B = Math.min(top(z) - 0.02, T), t = Math.min(1, Math.max(0, (T - B) / 0.47)), W = 0.765 - 0.02 * Math.abs(z), U = W - 0.215 * t;
    const at = (h: number): Pt => [W + (U - W) * h ** 1.25, B + (T - B) * h];
    return [at(0), at(0.2), at(0.4), at(0.6), at(0.76), at(0.87), [U - 0.012, B + (T - B) * 0.94], [U - 0.05, B + (T - B) * 0.98], [U - 0.13, T], [U * 0.6, T + 0.018 * t], [U * 0.3, T + 0.027 * t], [0, T + 0.03 * t]];
  });
}
/** Closes the flat ends of the body shell. */
function endCaps() {
  return [Z0, Z1].map((z) => {
    const half = section(z), ring = [...half, ...half.slice(0, -1).reverse().map(([x, y]) => [-x, y] as Pt)];
    const g = new THREE.ShapeGeometry(new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y))));
    return z > 0 ? g.translate(0, 0, z) : g.rotateY(Math.PI).translate(0, 0, z);
  });
}

// Surface details are worked out per pixel from the position on the car, so edges stay crisp up close.
const DETAILS = `
  float ax = abs(vL.x); bool front = vL.z > 1.62, back = vL.z < -1.86; float shut = 0., lamp = 0., tailL = 0., dark = 0.;
  float px = fwidth(vL.y) + fwidth(vL.z) + fwidth(ax);
  #define BOX(c, h, r) (length(max(abs(c) - (h) + (r), 0.)) - (r))
  #define FILL(d) (1. - smoothstep(-px * .6, px * .6, d))
  vec2 f = vec2(ax, vL.y);
  if (front) {
    lamp = FILL(BOX(f - vec2(.6, .165 + (ax - .6) * .1), vec2(.165, .042), .03));
    dark = max(FILL(BOX(f - vec2(0., .0), vec2(.46, .075), .05)), FILL(BOX(f - vec2(.62, -.03), vec2(.1, .05), .03)));
    dark = max(dark, FILL(vL.y + .125));
  }
  if (back) {
    tailL = FILL(BOX(f - vec2(.53, .36), vec2(.235, .04), .02)); dark = max(FILL(vL.y - .06), FILL(BOX(f - vec2(0., .36), vec2(.31, .012), .01)));
  }
  dark = max(dark, FILL(vL.y + .135));
  #define GAP(d) shut = max(shut, 1. - smoothstep(.0035, .0035 + px, abs(d)))
  if (!front && !back && vL.y < .47 && ax > .6) {
    if (vL.y > -.12) { GAP(vL.z - .74 - (vL.y - .1) * .12); GAP(vL.z + .5 + (vL.y - .1) * .1); }
    if (vL.z < .74 && vL.z > -.5) GAP(vL.y + .115);
    float handle = BOX(vec2(vL.z + .32, vL.y - .315), vec2(.095, .014), .012); shut = max(shut, FILL(abs(handle) - .003) * .8);
  }
  if (vL.y > .16 && vL.z > .98 && vL.z < 1.96) GAP(ax - .69 + (vL.z - 1.) * .09);
  if (vL.y > .3 && vL.z < -1.62 && vL.z > -2.1) GAP(ax - .66);
`;

/** Caps the sun's mirror image so it glints instead of flooding the picture. */
const GLARE = 'outgoingLight = min(outgoingLight, vec3(3.));\n#include <opaque_fragment>';

function paintMaterial(color: number) {
  const m = new THREE.MeshPhysicalMaterial({ color, metalness: 0.32, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.045, side: THREE.DoubleSide });
  const lights = { head: { value: 0 }, tail: { value: 0 } };
  m.onBeforeCompile = (s) => {
    s.uniforms.uHead = lights.head; s.uniforms.uTail = lights.tail;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vL;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vL; uniform float uHead, uTail;')
      .replace('#include <map_fragment>', `
        vec2 a1 = vec2(vL.z - ${WHEELS[0].z.toFixed(2)}, vL.y + .125), a2 = vec2(vL.z + ${(-WHEELS[2].z).toFixed(2)}, vL.y + .125);
        float arch = min(length(a1), length(a2)); if (abs(vL.x) > .5 && arch < .405) discard;
        ${DETAILS}
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.012), max(dark, shut)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.55), lamp); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.22, .006, .008), tailL);
        if (abs(vL.x) > .5) diffuseColor.rgb *= smoothstep(.405, .43, arch) * .8 + .2;
        if (!gl_FrontFacing) diffuseColor.rgb = vec3(.01);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, .7, max(dark, shut)); roughnessFactor = mix(roughnessFactor, .08, max(lamp, tailL));')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * (1. - max(max(dark, shut), tailL)); metalnessFactor = mix(metalnessFactor, .75, lamp);')
      .replace('#include <emissivemap_fragment>', `
        float bulb = smoothstep(.034, .012, abs(abs(ax - .6) - .075)) * lamp;
        totalEmissiveRadiance += vec3(1., .95, .86) * (bulb * uHead * 14. + lamp * uHead * .8) + vec3(1., .035, .02) * tailL * uTail;`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.clearcoat *= 1. - max(dark, shut) * .85;')
      .replace('#include <opaque_fragment>', GLARE);
  };
  return { m, lights };
}

/** Windows and painted roof share one surface, split per pixel along the pillars. */
function cabinMaterial(color: number) {
  const m = new THREE.MeshPhysicalMaterial({ color, metalness: 0.32, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.03, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vL, vO;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = position; vO = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vL, vO;')
      .replace('#include <map_fragment>', `
        float ax = abs(vL.x), px = fwidth(vL.z) + fwidth(vL.y) + fwidth(ax);
        // side = 1 on the flanks, 0 on the windscreen, roof and rear window
        float sideE = ax - (.765 - .02 * abs(vL.z) - .215 * clamp((vL.y - .48) / .47, 0., 1.) - .052);
        float side = smoothstep(-px, px, sideE), roofP = smoothstep(-px, px, .2 - vL.z) * smoothstep(-px, px, vL.z + .72);
        float pillar = 1. - smoothstep(.018, .018 + px, abs(sideE));
        float flank = max(smoothstep(-px, px, vL.y - .885 + abs(vL.z + .25) * .05), max(1. - smoothstep(.028, .028 + px, abs(vL.z + .42 + (vL.y - .6) * .08)), smoothstep(-px, px, -vL.z - 1.16 + (vL.y - .55) * .55)));
        float body = max(mix(roofP, flank, side), pillar);
        float blackout = 1. - smoothstep(.03, .03 + px, abs(vL.z + .42 + (vL.y - .6) * .08)); // door pillar is black, not painted
        diffuseColor.rgb = mix(vec3(.012, .016, .018), diffuseColor.rgb, body * (1. - blackout * side * step(vL.y, .87)));`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.04, roughness, body);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * body;')
      .replace('#include <opaque_fragment>', GLARE);
  };
  return m;
}

function wheelParts() {
  const w = 0.115, R = WHEEL_R, r = 0.235;
  const tyre = new THREE.LatheGeometry([[r, -w], [r + 0.03, -w - 0.012], [R - 0.035, -w - 0.008], [R - 0.008, -w + 0.012], [R, -w + 0.035], [R, w - 0.035], [R - 0.008, w - 0.012], [R - 0.035, w + 0.008], [r + 0.03, w + 0.012], [r, w]].map(([a, b]) => new THREE.Vector2(a, b)), 40).rotateZ(Math.PI / 2);
  const barrel = new THREE.LatheGeometry([[r + 0.002, -w], [r - 0.012, -w + 0.012], [r - 0.03, -0.02], [r - 0.03, 0.02], [r - 0.012, w - 0.012], [r + 0.002, w]].map(([a, b]) => new THREE.Vector2(a, b)), 40).rotateZ(Math.PI / 2);
  const spokes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) for (const side of [-1, 1]) {
    const g = new THREE.BoxGeometry(0.03, 0.2, 0.024), p = g.attributes.position;
    for (let k = 0; k < p.count; k++) if (p.getY(k) < 0) p.setX(k, p.getX(k) - side * 0.022); // dished towards the hub
    spokes.push(g.translate(side * 0.092, 0.13, 0).rotateX(s * 0.13).rotateX((i / 5) * Math.PI * 2));
  }
  const hub = new THREE.CylinderGeometry(0.045, 0.05, 0.19, 16).rotateZ(Math.PI / 2);
  const disc = new THREE.CylinderGeometry(0.165, 0.165, 0.022, 32).rotateZ(Math.PI / 2);
  return { tyre: join(tyre), rim: join(barrel, hub, ...spokes), disc };
}

let shared: ReturnType<typeof build> | null = null;
function build() {
  const std = (color: number, roughness: number, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
  const wells = WHEELS.map((w) => new THREE.CylinderGeometry(0.41, 0.41, 0.42, 24, 1, false).rotateZ(Math.PI / 2).translate(Math.sign(w.x) * 0.6, -0.125, w.z));
  const mirror = [-1, 1].flatMap((s) => [new THREE.SphereGeometry(1, 18, 12).scale(0.105, 0.062, 0.05).translate(s * 0.92, 0.545, 0.62)]);
  return {
    body: join(bodyShell(), ...endCaps()), cabin: cabin(), wheel: wheelParts(), mirrors: join(...mirror),
    under: join(...wells, box(1.45, 0.1, 3.6, 0, -0.17, 0), box(0.1, 0.03, 0.04, 0.83, 0.515, 0.63), box(0.1, 0.03, 0.04, -0.83, 0.515, 0.63),
      ...[-0.3, -0.1, 0.1, 0.3].map((x) => box(0.02, 0.11, 0.3, x, -0.09, -2.02))),
    chrome: join(...[-0.5, 0.5].map((x) => new THREE.CylinderGeometry(0.045, 0.045, 0.16, 18, 1, true).rotateX(Math.PI / 2).translate(x, -0.05, -2.12))),
    contact: new THREE.PlaneGeometry(2.7, 5.2).rotateX(-Math.PI / 2),
    plate: box(0.46, 0.1, 0.012, 0, 0.215, -2.172),
    black: std(0x08090a, 0.85), rubber: std(0x121314, 0.92), alloy: std(0x9a9da1, 0.28, 0.95), steel: std(0x6b6d70, 0.35, 0.9), white: std(0xc9c7bd, 0.6),
    // Darkness where the car blocks the sky from the road.
    shade: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -20, alphaMap: canvasTexture(64, 128, (g) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, 64, 128); g.filter = 'blur(7px)'; g.fillStyle = '#c4c4c4'; g.fillRect(13, 15, 38, 98);
    }, false) }),
  };
}

export interface Moving { prev: Pose; pose: Pose; steerAngle: number; spin: number; wheelLen: number[]; braking: boolean }

export class CarView {
  readonly group = new THREE.Group();
  private wheels: THREE.Group[] = [];
  private contact: THREE.Mesh | null = null;
  private paint: ReturnType<typeof paintMaterial>;
  private roof: THREE.MeshPhysicalMaterial;
  private qa = new THREE.Quaternion(); private qb = new THREE.Quaternion();
  /** Interpolated absolute position. */
  readonly pos = { x: 0, y: 0, z: 0 };
  static headlights = 0;

  constructor(scene: THREE.Object3D, color: number, ghost = false) {
    const p = (shared ??= build());
    this.paint = paintMaterial(color); this.roof = cabinMaterial(color);
    const veil = ghost ? new THREE.MeshBasicMaterial({ color: 0xcfe0ea, transparent: true, opacity: 0.22, depthWrite: false }) : null;
    const add = (to: THREE.Group, g: THREE.BufferGeometry, m: THREE.Material, shadow = false) => {
      const mesh = new THREE.Mesh(g, veil ?? m);
      mesh.castShadow = shadow && !ghost; mesh.receiveShadow = !ghost;
      to.add(mesh);
    };
    add(this.group, p.body, this.paint.m, true); add(this.group, p.cabin, this.roof, true);
    if (!ghost) { add(this.group, p.mirrors, this.paint.m); add(this.group, p.under, p.black, true); add(this.group, p.chrome, p.steel); add(this.group, p.plate, p.white); }
    if (!ghost) { this.contact = new THREE.Mesh(p.contact, p.shade); this.group.add(this.contact); }
    this.wheels = WHEELS.map((w) => {
      const g = new THREE.Group();
      g.rotation.order = 'YXZ'; g.position.x = w.x - Math.sign(w.x) * 0.035;
      add(g, p.wheel.tyre, p.rubber, true); if (!ghost) { add(g, p.wheel.rim, p.alloy); add(g, p.wheel.disc, p.steel); }
      this.group.add(g);
      return g;
    });
    scene.add(this.group);
  }

  set color(c: number) { this.paint.m.color.set(c); this.roof.color.set(c); }

  update(c: Moving, alpha: number, origin: { x: number; z: number }, night: number) {
    const a = c.prev, b = c.pose, L = (u: number, v: number) => u + (v - u) * alpha;
    this.pos.x = L(a.x, b.x); this.pos.y = L(a.y, b.y); this.pos.z = L(a.z, b.z);
    this.group.position.set(this.pos.x - origin.x, this.pos.y, this.pos.z - origin.z);
    this.qa.set(a.qx, a.qy, a.qz, a.qw); this.qb.set(b.qx, b.qy, b.qz, b.qw);
    this.group.quaternion.copy(this.qa.slerp(this.qb, alpha));
    this.wheels.forEach((m, i) => {
      m.position.y = WHEEL_Y + 0.12 - (c.wheelLen[i] ?? REST); m.position.z = WHEELS[i].z;
      m.rotation.set(c.spin, WHEELS[i].front ? c.steerAngle : 0, 0);
    });
    if (this.contact) {
      const len = Math.max(...c.wheelLen);
      this.contact.position.y = 0.12 - len - WHEEL_R + 0.03; this.contact.visible = len < REST + 0.02;
    }
    this.paint.lights.head.value = CarView.headlights;
    this.paint.lights.tail.value = c.braking ? 5 : CarView.headlights * 0.9 + night * 0.3;
  }

  dispose() { this.group.removeFromParent(); this.paint.m.dispose(); this.roof.dispose(); }
}

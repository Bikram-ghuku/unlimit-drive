import * as THREE from 'three';
import { grassTuft, type Photos } from './textures';

/** Shared by every shader that moves or gets wet. */
export const weatherUniforms = { time: { value: 0 }, wet: { value: 0 } };

/** Ground that blends photographed grass, forest floor, sand, snow and rock by weight. */
export function groundMaterial(p: Photos) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { tG: { value: p.grass }, tF: { value: p.forest }, tS: { value: p.sand }, tW: { value: p.snow }, tR: { value: p.rock }, tA: { value: p.asphalt }, nG: { value: p.grass_n }, nR: { value: p.rock_n }, uWet: weatherUniforms.wet });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 tint, splat; varying vec4 vTint, vSplat; varying vec3 vP, vN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTint = tint; vSplat = splat; vP = position; vN = normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vTint, vSplat; varying vec3 vP, vN; uniform sampler2D tG, tF, tS, tW, tR, tA, nG, nR; uniform float uWet;
      vec3 two(sampler2D t, vec2 u){ return mix(texture2D(t, u).rgb, texture2D(t, u.yx * .25 + .37).rgb, .45); }
      vec3 cliff(sampler2D t, vec3 p, vec3 w){ return texture2D(t, p.zy).rgb * w.x + texture2D(t, p.xz).rgb * w.y + texture2D(t, p.xy).rgb * w.z; }`)
      .replace('#include <map_fragment>', `
      vec2 u = vP.xz / 4.; vec3 w3 = pow(abs(normalize(vN)), vec3(4.)); w3 /= w3.x + w3.y + w3.z;
      float grass = max(0., 1. - dot(vSplat, vec4(1.)));
      vec3 cR = cliff(tR, vP / 16., w3) * 1.5;
      cR = mix(cR, cliff(tR, vP / 4., w3) * 1.5, .4); cR *= mix(vec3(1.), vec3(1.25, .82, .6), smoothstep(.1, .6, vSplat.y));
      vec3 c = two(tG, u) * vec3(.95, .98, .9) * grass + two(tF, u * .5) * vec3(.5, .56, .5) * vSplat.x + two(tS, u) * vec3(1.12, 1., .84) * vSplat.y
        + two(tW, u * .5) * 1.25 * vSplat.z + cR * vSplat.w;
      vec3 gravel = texture2D(tA, u * 2.).rgb * vec3(.92, .8, .62);
      c = mix(c * vTint.rgb * 1.18, gravel, vTint.a * (1. - vSplat.z * .6) * smoothstep(.1, .55, vTint.a + c.g * .4));
      diffuseColor.rgb = c * (1. - uWet * .35);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.96, .55, max(uWet * .8, vSplat.z * .5));')
      .replace('#include <normal_fragment_maps>', `
      vec3 d1 = (texture2D(nG, u).xyz * 2. - 1.) * (1. - vSplat.w) * (1. - vSplat.z * .7) * (1. - vSplat.y * .6), d2 = cliff(nR, vP / 16., w3) * 2. - 1.;
      vec2 bump = d1.xy * .7 + d2.xy * vSplat.w * 1.1;
      normal = normalize(normal + (viewMatrix * vec4(bump.x, 0., -bump.y, 0.)).xyz);`);
  };
  return m;
}

/** Swaying tufts drawn close to the camera. Each instance is x, y, z, random. */
export function grassField() {
  const g = new THREE.BufferGeometry(), pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let k = 0; k < 2; k++) {
    const a = (k * Math.PI) / 2 + 0.4, x = Math.cos(a) * 0.62, z = Math.sin(a) * 0.62, b = k * 4;
    pos.push(-x, -0.04, -z, x, -0.04, z, -x, 0.46, -z, x, 0.46, z); uv.push(0, 0, 1, 0, 0, 1, 1, 1); idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(8).fill([0, 1, 0]).flat(), 3)); g.setIndex(idx);
  const m = new THREE.MeshStandardMaterial({ map: grassTuft(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 1 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = weatherUniforms.time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 inst; uniform float uTime; varying float vR;')
      .replace('#include <begin_vertex>', `
        float an = inst.w * 40., sz = .55 + fract(inst.w * 17.) * .75; vR = fract(inst.w * 31.);
        vec4 root = modelViewMatrix * vec4(inst.xyz, 1.);
        sz *= smoothstep(92., 55., length(root.xyz));
        vec3 transformed = vec3(position.x * cos(an) - position.z * sin(an), position.y, position.x * sin(an) + position.z * cos(an)) * sz + inst.xyz;
        float bend = uv.y * sz * .09; transformed.x += sin(uTime * 1.7 + inst.x * .35 + inst.z * .2) * bend; transformed.z += cos(uTime * 1.3 + inst.z * .3) * bend;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vR;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(.78,.9,.72), vec3(1.2,1.1,.85), vR);')
      .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
  };
  return { geometry: g, material: m };
}

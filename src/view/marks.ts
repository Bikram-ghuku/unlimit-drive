import * as THREE from 'three';
import { type Car, WHEELS, WHEEL_R } from '../sim/car';

const MARKS = 1600, PUFFS = 140;

/** Rubber left on the road, and the smoke or dust that goes with it. */
export class Marks {
  private pos = new Float32Array(MARKS * 12); private fade = new Float32Array(MARKS * 4);
  private geo = new THREE.BufferGeometry();
  private skid: THREE.Mesh;
  private next = 0;
  private last = new Map<Car, ({ l: number[]; r: number[] } | null)[]>();
  private puff: THREE.Points; private pp = new Float32Array(PUFFS * 3); private pa = new Float32Array(PUFFS * 4);
  private life = new Float32Array(PUFFS); private strength = new Float32Array(PUFFS); private vel = new Float32Array(PUFFS * 3); private np = 0;

  constructor(scene: THREE.Scene) {
    const idx: number[] = [];
    for (let i = 0; i < MARKS; i++) { const a = i * 4; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); this.geo.setAttribute('fade', new THREE.BufferAttribute(this.fade, 1)); this.geo.setIndex(idx);
    this.skid = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -12,
      vertexShader: 'attribute float fade; varying float f; void main(){ f=fade; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'varying float f; void main(){ gl_FragColor=vec4(.012,.012,.013,f); }',
    }));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pp, 3)); g.setAttribute('look', new THREE.BufferAttribute(this.pa, 4));
    this.puff = new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { light: { value: new THREE.Color(1, 1, 1) }, H: { value: 900 } },
      vertexShader: 'attribute vec4 look; varying vec4 v; uniform float H; void main(){ v=look; vec4 p=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*p; gl_PointSize=look.x*H/max(-p.z,.5); }',
      fragmentShader: `varying vec4 v; uniform vec3 light; void main(){ vec2 c=gl_PointCoord*2.-1.; float r=dot(c,c);
        float n=sin(c.x*5.+v.z*30.)*sin(c.y*4.+v.z*17.)*.22; float a=smoothstep(1.,.0,r+n)*v.y; if(a<.004) discard;
        gl_FragColor=vec4(mix(vec3(.62,.63,.65),vec3(.5,.41,.29),v.w)*light,a); 
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }));
    this.skid.frustumCulled = this.puff.frustumCulled = false;
    scene.add(this.skid, this.puff);
  }

  shift(d: { x: number; z: number }) {
    for (let i = 0; i < this.pos.length; i += 3) { this.pos[i] -= d.x; this.pos[i + 2] -= d.z; }
    for (let i = 0; i < this.pp.length; i += 3) { this.pp[i] -= d.x; this.pp[i + 2] -= d.z; }
    this.geo.attributes.position.needsUpdate = true;
    this.last.clear();
  }

  /** Looks at each car's tyres once per frame. */
  update(dt: number, cars: { car: Car; group: THREE.Group }[], light: number, wet: number) {
    const v = new THREE.Vector3(), side = new THREE.Vector3();
    let drew = false;
    for (const { car, group } of cars) {
      let mem = this.last.get(car);
      if (!mem) this.last.set(car, (mem = [null, null, null, null]));
      side.set(1, 0, 0).applyQuaternion(group.quaternion);
      const sp = Math.abs(car.speed), dust = !car.onRoad && sp > 7;
      const heavy = car.controls.brake > 0.9 && sp > 9 ? 0.3 : 0;
      for (let i = 0; i < 4; i++) {
        const locked = car.controls.handbrake && i > 1 && sp > 4 ? 0.6 : 0, force = Math.max(car.slip, heavy, locked);
        const on = car.grounded > 2 && car.onRoad && force > 0.28;
        v.set(WHEELS[i].x, 0.12 - car.wheelLen[i] - WHEEL_R + 0.045, WHEELS[i].z).applyQuaternion(group.quaternion).add(group.position);
        if (on || (dust && Math.random() < 0.14 * (sp / 25))) if (Math.random() < (on ? force * 0.45 * (1 - wet * 0.7) : 1)) this.emit(v, dust ? 1 : 0, dust ? 0.16 : force * 0.2);
        if (!on) { mem[i] = null; continue; }
        const l = [v.x - side.x * 0.1, v.y, v.z - side.z * 0.1], r = [v.x + side.x * 0.1, v.y, v.z + side.z * 0.1], was = mem[i];
        if (was && Math.hypot(l[0] - was.l[0], l[2] - was.l[2]) < 0.35) continue;
        if (was && Math.hypot(l[0] - was.l[0], l[2] - was.l[2]) < 4) {
          const q = this.next; this.next = (q + 1) % MARKS;
          this.pos.set([...was.l, ...was.r, ...l, ...r], q * 12); this.fade.fill(Math.min(0.62, force * 0.75) * (1 - wet * 0.8), q * 4, q * 4 + 4); drew = true;
        }
        mem[i] = { l, r };
      }
    }
    if (this.last.size > 40) this.last.clear();
    if (drew) { this.geo.attributes.position.needsUpdate = true; this.geo.attributes.fade.needsUpdate = true; }
    for (let i = 0; i < PUFFS; i++) {
      if (this.life[i] <= 0) { this.pa[i * 4 + 1] = 0; continue; }
      this.life[i] -= dt / 1.5;
      const age = 1 - Math.max(0, this.life[i]);
      for (let k = 0; k < 3; k++) this.pp[i * 3 + k] += this.vel[i * 3 + k] * dt;
      this.pa[i * 4] = 0.5 + age * 2.6; this.pa[i * 4 + 1] = (1 - age) ** 1.6 * Math.min(1, age * 9) * this.strength[i];
    }
    (this.puff.material as THREE.ShaderMaterial).uniforms.light.value.setScalar(light);
    (this.puff.material as THREE.ShaderMaterial).uniforms.H.value = innerHeight;
    this.puff.geometry.attributes.position.needsUpdate = true; this.puff.geometry.attributes.look.needsUpdate = true;
  }
  private emit(p: THREE.Vector3, dust: number, strength: number) {
    const i = this.np; this.np = (i + 1) % PUFFS;
    this.pp.set([p.x, p.y + 0.12, p.z], i * 3); this.vel.set([(Math.random() - 0.5) * 1.4, 0.5 + Math.random() * 0.7, (Math.random() - 0.5) * 1.4], i * 3);
    this.life[i] = 1; this.strength[i] = strength; this.pa[i * 4 + 2] = Math.random(); this.pa[i * 4 + 3] = dust;
  }
}

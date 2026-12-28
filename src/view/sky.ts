import * as THREE from 'three';
import { clamp, lerp, smoothstep } from '../world/noise';
import { weatherUniforms } from './ground';
import { rippleNormals } from './textures';

const C = (h: number) => new THREE.Color(h);
const SKY = {
  night: [C(0x04070f), C(0x0e1626)], dusk: [C(0x40557c), C(0xd99a72)], day: [C(0x2f66a8), C(0xb4c9d8)], rain: [C(0x59626b), C(0x8b949a)],
};

const SKY_SHADER = `varying vec3 d; uniform vec3 top,low,sun,glow; uniform float stars,clear,time,cover;
  float h(vec3 p){ return fract(sin(dot(p,vec3(12.99,78.23,37.72)))*43758.5); }
  float h2(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
  float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+1.),f.x),f.y); }
  float fbm(vec2 p){ float v=0.,a=.5; mat2 r=mat2(.8,.6,-.6,.8); for(int i=0;i<6;i++){ v+=a*n2(p); p=r*p*2.07+3.1; a*=.5; } return v; }
  float cloud(vec2 p){ return smoothstep(cover,cover+.3,fbm(p+vec2(fbm(p*1.3+5.2),fbm(p*1.3+11.7))*.9-.45)); }
  void main(){ vec3 n=normalize(d); float y=max(n.y,0.), s=max(dot(n,sun),0.);
    vec3 c=mix(low,top,pow(smoothstep(-.02,.7,y),.55));
    c+=glow*(pow(s,6.)*.16+pow(s,40.)*.3)*clear;
    c=mix(c,c*vec3(1.12,1.02,.9)+glow*.05,exp(-y*9.)*.6);
    #ifndef ENV
      c+=glow*smoothstep(.99985,.99993,dot(n,sun))*40.*clear;
      vec3 q=n*210., g=floor(q); c+=step(.996,h(g))*smoothstep(.3,.05,length(q-g-.5))*stars*smoothstep(.02,.3,y)*(.2+h(g+3.));
      float m=dot(n,-sun); c+=vec3(.75,.8,.9)*smoothstep(.9999,.99993,m)*stars*2.;
    #endif
    if(y>.015){
      vec2 p=n.xz/(y+.09)*1.05+time*vec2(.004,.0016); float k=cloud(p);
      // Brighter where the cloud thins towards the sun, darker underneath.
      float lit=clamp(k-cloud(p+normalize(sun.xz+.001)*.16),-1.,1.)*.5+.5;
      vec3 shade=mix(low*.62,low*.5+top*.12,.5), bright=low*.55+glow*(.42+.55*pow(s,8.))+vec3(.16)*(1.-stars);
      vec3 cl=mix(shade,bright,lit*(1.-k*.32)); float thin=smoothstep(.015,.2,y);
      c=mix(c,cl,k*thin*.92);
    }
    #ifdef ENV
      c=mix(c,vec3(dot(c,vec3(.3,.55,.15))),.45); c=mix(c,low*vec3(.24,.22,.16),smoothstep(.02,-.06,n.y));
    #endif
    gl_FragColor=vec4(c,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Sky, sun and moon light, fog, water and rain. */
export class Sky {
  /** Hours, 0-24. */
  time = 9.5;
  wet = 0;
  /** World origin, so water ripples stay put when it moves. */
  shifted = { x: 0, z: 0 };
  /** 0 in daylight to 1 at night. */
  night = 0;
  private sun = new THREE.DirectionalLight(0xffffff, 3);
  private hemi = new THREE.HemisphereLight(0xffffff, 0xa39c80, 1);
  private dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private water: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private ripples: THREE.Texture;
  private look = { top: { value: C(0) }, low: { value: C(0) }, sun: { value: new THREE.Vector3(0, 1, 0) }, glow: { value: C(0) }, stars: { value: 0 }, clear: { value: 1 }, time: { value: 0 }, cover: { value: 0.5 } };
  private mirror = new THREE.Scene();
  private pmrem: THREE.PMREMGenerator;
  private env: THREE.WebGLRenderTarget | null = null;
  private envKey = '';
  private rain: THREE.LineSegments;
  private drops: Float32Array;
  readonly fog = new THREE.Fog(0xffffff, 100, 1000);
  private static DROPS = 1400;

  constructor(private scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    scene.fog = this.fog;
    scene.add(this.sun, this.sun.target, this.hemi);
    this.sun.shadow.camera.near = 10; this.sun.shadow.camera.far = 500;
    const r = 48, sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -r; sc.right = sc.top = r;
    this.sun.shadow.normalBias = 0.06; this.sun.shadow.bias = -0.0006;
    const dome = (env: boolean) => new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, defines: env ? { ENV: 1 } : {}, uniforms: this.look,
      vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*vec4(mat3(modelViewMatrix)*position,1.); }',
      fragmentShader: SKY_SHADER,
    }));
    this.dome = dome(false);
    this.dome.renderOrder = -10; this.dome.frustumCulled = false;
    this.mirror.add(dome(true));
    this.ripples = rippleNormals();
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x16333a, roughness: 0.07, metalness: 0.05, normalMap: this.ripples, normalScale: new THREE.Vector2(0.22, 0.22), transparent: true, opacity: 0.93 }));
    this.drops = new Float32Array(Sky.DROPS * 6);
    for (let i = 0; i < Sky.DROPS; i++) {
      const o = i * 6;
      this.drops[o] = (Math.random() - 0.5) * 50; this.drops[o + 1] = Math.random() * 24; this.drops[o + 2] = (Math.random() - 0.5) * 50;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.drops, 3));
    this.rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xc8d6e0, transparent: true, opacity: 0.35, fog: false }));
    this.rain.frustumCulled = false;
    scene.add(this.dome, this.water, this.rain);
  }

  configure(viewDistance: number, shadowSize: number) {
    this.fog.near = viewDistance * 0.12; this.fog.far = viewDistance * 0.98;
    this.water.scale.setScalar(viewDistance * 2.4);
    this.sun.castShadow = shadowSize > 0;
    this.sun.shadow.mapSize.set(shadowSize || 1, shadowSize || 1);
    this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;
  }

  update(dt: number, focus: THREE.Vector3, camera: THREE.Vector3, vel: { x: number; z: number }) {
    const a = ((this.time - 6) / 12) * Math.PI, e = Math.sin(a);
    const dir = new THREE.Vector3(Math.cos(a) * 0.85, e, 0.45).normalize();
    const day = smoothstep(0.02, 0.35, e), dark = smoothstep(0.06, -0.16, e), w = this.wet;
    this.night = dark;
    const u = this.look;
    for (const [i, key] of (['top', 'low'] as const).entries()) {
      const c = u[key].value as THREE.Color;
      c.copy(SKY.dusk[i]).lerp(SKY.day[i], day).lerp(SKY.night[i], dark);
      c.lerp(SKY.rain[i].clone().multiplyScalar(lerp(1, 0.1, dark)), w * 0.85);
    }
    u.sun.value.copy(dir); u.time.value += dt * 1.5; u.cover.value = lerp(0.5, 0.18, w); u.stars.value = dark * (1 - w); u.clear.value = 1 - w * 0.95;
    u.glow.value.set(0xffb070).lerp(C(0xfff4dc), day).multiplyScalar(1 - dark);
    this.fog.color.copy(u.low.value).lerp(u.top.value, 0.12);
    weatherUniforms.time.value += dt; weatherUniforms.wet.value = w;

    const moon = e < -0.03, L = moon ? dir.clone().negate() : dir;
    L.y = Math.max(L.y, 0.12);
    this.sun.position.copy(focus).addScaledVector(L.normalize(), 220);
    this.sun.target.position.copy(focus);
    this.sun.color.set(moon ? 0x8fa8d8 : 0xffa868).lerp(C(moon ? 0x8fa8d8 : 0xfff3e0), day);
    this.sun.intensity = (moon ? 0.7 * smoothstep(-0.03, -0.2, e) : 4.4 * smoothstep(-0.03, 0.25, e)) * (1 - w * 0.75);
    this.hemi.color.copy(u.low.value).lerp(C(0xffffff), 0.35);
    this.hemi.intensity = lerp(0.25, 0.5, dark);
    this.scene.environmentIntensity = lerp(1.15, 1.6, dark);
    // Reflections and sky light come from the sky itself, refreshed as it changes.
    const key = `${Math.round(this.time * 12)} ${Math.round(w * 10)}`;
    if (key !== this.envKey) {
      this.envKey = key;
      const next = this.pmrem.fromScene(this.mirror, 0, 0.1, 10);
      this.scene.environment = next.texture; this.env?.dispose(); this.env = next;
    }

    this.water.position.set(camera.x, 0, camera.z);
    // Keep the ripples still in the world while the sheet of water follows the camera.
    const S = this.water.scale.x / 9, drift = u.time.value * 0.012;
    this.ripples.repeat.set(S, S); this.ripples.offset.set((camera.x + this.shifted.x) / 9 - S / 2 + drift, -(camera.z + this.shifted.z) / 9 - S / 2 + drift * 0.6);

    this.rain.visible = w > 0.05;
    if (this.rain.visible) {
      (this.rain.material as THREE.LineBasicMaterial).opacity = 0.4 * w;
      this.rain.position.set(camera.x, camera.y - 10, camera.z);
      const d = this.drops, wrap = (v: number, r: number) => v - Math.floor((v + r) / (2 * r)) * 2 * r;
      for (let o = 0; o < d.length; o += 6) {
        d[o] = wrap(d[o] - vel.x * dt, 25); d[o + 2] = wrap(d[o + 2] - vel.z * dt, 25);
        d[o + 1] -= 24 * dt; if (d[o + 1] < 0) d[o + 1] += 24;
        d[o + 3] = d[o] + clamp(vel.x, -40, 40) * 0.022; d[o + 4] = d[o + 1] + 0.6; d[o + 5] = d[o + 2] + clamp(vel.z, -40, 40) * 0.022;
      }
      this.rain.geometry.attributes.position.needsUpdate = true;
    }
  }
}

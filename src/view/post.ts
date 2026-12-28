import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/** Camera-like finishing: light bleeding from lamps and the sun, with smoothed edges. */
export class Post {
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {}

  configure(on: boolean) {
    this.composer?.dispose(); this.composer = null;
    if (!on) return;
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const c = (this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 })));
    c.setPixelRatio(1); c.setSize(size.x, size.y);
    c.addPass(new RenderPass(this.scene, this.camera));
    c.addPass((this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.12, 0.55, 1.1)));
    c.addPass(new OutputPass());
  }

  render(night: number) {
    if (!this.composer) { this.renderer.render(this.scene, this.camera); return; }
    this.bloom!.strength = 0.1 + night * 0.28;
    this.composer.render();
  }
}

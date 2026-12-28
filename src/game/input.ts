import type { Controls } from '../sim/car';
import { clamp } from '../world/noise';

export type Action = 'camera' | 'reset' | 'map' | 'pause' | 'lights' | 'confirm' | 'gearUp' | 'gearDown';
const KEYS: Record<string, Action> = {
  KeyC: 'camera', KeyR: 'reset', KeyM: 'map', Escape: 'pause', KeyP: 'pause', KeyL: 'lights', KeyE: 'gearUp', KeyQ: 'gearDown', Enter: 'confirm',
};
const PAD: Record<number, Action> = { 3: 'camera', 2: 'reset', 8: 'map', 9: 'pause', 12: 'lights', 0: 'confirm', 5: 'gearUp', 4: 'gearDown' };

/** Keyboard and gamepad, combined into one set of car controls. */
export class Input {
  private down = new Set<string>();
  private padDown = new Set<number>();
  private steer = 0;
  constructor(private act: (a: Action) => void) {
    addEventListener('keydown', (e) => {
      const el = e.target as HTMLElement;
      if (el.matches?.('input, select') && e.code !== 'Escape') return;
      if (el.matches?.('button') && (e.code === 'Enter' || e.code === 'Space')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
      if (!e.repeat && KEYS[e.code]) this.act(KEYS[e.code]);
      this.down.add(e.code);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }

  update(dt: number, speed: number, out: Controls) {
    const k = (...c: string[]) => (c.some((q) => this.down.has(q)) ? 1 : 0);
    const want = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft');
    // Keys are on/off, so ease the wheel; slower at speed for stability.
    const rate = (want === 0 || want * this.steer < 0 ? 8 : 4.4) / (1 + Math.abs(speed) / 60);
    this.steer += clamp(want - this.steer, -rate * dt, rate * dt);
    out.steer = this.steer;
    out.throttle = k('KeyW', 'ArrowUp'); out.brake = k('KeyS', 'ArrowDown'); out.handbrake = !!k('Space'); out.clutch = k('ShiftLeft', 'ShiftRight');

    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    if (!pad) return;
    const x = pad.axes[0], dz = 0.1;
    if (Math.abs(x) > dz) out.steer = Math.sign(x) * ((Math.abs(x) - dz) / (1 - dz)) ** 1.6;
    out.throttle = Math.max(out.throttle, pad.buttons[7].value);
    out.brake = Math.max(out.brake, pad.buttons[6].value);
    out.clutch = Math.max(out.clutch ?? 0, clamp(pad.axes[3] * 1.3 - 0.2, 0, 1)); // right stick pulled down
    out.handbrake ||= pad.buttons[1].pressed;
  }

  /** Call every frame, including while paused. */
  pollButtons() {
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    pad?.buttons.forEach((b, i) => {
      if (b.pressed && !this.padDown.has(i) && PAD[i]) this.act(PAD[i]);
      b.pressed ? this.padDown.add(i) : this.padDown.delete(i);
    });
  }
}

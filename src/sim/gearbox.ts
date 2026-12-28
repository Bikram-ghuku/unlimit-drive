import { clamp, lerp } from '../world/noise';

/** automatic: no gear input. manual: you shift, the clutch works itself. clutch: you do both. */
export type Transmission = 'automatic' | 'manual' | 'clutch';
export type ShiftResult = 'ok' | 'clutch' | 'too fast' | 'none';

/** Reverse, neutral, then six forward gears. */
const RATIOS = [-3.3, 0, 3.4, 2.15, 1.55, 1.18, 0.94, 0.78], FINAL = 3.6;
const RPM = 9.5493; // rad/s to rpm
export const IDLE = 900, REDLINE = 7000, LIMIT = 7400;
const PEAK_TORQUE = 475, CLUTCH_TORQUE = 620, INERTIA = 0.28;
/** With a clutch pedal: the engine dies below STALL rpm, and pulls poorly until PULLS rpm. Raise either for more stalls. */
const STALL = 700, PULLS = 2600;
/** Staying under LUG rpm in second or higher for LUG_TIME seconds also kills it. */
const LUG = 1050, LUG_TIME = 0.8;

/** Full-throttle torque in Nm. */
export function engineTorque(rpm: number) {
  if (rpm >= LIMIT) return 0;
  const r = rpm / 1000;
  return PEAK_TORQUE * clamp(rpm < 4500 ? 0.55 + 0.45 * Math.sin((clamp(r, 0, 4.5) / 4.5) * Math.PI / 2) : 1 - 0.13 * ((r - 4.5) / 2.9) ** 2, 0, 1);
}

/** Nm the engine takes to turn over with the throttle shut. Raise it for stronger engine braking. */
export const engineDrag = (rpm: number) => 60 + rpm * 0.034;

/** Engine, clutch and gears for the two hand-shifted modes. */
export class Gearbox {
  /** -1 reverse, 0 neutral, 1 to 6. */
  gear = 0;
  rpm = IDLE;
  stalled = false;
  /** Clutch pedal: 1 is fully pressed, 0 fully released. */
  pedal = 0;
  private shifting = 0;
  private lugging = 0;
  /** The engine is struggling and about to stall. */
  get labouring() { return this.lugging > 0.15 && !this.stalled; }

  ratio(gear = this.gear) { return RATIOS[gear + 1] * FINAL; }

  /** Engine speed the wheels would force in a gear. */
  wheelRpm(speed: number, radius: number, gear = this.gear) { return (speed / radius) * this.ratio(gear) * RPM; }

  shift(dir: 1 | -1, mode: Transmission, speed: number, radius: number): ShiftResult {
    const to = this.gear + dir;
    if (to < -1 || to > 6) return 'none';
    // Neutral can always be selected; anything else needs the pedal down.
    if (mode === 'clutch' && to !== 0 && this.pedal < 0.6) return 'clutch';
    const r = this.wheelRpm(speed, radius, to);
    if (r > LIMIT + 500 || (to === 1 && speed < -3) || (to === -1 && speed > 2)) return 'too fast';
    this.gear = to;
    this.shifting = 0.18;
    return 'ok';
  }

  reset(mode: Transmission) {
    this.gear = mode === 'clutch' ? 0 : 1;
    this.rpm = IDLE; this.stalled = false; this.pedal = 0; this.shifting = 0; this.lugging = 0;
  }

  /** Advances the engine and returns the force pushing the car forwards, in newtons. */
  update(dt: number, mode: Transmission, throttle: number, clutch: number, speed: number, radius: number, loaded: boolean): number {
    // The foot goes down quickly and comes up over about a third of a second.
    this.pedal += clamp(clutch - this.pedal, -3 * dt, 12 * dt);
    this.shifting = Math.max(0, this.shifting - dt);
    const ratio = this.ratio(), target = this.wheelRpm(speed, radius);
    if (mode === 'manual' && this.shifting > 0) { // automatic clutch: match the revs to the new gear
      this.rpm += (clamp(target, IDLE, LIMIT) - this.rpm) * 0.3;
      return 0;
    }

    let grip = 1 - this.pedal;
    if (mode === 'manual') grip = target > 1500 ? 1 : clamp((this.rpm - 950) / 2200, 0, 1);
    if (!ratio || !loaded) grip = 0;

    if (this.stalled) {
      if (grip < 0.4 && throttle > 0.1) { this.stalled = false; this.rpm = IDLE; }
      else { this.rpm = 0; return !grip || Math.abs(speed) < 0.3 ? 0 : -Math.sign(speed) * grip * 1500; }
    }
    const idle = clamp((IDLE - this.rpm) * 0.8, 0, mode === 'clutch' ? 50 : 130), drag = engineDrag(this.rpm) * (1 - throttle);
    const pull = mode === 'clutch' ? lerp(0.1, 1, clamp((this.rpm - STALL) / (PULLS - STALL), 0, 1)) : 1;
    const drive = engineTorque(this.rpm) * pull * throttle + idle - (this.rpm > IDLE ? drag : 0);
    // Torque that would bring engine and wheels to the same speed this step, limited by clutch grip.
    const match = ((this.rpm - target) / RPM) * (INERTIA / dt) + drive;
    const through = clamp(match, -CLUTCH_TORQUE * grip, CLUTCH_TORQUE * grip);
    this.rpm = clamp(this.rpm + ((drive - through) / INERTIA) * dt * RPM, 0, LIMIT + 900);
    this.lugging = mode === 'clutch' && grip > 0.5 && this.gear > 1 && this.rpm < LUG ? this.lugging + dt : 0;
    if (mode === 'clutch' && grip > 0.05 && (this.rpm < STALL || this.lugging > LUG_TIME)) { this.stalled = true; this.rpm = 0; this.lugging = 0; }
    return (through * ratio) / radius;
  }
}

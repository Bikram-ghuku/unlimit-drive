import { clamp } from '../world/noise';
import { type Car, WHEELBASE } from './car';
import type { Path } from './path';
import { laneOf, ROADS } from '../world/roads';

export interface Skill { grip: number; top: number; decel: number; throttle: number }
export const SKILLS: Record<'easy' | 'medium' | 'hard', Skill> = {
  easy: { grip: 0.55, top: 36, decel: 4.5, throttle: 0.7 },
  medium: { grip: 0.75, top: 47, decel: 6, throttle: 0.88 },
  hard: { grip: 0.95, top: 62, decel: 7.5, throttle: 1 },
};
export const TRAFFIC: Skill = { grip: 0.3, top: 32, decel: 3, throttle: 0.45 };

/** Drives a car along a path using the same controls a player has. */
export class Driver {
  private v: Float64Array;
  private offset: number;
  private still = 0;
  /** Set for ordinary traffic: which lane it takes on a highway. */
  traffic: 'inner' | 'outer' | null = null;
  /** Time spent unable to move; the owner decides when to reset. */
  get stuckFor() { return this.still; }

  constructor(readonly car: Car, readonly path: Path, public s: number, skill: Skill,
    /** Preferred distance to the right of the path's centre. */
    private lane = 0, private maxThrottle = skill.throttle) {
    this.v = path.speeds(skill.grip, skill.top, skill.decel);
    this.offset = lane;
  }

  /** Puts the car back on the path at `s`, in its own lane, with a fresh stuck timer. */
  reset(s: number) {
    const p = this.path.at(s);
    this.s = s; this.still = 0; this.offset = this.lane;
    this.car.place(p.x - p.tz * this.lane, p.z + p.tx * this.lane, Math.atan2(p.tx, p.tz), 5);
  }

  private ahead(others: Iterable<Car>) {
    const { pose, speed } = this.car, h = this.car.heading, fx = Math.sin(h), fz = Math.cos(h);
    let near: { gap: number; side: number; speed: number } | null = null;
    const look = 9 + Math.max(speed, 0) * 1.1;
    for (const o of others) {
      if (o === this.car) continue;
      const dx = o.pose.x - pose.x, dz = o.pose.z - pose.z;
      const gap = dx * fx + dz * fz, side = -dx * fz + dz * fx; // side > 0: other car is to the right
      if (gap > 0 && gap < look && Math.abs(side) < 2.6 && (!near || gap < near.gap)) {
        near = { gap, side, speed: o.speed * Math.cos(o.heading - h) };
      }
    }
    return near;
  }

  update(dt: number, wet: number, others: Iterable<Car>, overtake: boolean) {
    const { car, path } = this, c = car.controls;
    const pr = path.project(car.pose.x, car.pose.z, this.s);
    this.s = pr.s;
    let want = this.v[path.idx(Math.round((this.s + car.speed * 0.15) / path.ds))] * (1 - wet * 0.18);

    const half = path.w[path.idx(Math.round(this.s / path.ds))], room = Math.max(1.6, half - 1.8);
    let lane = clamp(this.lane, -room, room);
    if (this.traffic) { // keep right, at the speed that suits this kind of road
      lane = laneOf(half, this.traffic === 'inner');
      const kind = half > 7 ? 'highway' : half >= 5 ? 'main' : half > 3.3 ? 'country' : 'track';
      want = Math.min(want, ROADS[kind].limit * (this.traffic === 'inner' ? 1.12 : 1));
    }
    const block = this.ahead(others);
    if (block) {
      if (overtake) {
        lane = clamp(this.offset + (block.side > 0 ? -3 : 3), -room, room);
        if (block.gap < 7) want = Math.min(want, block.speed + 1);
      } else want = Math.min(want, Math.max(0, block.speed + (block.gap - 9) * 0.6));
    }
    this.offset += clamp(lane - this.offset, -2.5 * dt, 2.5 * dt);

    const reach = 5 + Math.max(car.speed, 0) * 0.42;
    const p = path.at(this.s + reach);
    const gx = p.x - p.tz * this.offset - car.pose.x, gz = p.z + p.tx * this.offset - car.pose.z;
    let err = Math.atan2(gx, gz) - car.heading;
    err = Math.atan2(Math.sin(err), Math.cos(err)); // positive = target to the left
    const angle = Math.atan((2 * WHEELBASE * Math.sin(err)) / Math.max(Math.hypot(gx, gz), 3));
    c.steer = clamp((-angle * 1.15) / car.maxSteer, -1, 1);
    c.handbrake = false;

    if (Math.abs(err) > 1.4) want = Math.min(want, 6);
    const dv = want - car.speed;
    c.throttle = dv > 0 ? clamp(dv * 0.5, 0.05, this.maxThrottle) : 0;
    c.brake = dv < -0.8 && car.speed > 1.5 ? clamp(-dv * 0.22, 0, 1) : 0;
    this.still = want > 3 && Math.abs(car.speed) < 0.8 ? this.still + dt : 0;
  }
}

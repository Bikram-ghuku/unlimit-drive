import { beforeAll, describe, expect, it } from 'vitest';
import { Terrain } from '../src/world/terrain';
import { DT, Physics } from '../src/sim/physics';
import { Car } from '../src/sim/car';
import { type Transmission } from '../src/sim/gearbox';

beforeAll(() => Physics.init());

/** A flat, roadless world. */
function flat(mode: Transmission) {
  const t = new Terrain(1) as any;
  t.height = () => 10;
  t.roads.nearest = () => ({ dist: road ? 0 : 40, y: 10, s: 100, edge: null });
  let road = true;
  const heights = new Float32Array(65 * 65).fill(10);
  const phys = new Physics((cx, cz, done) => done({ heights, scenery: {} }));
  const car = new Car(phys, t, 128, 60, 0);
  car.engineBraking = true; car.setTransmission(mode);
  const run = (secs: number, each?: () => void) => {
    for (let s = 0; s < secs; s += DT) { phys.keepGround([car.pose]); each?.(); car.update(0); phys.step(); car.sync(); }
  };
  run(0.5);
  return { car, run, c: car.controls, grass: () => { road = false; } };
}
const up = (car: Car) => 1 - 2 * (car.pose.qx ** 2 + car.pose.qz ** 2);

describe('gears and clutch', () => {
  it('manual: sits still at idle, pulls through the gears, and is near the automatic', () => {
    const m = flat('manual'), a = flat('automatic');
    m.run(1); expect(Math.abs(m.car.speed)).toBeLessThan(0.3);
    m.c.throttle = a.c.throttle = 1;
    m.run(8, () => { if (m.car.rpm > 6800) m.car.shift(1); }); a.run(8);
    console.log('8s: manual', m.car.speed.toFixed(1), 'gear', m.car.gear, 'auto', a.car.speed.toFixed(1));
    expect(m.car.gear).toBeGreaterThan(2);
    expect(m.car.speed / a.car.speed).toBeGreaterThan(0.85);
  });
  it('manual: first gear runs into the limiter; a high gear pulls weakly', () => {
    const a = flat('manual'), b = flat('manual');
    a.c.throttle = 1; a.run(8); expect(a.car.speed).toBeLessThan(24);
    for (let i = 0; i < 4; i++) b.car.shift(1);
    b.c.throttle = 1; b.run(3); a.car.place(128, 60, 0); a.run(3);
    expect(b.car.speed).toBeLessThan(a.car.speed * 0.7);
  });
  it('manual: refuses a downshift that would over-rev, and reverses in R', () => {
    const { car, run, c } = flat('manual');
    c.throttle = 1; run(8, () => { if (car.rpm > 6800) car.shift(1); });
    let r = 'ok'; for (let i = 0; i < 5 && r === 'ok'; i++) r = car.shift(-1);
    expect(r).toBe('too fast');
    const d = flat('manual'); d.car.shift(-1); d.car.shift(-1); expect(d.car.gear < 0 || d.car.gearbox.gear === -1).toBe(true);
    d.c.throttle = 1; d.run(2); expect(d.car.speed).toBeLessThan(-3);
  });
  it('clutch: stalls without enough revs, when stopping in gear, and when lugging a high gear', () => {
    const start = (gear: number, rev: number) => {
      const { car, run, c } = flat('clutch');
      c.clutch = 1; run(0.3); car.gearbox.gear = gear; c.throttle = rev ? 1 : 0; run(rev); c.throttle = 1; c.clutch = 0; run(2.5);
      return car.gearbox.stalled;
    };
    expect(start(1, 0)).toBe(true); expect(start(2, 0)).toBe(true); expect(start(4, 0.3)).toBe(true);
    expect(start(1, 0.4)).toBe(false); expect(start(2, 0.6)).toBe(false);
    const rolling = (gear: number, v: number, set: Partial<Car['controls']>, secs = 2) => {
      const { car, run, c } = flat('clutch');
      car.body.setLinvel({ x: 0, y: 0, z: v }, true); car.sync();
      car.gearbox.gear = gear; car.gearbox.rpm = car.gearbox.wheelRpm(v, 0.34);
      Object.assign(c, set); run(secs); return car.gearbox.stalled;
    };
    expect(rolling(2, 8, { brake: 1 })).toBe(true); // braked to a stop without the clutch
    expect(rolling(2, 8, { brake: 1, clutch: 1 })).toBe(false);
    expect(rolling(6, 10, { throttle: 1 })).toBe(true);
    expect(rolling(3, 14, { throttle: 1 })).toBe(false);
    expect(rolling(1, 4, {}, 6)).toBe(false); // creeping in first is fine
  });
  it('clutch: needs the pedal to shift, stalls when dropped at idle, restarts, and launches', () => {
    const { car, run, c } = flat('clutch');
    expect(car.gearbox.gear).toBe(0);
    expect(car.shift(1)).toBe('clutch');
    c.clutch = 1; run(0.3); expect(car.shift(1)).toBe('ok'); run(0.5);
    expect(Math.abs(car.speed)).toBeLessThan(0.3);
    c.clutch = 0; run(1); expect(car.gearbox.stalled).toBe(true);
    c.clutch = 1; c.throttle = 1; run(0.6); expect(car.gearbox.stalled).toBe(false); expect(car.rpm).toBeGreaterThan(3000);
    c.clutch = 0; run(2.5); console.log('clutch launch', car.speed.toFixed(1), car.rpm.toFixed(0));
    expect(car.gearbox.stalled).toBe(false); expect(car.speed).toBeGreaterThan(10);
    c.clutch = 1; c.throttle = 0.3; run(0.2); expect(car.shift(1)).toBe('ok'); c.clutch = 0; c.throttle = 1; run(2);
    expect(car.speed).toBeGreaterThan(18);
  });
});

/** Radius of a full-lock turn held at a steady speed, in metres. */
function radius(kmh: number, grass = false) {
  const j = flat('automatic'), v = kmh / 3.6; if (grass) j.grass();
  j.car.body.setLinvel({ x: 0, y: 0, z: v }, true); j.c.steer = 1;
  const hold = () => { j.c.throttle = Math.min(1, Math.max(0, (v - j.car.speed) * 0.5)); };
  j.run(1.2, hold);
  let yaw = 0, dist = 0, last = j.car.heading, low = 1, spin = 0;
  j.run(2.5, () => {
    hold(); const d = j.car.heading - last; last = j.car.heading;
    yaw += Math.atan2(Math.sin(d), Math.cos(d)); const q = j.car.body.linvel(); dist += Math.hypot(q.x, q.z) * DT;
    low = Math.min(low, up(j.car)); spin = Math.max(spin, Math.abs(Math.atan2(Math.sin(j.car.heading - Math.atan2(q.x, q.z)), Math.cos(j.car.heading - Math.atan2(q.x, q.z)))));
  });
  console.log(`${kmh} km/h${grass ? ' grass' : ''}: radius ${Math.abs(dist / yaw).toFixed(1)} m, drift angle ${(spin * 57.3).toFixed(0)} deg, held ${(j.car.speed * 3.6).toFixed(0)} km/h`);
  expect(low).toBeGreaterThan(0.9);
  return Math.abs(dist / yaw);
}

describe('staying on the wheels', () => {
  it('does not roll when thrown sideways, on grass or road', () => {
    for (const onGrass of [true, false]) {
      const j = flat('automatic'); if (onGrass) j.grass();
      j.car.body.setLinvel({ x: 25, y: 0, z: 10 }, true); let low = 1;
      j.run(3, () => { low = Math.min(low, up(j.car)); });
      expect(low).toBeGreaterThan(0.8);
    }
  });
  it('levels itself after being thrown into the air spinning', () => {
    const { car, run } = flat('automatic');
    car.body.setLinvel({ x: 3, y: 8, z: 25 }, true); car.body.setAngvel({ x: 2, y: 0, z: 4 }, true); run(3);
    expect(up(car)).toBeGreaterThan(0.97); expect(car.grounded).toBe(4);
  });
  it.each([['roof', 1, 0], ['left side', 0.7071, 0.7071], ['right side', -0.7071, 0.7071]])('gets off its %s by itself', (_n, z, w) => {
    const { car, run } = flat('automatic');
    car.body.setRotation({ x: 0, y: 0, z, w }, true); run(2.5);
    expect(up(car)).toBeGreaterThan(0.97); expect(car.grounded).toBe(4);
  });
});

describe('slowing down', () => {
  /** Speed lost in one second from 25 m/s. */
  const lost = (mode: Transmission, gear: number, set: Partial<Car['controls']> = {}, shifts = 0) => {
    const { car, run, c } = flat(mode);
    car.body.setLinvel({ x: 0, y: 0, z: 25 }, true); car.sync();
    if (mode !== 'automatic') { car.gearbox.gear = gear; car.gearbox.rpm = car.gearbox.wheelRpm(25, 0.34); }
    run(0.6); // settle into gear at a steady speed
    car.body.setLinvel({ x: 0, y: 0, z: 25 }, true); car.sync();
    for (let i = 0; i < shifts; i++) car.shift(-1);
    Object.assign(c, set); run(0.2); const v = car.speed; run(1);
    return v - car.speed;
  };
  it('brakes on the engine, harder in lower gears', () => {
    for (const mode of ['manual', 'clutch'] as const) {
      const by = [2, 3, 4, 5, 6].map((g) => lost(mode, g)), n = lost(mode, 0);
      console.log(mode, 'gears 2-6:', by.map((v) => v.toFixed(1)).join(' '), 'neutral', n.toFixed(1));
      for (let i = 1; i < by.length; i++) expect(by[i]).toBeLessThan(by[i - 1]);
      expect(by[0]).toBeGreaterThan(3.2); expect(by[4]).toBeGreaterThan(n);
    }
    expect(lost('clutch', 2, { clutch: 1 })).toBeLessThan(1); // pedal down disconnects the engine
  });
  it('automatic: holding a lower gear slows the car more', () => {
    const plain = lost('automatic', 0), held = lost('automatic', 0, {}, 1);
    console.log('automatic', plain.toFixed(1), 'held', held.toFixed(1));
    expect(held).toBeGreaterThan(plain * 1.25);
  });
  it('brakes and handbrake work in gear in every mode', () => {
    const base = lost('automatic', 0, { brake: 1 }), hand = lost('automatic', 0, { handbrake: true });
    for (const mode of ['manual', 'clutch'] as const) for (const g of [0, 2, 4]) {
      const b = lost(mode, g, { brake: 1 }), h = lost(mode, g, { handbrake: true });
      expect(b, `${mode} ${g} brake`).toBeGreaterThan(base * 0.9);
      expect(h, `${mode} ${g} handbrake`).toBeGreaterThan(hand * 0.75);
    }
  });
});

describe('turning circle', () => {
  it('turns tightly at low speed and stays controllable at high speed', () => {
    const r = [12, 30, 50, 70, 100, 150].map((k) => radius(k));
    radius(50, true);
    expect(r[0]).toBeLessThan(4);
    for (let i = 1; i < r.length; i++) expect(r[i]).toBeGreaterThan(r[i - 1] * 0.9);
  });
});

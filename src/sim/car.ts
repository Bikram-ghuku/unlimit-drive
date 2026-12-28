import { clamp } from '../world/noise';
import { reach, ROAD_HALF, WATER } from './surface';
import { DT, type Physics, RAPIER } from './physics';
import type { Terrain } from '../world/terrain';
import { engineDrag, Gearbox, IDLE, LIMIT, type ShiftResult, type Transmission } from './gearbox';

export interface Controls { throttle: number; brake: number; steer: number; handbrake: boolean; clutch?: number }
export interface Pose { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number }

export const WHEELS = [
  { x: 0.82, z: 1.32, front: true }, { x: -0.82, z: 1.32, front: true },
  { x: 0.82, z: -1.3, front: false }, { x: -0.82, z: -1.3, front: false },
];
export const WHEEL_R = 0.34, WHEEL_Y = 0.0, REST = 0.32, WHEELBASE = 2.62;
const MASS = 1250, POWER = 265000, MAX_FORCE = 10500, DRAG = 0.75, BRAKE = 15000;
/** Share of a tank used per second idling, per metre rolled, and per second at full power. About 18 km cruising, 9 km flat out. */
const BURN = { idle: 0.0002, metre: 0.00004, power: 0.004 };
const RATIOS = [3.4, 2.15, 1.55, 1.18, 0.94, 0.78];

export class Car {
  readonly body: RAPIER.RigidBody;
  private ctrl: RAPIER.DynamicRayCastVehicleController;
  readonly controls: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  prev: Pose; pose: Pose;
  /** Forward speed in m/s, negative in reverse. */
  speed = 0;
  steerAngle = 0;
  /** 1 is a full tank. Only cars with `usesFuel` burn it. */
  fuel = 1; usesFuel = false;
  /** 0..1, how hard the tyres are sliding. */
  slip = 0;
  onRoad = true;
  roadDist = 0;
  grounded = 0;
  /** -1 reverse, 0 neutral, 1 to 6. */
  gear = 1; rpm = 900;
  transmission: Transmission = 'automatic';
  readonly gearbox = new Gearbox();
  /** Held on the start line: brakes on, clutch open, engine free to rev. */
  hold = false;
  /** The player's automatic uses engine braking; AI cars are tuned without it. */
  engineBraking = false;
  /** Highest gear the automatic may use; lowered to hold a gear for engine braking. */
  gearCap = 6;
  braking = false;
  private upsideDown = 0;
  private wheelSpin = 0;
  readonly wheelLen = [REST, REST, REST, REST];
  /** Set for one step when the car needs putting back (in deep water). */
  stuck = false;

  constructor(private phys: Physics, private terrain: Terrain, x: number, z: number, heading = 0) {
    const desc = RAPIER.RigidBodyDesc.dynamic().setAngularDamping(0.9).setCanSleep(false).setCcdEnabled(true)
      .setAdditionalMassProperties(MASS, { x: 0, y: -0.25, z: 0.05 }, { x: 1900, y: 2000, z: 620 }, { x: 0, y: 0, z: 0, w: 1 });
    this.body = phys.addBody(desc);
    phys.world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(0.78, 0.2, 2.0, 0.1).setTranslation(0, 0.18, 0).setDensity(0).setFriction(0.25).setRestitution(0.1), this.body);
    phys.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.62, 0.22, 0.95).setTranslation(0, 0.7, -0.2).setDensity(0).setFriction(0.3), this.body);
    this.ctrl = phys.world.createVehicleController(this.body);
    this.ctrl.indexUpAxis = 1;
    this.ctrl.setIndexForwardAxis = 2;
    WHEELS.forEach((w, i) => {
      this.ctrl.addWheel({ x: w.x, y: WHEEL_Y + 0.12, z: w.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, REST, WHEEL_R);
      this.ctrl.setWheelSuspensionStiffness(i, 42);
      this.ctrl.setWheelSuspensionCompression(i, 3.4);
      this.ctrl.setWheelSuspensionRelaxation(i, 4.6);
      this.ctrl.setWheelMaxSuspensionTravel(i, 0.26);
      this.ctrl.setWheelMaxSuspensionForce(i, 40000);
    });
    this.pose = this.prev = { x, y: 0, z, qx: 0, qy: 0, qz: 0, qw: 1 };
    this.place(x, z, heading);
  }

  get heading() {
    const { qx, qy, qz, qw } = this.pose;
    return Math.atan2(2 * (qx * qz + qw * qy), 1 - 2 * (qx * qx + qy * qy));
  }

  /** Puts the car down at rest. Heading 0 faces +z; positive turns towards +x. */
  place(x: number, z: number, heading: number, speed = 0) {
    const o = this.phys.origin, y = Math.max(this.terrain.height(x, z), 0) + 0.65;
    const qy = Math.sin(heading / 2), qw = Math.cos(heading / 2);
    this.body.setTranslation({ x: x - o.x, y, z: z - o.z }, true);
    this.body.setRotation({ x: 0, y: qy, z: 0, w: qw }, true);
    this.body.setLinvel({ x: Math.sin(heading) * speed, y: 0, z: Math.cos(heading) * speed }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.pose = this.prev = { x, y, z, qx: 0, qy, qz: 0, qw };
    this.speed = speed; this.upsideDown = 0; this.stuck = false; this.steerAngle = 0; this.gearCap = 6;
    this.gearbox.reset(this.transmission);
    if (this.transmission !== 'automatic') { this.gear = this.gearbox.gear; this.rpm = this.gearbox.rpm; }
  }

  setTransmission(t: Transmission) {
    if (t === this.transmission) return;
    this.transmission = t;
    this.gearbox.reset(t);
    // Changing mode on the move picks a gear that suits the speed.
    if (t !== 'automatic' && this.speed > 3) {
      let g = 1;
      while (g < 6 && this.gearbox.wheelRpm(this.speed, WHEEL_R, g) > 5500) g++;
      this.gearbox.gear = g; this.gearbox.rpm = this.gearbox.wheelRpm(this.speed, WHEEL_R, g);
    }
  }
  shift(dir: 1 | -1): ShiftResult {
    if (this.transmission !== 'automatic') return this.gearbox.shift(dir, this.transmission, this.speed, WHEEL_R);
    const to = this.gear + dir;
    if (this.gear < 1 || to < 1 || to > 6) return 'none';
    if (dir < 0 && this.gearbox.wheelRpm(this.speed, WHEEL_R, to) > LIMIT) return 'too fast';
    this.gearCap = to;
    if (dir < 0) this.gear = to;
    return 'ok';
  }

  /** Largest useful steering angle at the current speed. */
  get maxSteer() {
    const v = Math.max(Math.abs(this.speed), 1);
    return Math.min(0.8, (WHEELBASE * 22) / (v * v) + 0.03);
  }

  /** Applies controls for the coming physics step. `wet` runs 0..1. */
  update(wet: number) {
    const c = this.controls, b = this.body;
    const ready = this.phys.hasGround(this.pose.x, this.pose.z);
    if (b.isEnabled() !== ready) b.setEnabled(ready); // hold still until the ground has loaded
    if (!ready) return;

    const road = this.terrain.roads.nearest(this.pose.x, this.pose.z, 40);
    this.roadDist = road.dist;
    this.onRoad = road.dist < (road.edge ? reach(road.edge, road.s, road.side) : ROAD_HALF) + 0.8;
    if (!this.onRoad && road.edge) { // paved area around a junction
      const e = road.edge, q = road.s < e.len / 2 ? 0 : e.n - 1;
      this.onRoad = Math.hypot(e.x[q] - this.pose.x, e.z[q] - this.pose.z) < this.terrain.roads.padR(e.i + (q && !e.d ? 1 : 0), e.j + (q && e.d ? 1 : 0));
    }
    const grip = (!this.onRoad ? 0.85 : road.edge?.kind === 'track' ? 1.05 : 1.35) * (1 - wet * (this.onRoad ? 0.28 : 0.35));

    const v = b.linvel(), av = Math.hypot(v.x, v.y, v.z), sp = this.speed;
    const target = -clamp(c.steer, -1, 1) * this.maxSteer;
    this.steerAngle += clamp(target - this.steerAngle, -3.4 * DT, 3.4 * DT);

    const gas = this.fuel > 0 ? c.throttle : 0;
    if (this.fuel <= 0) this.gearbox.stalled = true;
    let force = 0, brake = 0;
    const byHand = this.transmission !== 'automatic';
    if (byHand) {
      brake = c.brake;
      force = this.gearbox.update(DT, this.transmission, gas, this.hold ? 1 : c.clutch ?? 0, sp, WHEEL_R, this.grounded > 0 && !this.hold);
      this.gear = this.gearbox.gear; this.rpm = this.gearbox.rpm;
    } else if (c.throttle > 0) {
      if (sp < -1) brake = c.throttle;
      else force = gas * Math.min(MAX_FORCE, POWER / Math.max(sp, 1));
    }
    if (c.brake > 0 && !byHand) {
      if (sp > 1.2) brake = c.brake;
      else if (!c.throttle) force = sp > -13 && this.fuel > 0 ? -c.brake * 5000 : 0;
    }
    // The player's automatic slows on the engine too, more so when a low gear is held.
    if (!byHand && this.engineBraking && !c.throttle && !c.brake && sp > 2 && this.gear > 0) {
      force = -engineDrag(this.rpm) * this.gearbox.ratio(this.gear) / WHEEL_R * clamp((this.rpm - IDLE) / 800, 0, 1);
    }
    if (c.throttle > 0.05) this.gearCap = 6;
    // Hold on slopes, except with a clutch pedal, where that's the handbrake's job.
    const parked = this.hold || (Math.abs(force) < 60 && !brake && Math.abs(sp) < 1.2 && this.transmission !== 'clutch');
    this.braking = brake > 0 || c.handbrake;
    if (parked) brake = 0.5;
    const coast = !force && !brake && !byHand ? 350 : 60;
    this.grounded = 0;
    let worst = 0;
    for (let i = 0; i < 4; i++) {
      const w = WHEELS[i];
      this.ctrl.setWheelSteering(i, w.front ? this.steerAngle : 0);
      const hb = c.handbrake && !w.front;
      // Rapier ignores a wheel's brake while it has engine force, so combine the two here:
      // engine braking adds to the brakes, and drive only gets through if it beats them.
      let drive = force * (w.front ? 0.2 : 0.3), stop = brake * BRAKE * (w.front ? 0.3 : 0.2) + coast / 4 + (hb ? 3500 : 0);
      if (drive * sp < 0 && Math.abs(sp) > 0.5) { stop += Math.abs(drive); drive = 0; }
      else if (Math.abs(drive) > stop) { drive -= Math.sign(drive) * stop; stop = 0; }
      else { stop -= Math.abs(drive); drive = 0; }
      this.ctrl.setWheelEngineForce(i, drive);
      this.ctrl.setWheelBrake(i, stop * DT);
      this.ctrl.setWheelFrictionSlip(i, grip * (hb ? 0.55 : w.front ? 1.32 : 1.4));
      this.ctrl.setWheelSideFrictionStiffness(i, 1);
      if (this.ctrl.wheelIsInContact(i)) {
        this.grounded++;
        const f = Math.max(this.ctrl.wheelSuspensionForce(i) ?? 0, 1) * DT * grip;
        worst = Math.max(worst, Math.hypot(this.ctrl.wheelForwardImpulse(i) ?? 0, this.ctrl.wheelSideImpulse(i) ?? 0) / f);
      }
    }
    // Sideways motion of the body is the clearest sign of a slide.
    const h = this.heading, side = Math.abs(v.x * Math.cos(h) - v.z * Math.sin(h));
    const slide = this.grounded ? clamp((side - 1.2) / 5, 0, 1) + (worst > 0.97 && av > 4 ? 0.35 : 0) : 0;
    this.slip += (clamp(slide, 0, 1) - this.slip) * 0.2;

    b.resetForces(true); b.resetTorques(true);
    this.stayUpright();
    const rolling = this.onRoad ? 0 : 14 * Math.min(av, 40);
    const k = av > 0.1 ? -(DRAG * av * av + rolling) / av : 0;
    b.addForce({ x: v.x * k, y: v.y * k * 0.3 - (this.grounded ? 1.1 * av * av : 0), z: v.z * k }, true);

    // Water slows the car heavily; deep water asks for a reset.
    if (this.pose.y < WATER) {
      b.addForce({ x: -v.x * 1500, y: 6000, z: -v.z * 1500 }, true);
      if (this.pose.y < WATER - 0.9) this.stuck = true;
    }
    this.ctrl.updateVehicle(DT, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, (col) => col.parent() !== b);
    if (!byHand) this.drivetrain(gas);
    if (this.fuel <= 0) this.rpm = 0;
    else if (this.usesFuel) this.fuel = Math.max(0, this.fuel - DT * (BURN.idle + BURN.metre * Math.abs(sp) + BURN.power * clamp((Math.max(0, force * Math.sign(sp || 1)) * Math.abs(sp)) / POWER, 0, 1)));
  }

  /** Levels the car whenever wheels leave the ground, so bumps and crashes don't roll it over. */
  private stayUpright() {
    if (this.grounded >= 3) return;
    const q = this.body.rotation(), w = this.body.angvel();
    const ux = 2 * (q.x * q.y - q.w * q.z), uz = 2 * (q.y * q.z + q.w * q.x);
    this.body.addTorque({ x: -uz * 16000 - w.x * 3000, y: 0, z: ux * 16000 - w.z * 3000 }, true);
  }

  private drivetrain(throttle: number) {
    const s = Math.abs(this.speed), at = (g: number) => (s / WHEEL_R) * RATIOS[g - 1] * 3.6 * 9.55;
    if (this.speed < -0.5) this.gear = -1;
    else {
      if (this.gear < 1) this.gear = 1;
      if (this.engineBraking && throttle < 0.05) { // coasting: cruise in a high gear unless a low one is held
        if (at(this.gear) > 4200 && this.gear < this.gearCap) this.gear++;
        else if (this.gear > 1 && at(this.gear) < 1800) this.gear--;
      } else if (at(this.gear) > 7000 && this.gear < this.gearCap) this.gear++;
      else if (this.gear > 1 && at(this.gear - 1) < 5200) this.gear--;
    }
    const target = clamp(at(Math.max(1, this.gear)), 900 + throttle * (s < 6 ? 2200 : 0), 7400);
    this.rpm += (target - this.rpm) * 0.18;
  }

  /** Reads results back after the physics step. */
  sync() {
    const t = this.body.translation(), q = this.body.rotation(), v = this.body.linvel(), o = this.phys.origin;
    this.prev = this.pose;
    this.pose = { x: t.x + o.x, y: t.y, z: t.z + o.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w };
    const fx = 2 * (q.x * q.z + q.w * q.y), fy = 2 * (q.y * q.z - q.w * q.x), fz = 1 - 2 * (q.x * q.x + q.y * q.y);
    this.speed = v.x * fx + v.y * fy + v.z * fz;
    this.wheelSpin += (this.speed / WHEEL_R) * DT;
    for (let i = 0; i < 4; i++) this.wheelLen[i] = this.ctrl.wheelSuspensionLength(i) ?? REST;

    const up = 1 - 2 * (q.x * q.x + q.z * q.z);
    this.upsideDown = up < 0.45 && Math.hypot(v.x, v.y, v.z) < 4 ? this.upsideDown + DT : 0;
    if (this.upsideDown > 0.8) this.place(this.pose.x, this.pose.z, this.heading); // set it straight, right where it is
    // Safety net: never fall through the world.
    if (this.body.isEnabled()) {
      const ground = this.terrain.height(this.pose.x, this.pose.z);
      if (this.pose.y < ground - 1.5) this.place(this.pose.x, this.pose.z, this.heading);
    }
  }
  get spin() { return this.wheelSpin; }

  dispose() {
    this.phys.world.removeVehicleController(this.ctrl);
    this.phys.removeBody(this.body);
  }
}

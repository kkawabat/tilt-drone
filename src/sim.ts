/**
 * Drone flight model. Pure: no DOM, no three.js, no network, so it runs on the
 * display and in tests identically.
 *
 * Arcade, not acro. The phone's tilt sets *targets* (forward speed, turn rate,
 * climb rate) and the drone eases toward them, the way a camera drone with
 * attitude hold feels: let go and it brakes to a hover.
 *
 * Coordinates follow three.js: y is up, and a drone with yaw 0 faces -z.
 * Forward is (-sin yaw, 0, -cos yaw); positive yaw turns left.
 */

import { COURSE, passesThrough, Ring } from './course';
import { floorHeight, WORLD_SIZE } from './terrain';
import { StickInput } from './protocol';

export const TUNING = {
  maxForward: 16, // m/s at full forward tilt
  maxBackward: 6,
  maxYawRate: 1.7, // rad/s at full side tilt
  maxClimb: 7, // m/s
  maxDescent: 5, // m/s, kept under crashSpeed so full-down onto flat ground is a landing
  /** How quickly velocity approaches the target, per second. */
  horizontalResponse: 1.8,
  verticalResponse: 3,
  /** Visual body tilt at full stick, radians. */
  maxBank: 0.6,
  maxPitch: 0.4,
  ceiling: 140,
  clearance: 0.35,
  /** Speed into the ground (along its normal) that counts as a crash, m/s. */
  crashSpeed: 5.5,
  respawnSeconds: 1.5,
  /** Seconds a respawned drone can't be shot, so nobody gets camped. */
  spawnShield: 2.5,
};

export interface DroneState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  /** Visual only: roll and pitch of the body, radians. */
  bank: number;
  pitch: number;
  /** Rotor spin speed for the renderer, 0..1. */
  rotor: number;
  /** Index into COURSE of the next ring to fly through. */
  nextRing: number;
  ringsThisLap: number;
  /** Seconds since the current lap started; null until the first ring. */
  lapTime: number | null;
  bestLap: number | null;
  /** > 0 while showing a crash, counting down to respawn. */
  crashTimer: number;
  /** > 0 while the drone can't be shot (just respawned). */
  shield: number;
  grounded: boolean;
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export const START: SpawnPoint = { x: 0, y: floorHeight(0, 0) + TUNING.clearance, z: 0, yaw: 0 };

export function createDrone(spawn: SpawnPoint = START): DroneState {
  return {
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: spawn.yaw,
    bank: 0,
    pitch: 0,
    rotor: 0,
    nextRing: 0,
    ringsThisLap: 0,
    lapTime: null,
    bestLap: null,
    crashTimer: 0,
    shield: 0,
    grounded: true,
  };
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** Fraction of the gap closed this step for a first-order response of `rate` per second. */
const approach = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

/** Unit normal of the floor at (x, z), from the height field's gradient. */
export function surfaceNormal(x: number, z: number): { x: number; y: number; z: number } {
  const e = 0.5;
  const dx = (floorHeight(x + e, z) - floorHeight(x - e, z)) / (2 * e);
  const dz = (floorHeight(x, z + e) - floorHeight(x, z - e)) / (2 * e);
  const len = Math.hypot(dx, 1, dz);
  return { x: -dx / len, y: 1 / len, z: -dz / len };
}

/** Where to put a drone that crashed: just behind the last ring it cleared. */
export function respawnPoint(drone: DroneState, course: Ring[] = COURSE): SpawnPoint {
  if (drone.ringsThisLap === 0 && drone.lapTime === null) return START;
  const last = course[(drone.nextRing - 1 + course.length) % course.length];
  const back = 6;
  const x = last.x + Math.sin(last.yaw) * back;
  const z = last.z + Math.cos(last.yaw) * back;
  return { x, y: Math.max(last.y, floorHeight(x, z) + 2), z, yaw: last.yaw };
}

export interface StepEvents {
  ring?: number;
  lap?: number;
  crashed?: boolean;
}

/** Advance one drone by dt seconds. Mutates and returns what happened. */
export function stepDrone(drone: DroneState, input: StickInput, dt: number, course: Ring[] = COURSE): StepEvents {
  const events: StepEvents = {};
  if (drone.shield > 0) drone.shield = Math.max(0, drone.shield - dt);

  if (drone.crashTimer > 0) {
    drone.crashTimer -= dt;
    drone.rotor = Math.max(0, drone.rotor - dt);
    // A drone knocked out mid-air drops to the ground while it blinks.
    const rest = floorHeight(drone.x, drone.z) + TUNING.clearance;
    if (drone.y > rest) {
      drone.vy -= 20 * dt;
      drone.y = Math.max(rest, drone.y + drone.vy * dt);
    }
    if (drone.crashTimer <= 0) {
      const spawn = respawnPoint(drone, course);
      Object.assign(drone, {
        x: spawn.x, y: spawn.y, z: spawn.z, yaw: spawn.yaw,
        vx: 0, vy: 0, vz: 0, bank: 0, pitch: 0, crashTimer: 0, grounded: false,
        shield: TUNING.spawnShield,
      });
    }
    return events;
  }

  const roll = clamp(input.roll, -1, 1);
  const pitch = clamp(input.pitch, -1, 1);
  const throttle = clamp(input.throttle, -1, 1);

  // Turn. Turning is slower when hovering on the ground: you can't spin a
  // landed drone like a top.
  const turnScale = drone.grounded && throttle <= 0 ? 0 : 1;
  drone.yaw -= roll * TUNING.maxYawRate * turnScale * dt;

  // Horizontal velocity eases toward forward-speed-along-heading.
  const forwardSpeed = pitch >= 0 ? pitch * TUNING.maxForward : pitch * TUNING.maxBackward;
  const fx = -Math.sin(drone.yaw);
  const fz = -Math.cos(drone.yaw);
  const targetVx = drone.grounded && throttle <= 0 ? 0 : fx * forwardSpeed;
  const targetVz = drone.grounded && throttle <= 0 ? 0 : fz * forwardSpeed;
  const kh = approach(TUNING.horizontalResponse, dt);
  drone.vx += (targetVx - drone.vx) * kh;
  drone.vz += (targetVz - drone.vz) * kh;

  // Vertical velocity eases toward the throttle's climb rate (0 = hold altitude).
  const kv = approach(TUNING.verticalResponse, dt);
  drone.vy += (throttle * (throttle >= 0 ? TUNING.maxClimb : TUNING.maxDescent) - drone.vy) * kv;

  const before = { x: drone.x, y: drone.y, z: drone.z };
  drone.x += drone.vx * dt;
  drone.y += drone.vy * dt;
  drone.z += drone.vz * dt;

  // Keep inside the world: a soft wall that cancels outward speed.
  const limit = WORLD_SIZE / 2 - 20;
  if (Math.abs(drone.x) > limit) {
    drone.x = Math.sign(drone.x) * limit;
    drone.vx = 0;
  }
  if (Math.abs(drone.z) > limit) {
    drone.z = Math.sign(drone.z) * limit;
    drone.vz = 0;
  }
  if (drone.y > TUNING.ceiling) {
    drone.y = TUNING.ceiling;
    drone.vy = Math.min(0, drone.vy);
  }

  // Ground: land gently, crash hard. "Hard" is the speed into the surface
  // along its normal, so a fast hit on a hillside crashes while a full-speed
  // descent onto flat ground (maxDescent) is a landing.
  const floor = floorHeight(drone.x, drone.z) + TUNING.clearance;
  if (drone.y <= floor) {
    const n = surfaceNormal(drone.x, drone.z);
    const closing = -(drone.vx * n.x + drone.vy * n.y + drone.vz * n.z);
    if (closing > TUNING.crashSpeed) {
      drone.crashTimer = TUNING.respawnSeconds;
      drone.vx = drone.vy = drone.vz = 0;
      drone.y = floor;
      events.crashed = true;
      return events;
    }
    drone.y = floor;
    drone.vy = Math.max(0, drone.vy);
    drone.grounded = true;
  } else {
    drone.grounded = false;
  }

  // Rings, in order. Lap time starts at the first ring and a lap ends back
  // through ring 0.
  if (drone.lapTime !== null) drone.lapTime += dt;
  const ring = course[drone.nextRing];
  if (ring && passesThrough(ring, before, drone)) {
    events.ring = drone.nextRing;
    if (drone.nextRing === 0) {
      if (drone.lapTime !== null && drone.ringsThisLap === course.length) {
        events.lap = drone.lapTime;
        drone.bestLap = drone.bestLap === null ? drone.lapTime : Math.min(drone.bestLap, drone.lapTime);
      }
      drone.lapTime = 0;
      drone.ringsThisLap = 0;
    }
    drone.ringsThisLap += 1;
    drone.nextRing = (drone.nextRing + 1) % course.length;
  }

  // Body attitude for the renderer: lean into turns and forward motion.
  const ka = approach(6, dt);
  drone.bank += (roll * TUNING.maxBank - drone.bank) * ka;
  drone.pitch += (pitch * TUNING.maxPitch - drone.pitch) * ka;
  const targetRotor = drone.grounded && throttle <= 0 ? 0.25 : 1;
  drone.rotor += (targetRotor - drone.rotor) * approach(3, dt);

  return events;
}

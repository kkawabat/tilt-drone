/**
 * Bullets. Pure, like sim.ts: the display runs it, tests drive it.
 *
 * Drones only steer in yaw, and tilt steering is coarse, so shots get aim
 * assist: if another drone sits inside a narrow cone ahead, the bullet heads
 * straight for it. Outside the cone, bullets go where the nose points.
 */

import { DroneState } from './sim';
import { floorHeight } from './terrain';

export const COMBAT = {
  /** m/s, on top of the drone's own velocity. */
  bulletSpeed: 75,
  /** Seconds a bullet flies before it fizzles (so range ≈ speed × life). */
  bulletLife: 1.3,
  /** Minimum seconds between shots from one drone. */
  cooldown: 0.14,
  /** Taps beyond this many waiting shots are dropped, so a burst of taps can't queue a long stream. */
  maxPending: 3,
  /** Distance from a drone's centre that counts as a hit, m. Drones are ~2.4 m across. */
  hitRadius: 1.7,
  /** Half-angle of the aim-assist cone, radians (horizontal), and its reach in m. */
  assistCone: 0.16,
  assistRange: 95,
};

export interface Bullet {
  owner: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
}

/** Where a drone's body is, for hits and aim. The model sits a little above its sim origin. */
const centreY = (d: DroneState): number => d.y + 0.25;

export const canBeHit = (d: DroneState): boolean => d.crashTimer <= 0 && d.shield <= 0;

/** A new bullet leaving `drone`'s nose, aimed using the others in `drones`. */
export function fireBullet(ownerId: string, drone: DroneState, drones: Map<string, DroneState>): Bullet {
  const fx = -Math.sin(drone.yaw);
  const fz = -Math.cos(drone.yaw);
  const nose = 1.6;
  const x = drone.x + fx * nose;
  const y = centreY(drone);
  const z = drone.z + fz * nose;

  // Aim assist: nearest other drone inside the cone ahead.
  let dir = { x: fx, y: 0, z: fz };
  let best = Infinity;
  for (const [id, other] of drones) {
    if (id === ownerId || !canBeHit(other)) continue;
    const dx = other.x - x;
    const dy = centreY(other) - y;
    const dz = other.z - z;
    const ahead = dx * fx + dz * fz;
    if (ahead <= 0 || ahead > COMBAT.assistRange || ahead >= best) continue;
    const side = Math.abs(dx * fz - dz * fx);
    if (side > ahead * Math.tan(COMBAT.assistCone)) continue;
    // Keep it sane: no shooting nearly straight up or down.
    if (Math.abs(dy) > ahead * 0.8) continue;
    best = ahead;
    const len = Math.hypot(dx, dy, dz);
    dir = { x: dx / len, y: dy / len, z: dz / len };
  }

  const speed = COMBAT.bulletSpeed;
  return {
    owner: ownerId,
    x,
    y,
    z,
    vx: drone.vx + dir.x * speed,
    vy: dir.y * speed,
    vz: drone.vz + dir.z * speed,
    life: COMBAT.bulletLife,
  };
}

/** Closest approach of segment a→b to point p, squared. */
function segmentDistanceSq(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  px: number, py: number, pz: number
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const len = abx * abx + aby * aby + abz * abz;
  let t = len > 0 ? ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = ax + abx * t - px;
  const dy = ay + aby * t - py;
  const dz = az + abz * t - pz;
  return dx * dx + dy * dy + dz * dz;
}

export interface Hit {
  shooter: string;
  target: string;
}

/**
 * Move every bullet by dt, drop the spent ones, and report hits. Each bullet
 * hits at most one drone. Mutates `bullets` in place.
 */
export function stepBullets(bullets: Bullet[], drones: Map<string, DroneState>, dt: number): Hit[] {
  const hits: Hit[] = [];
  const r2 = COMBAT.hitRadius * COMBAT.hitRadius;
  let keep = 0;
  for (const b of bullets) {
    const ax = b.x;
    const ay = b.y;
    const az = b.z;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    b.life -= dt;

    let spent = b.life <= 0 || b.y <= floorHeight(b.x, b.z);
    if (!spent) {
      for (const [id, d] of drones) {
        if (id === b.owner || !canBeHit(d)) continue;
        if (segmentDistanceSq(ax, ay, az, b.x, b.y, b.z, d.x, centreY(d), d.z) <= r2) {
          hits.push({ shooter: b.owner, target: id });
          spent = true;
          break;
        }
      }
    }
    if (!spent) bullets[keep++] = b;
  }
  bullets.length = keep;
  return hits;
}

/** Knock a drone out of the air. It blinks, then respawns like a crash. */
export function shootDown(drone: DroneState, respawnSeconds: number): void {
  drone.crashTimer = respawnSeconds;
  drone.vx = drone.vy = drone.vz = 0;
}

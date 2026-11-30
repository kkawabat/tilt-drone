import { terrainHeight } from './terrain';

export interface Ring {
  x: number;
  y: number;
  z: number;
  /** Heading the ring faces, radians (same convention as the drone's yaw). */
  yaw: number;
  radius: number;
}

/**
 * A fixed loop of rings. Hand-placed anchor points (x, z) with a height above
 * the ground, so the course reshapes itself if the terrain changes.
 */
const ANCHORS: Array<[number, number, number]> = [
  [0, -70, 8],
  [50, -150, 12],
  [140, -180, 18],
  [210, -110, 10],
  [220, -10, 22],
  [160, 80, 9],
  [70, 130, 14],
  [-30, 160, 20],
  [-120, 120, 10],
  [-180, 30, 16],
  [-150, -40, 12],
  // Loops back over the launch pad so the lap re-enters ring 0 head-on.
  [-60, 40, 9],
];

export const RING_RADIUS = 5;

function buildCourse(): Ring[] {
  return ANCHORS.map(([x, z, above], i) => {
    const [nx, nz] = ANCHORS[(i + 1) % ANCHORS.length];
    // Ring 0 faces the launch pad, so the first ring is straight ahead at take-off.
    const [px, pz] = i === 0 ? [0, 0] : ANCHORS[i - 1];
    // Face along the average of the incoming and outgoing legs.
    const dx = nx - px;
    const dz = nz - pz;
    const yaw = Math.atan2(-dx, -dz);
    const ground = Math.max(terrainHeight(x, z), 0);
    return { x, y: ground + above, z, yaw, radius: RING_RADIUS };
  });
}

export const COURSE: Ring[] = buildCourse();

/**
 * Did the segment a→b pass through the ring? True when it crosses the ring's
 * plane (either direction) at a point inside the radius.
 */
export function passesThrough(
  ring: Ring,
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number }
): boolean {
  // Ring normal = its forward direction.
  const nx = -Math.sin(ring.yaw);
  const nz = -Math.cos(ring.yaw);
  const da = (a.x - ring.x) * nx + (a.z - ring.z) * nz;
  const db = (b.x - ring.x) * nx + (b.z - ring.z) * nz;
  if (da === db || Math.sign(da) === Math.sign(db)) return false;
  const t = da / (da - db);
  const px = a.x + (b.x - a.x) * t - ring.x;
  const py = a.y + (b.y - a.y) * t - ring.y;
  const pz = a.z + (b.z - a.z) * t - ring.z;
  return Math.hypot(px, py, pz) <= ring.radius;
}

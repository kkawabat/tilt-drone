/**
 * The world's ground, as a pure height function so the simulation (collision)
 * and the renderer (mesh) can never disagree about where it is.
 */

export const WORLD_SIZE = 800; // metres, square, centred on the origin
export const WATER_LEVEL = -2;
/** A flat launch pad around the origin, so take-off never starts in a hillside. */
const PAD_RADIUS = 18;
const PAD_BLEND = 30;

/** Deterministic 2D value noise in roughly -1..1. */
function hash(ix: number, iz: number): number {
  let h = ix * 374761393 + iz * 668265263;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fz = smooth(z - iz);
  const a = hash(ix, iz);
  const b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1);
  const d = hash(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

/** Ground height at (x, z), in metres. */
export function terrainHeight(x: number, z: number): number {
  let h = 0;
  h += valueNoise(x / 160, z / 160) * 28;
  h += valueNoise(x / 60 + 11, z / 60 - 7) * 9;
  h += valueNoise(x / 22 - 3, z / 22 + 5) * 2.5;
  // Raise the rim so the edge of the world reads as mountains, not a cliff.
  const edge = Math.max(Math.abs(x), Math.abs(z)) / (WORLD_SIZE / 2);
  h += Math.max(0, edge - 0.7) ** 2 * 400;

  const r = Math.hypot(x, z);
  if (r < PAD_RADIUS + PAD_BLEND) {
    const t = smooth(Math.min(1, Math.max(0, (r - PAD_RADIUS) / PAD_BLEND)));
    h = h * t; // pad sits at height 0
  }
  return h;
}

/** Height a drone can't go below: the ground, or the water surface. */
export function floorHeight(x: number, z: number): number {
  return Math.max(terrainHeight(x, z), WATER_LEVEL);
}

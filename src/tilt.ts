/**
 * Two-axis tilt from DeviceOrientation, relative to a calibrated grip.
 *
 * Grew out of Tilt Pong's single-axis version (vendor/gamework/examples/pong/
 * tilt.ts), which steers left/right only. A drone needs forward/back too.
 *
 * The orientation angles describe a Z-X'-Y'' rotation, so gravity in device
 * coordinates is (cosB sinG, -sinB, -cosB cosG). That is rotated into the
 * screen's frame by the screen angle, so portrait and both landscapes all mean
 * "tilt the screen's right edge down" for roll and "tilt the screen's top edge
 * away" for pitch.
 */

const DEG = Math.PI / 180;

/** Tilt at which a stick axis saturates. ~30° is comfortable wrist travel. */
export const FULL_DEFLECTION = 30 * DEG;
export const DEADZONE = 0.08;

export interface Gravity {
  x: number;
  y: number;
  z: number;
}

export interface TiltAngles {
  /** Radians. Positive = screen's right edge down. */
  roll: number;
  /** Radians. Positive = screen's top edge down (away from you). */
  pitch: number;
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** Gravity direction in screen coordinates (x right, y up the screen, z out of it). */
export function gravityInScreen(betaDeg: number, gammaDeg: number, screenAngleDeg: number): Gravity {
  const beta = betaDeg * DEG;
  const gamma = gammaDeg * DEG;
  const dx = Math.cos(beta) * Math.sin(gamma);
  const dy = -Math.sin(beta);
  const dz = -Math.cos(beta) * Math.cos(gamma);
  const a = screenAngleDeg * DEG;
  return {
    x: dx * Math.cos(a) - dy * Math.sin(a),
    y: dx * Math.sin(a) + dy * Math.cos(a),
    z: dz,
  };
}

export function anglesOf(g: Gravity): TiltAngles {
  return { roll: Math.asin(clamp(g.x, -1, 1)), pitch: Math.asin(clamp(g.y, -1, 1)) };
}

/** -1..1 stick value for an angle away from neutral, with a deadzone that doesn't jump. */
export function toAxis(angle: number, neutral: number): number {
  const v = clamp((angle - neutral) / FULL_DEFLECTION, -1, 1);
  const mag = Math.abs(v);
  if (mag < DEADZONE) return 0;
  return Math.sign(v) * (mag - DEADZONE) / (1 - DEADZONE);
}

// --- browser glue -----------------------------------------------------------

let listening = false;
let receiving = false;
let current: TiltAngles = { roll: 0, pitch: 0 };
let neutral: TiltAngles = { roll: 0, pitch: 0 };
let awaitingCalibration = false;

const supported = typeof window !== 'undefined' && typeof DeviceOrientationEvent !== 'undefined';
const needsPermission = supported
  && typeof (DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission === 'function';

function screenAngle(): number {
  if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number') {
    return screen.orientation.angle;
  }
  const legacy = (window as unknown as { orientation?: number }).orientation;
  return typeof legacy === 'number' ? legacy : 0;
}

function onOrientation(event: DeviceOrientationEvent): void {
  if (event.beta === null || event.gamma === null) return;
  current = anglesOf(gravityInScreen(event.beta, event.gamma, screenAngle()));
  if (awaitingCalibration) {
    neutral = { ...current };
    awaitingCalibration = false;
  }
  receiving = true;
}

/**
 * Must be called from a user gesture: iOS only shows the motion permission
 * prompt during one, and only over HTTPS.
 */
export async function enableTilt(): Promise<boolean> {
  if (!supported) return false;
  if (needsPermission) {
    try {
      const request = (DeviceOrientationEvent as unknown as { requestPermission: () => Promise<string> })
        .requestPermission;
      if ((await request()) !== 'granted') return false;
    } catch {
      return false;
    }
  }
  if (!listening) {
    window.addEventListener('deviceorientation', onOrientation);
    listening = true;
  }
  return true;
}

/**
 * Zero the stick on however the player is holding the phone right now. If no
 * reading has arrived yet (iOS resolves the prompt first), wait for the next.
 */
export function calibrateTilt(): void {
  if (receiving) neutral = { ...current };
  else awaitingCalibration = true;
}

export function tiltStick(): { roll: number; pitch: number } {
  if (!receiving) return { roll: 0, pitch: 0 };
  return { roll: toAxis(current.roll, neutral.roll), pitch: toAxis(current.pitch, neutral.pitch) };
}

export function tiltReceiving(): boolean {
  return receiving;
}

export function tiltSupported(): boolean {
  return supported;
}

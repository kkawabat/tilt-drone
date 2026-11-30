/**
 * The session wiring shared by the display and the phone.
 *
 * GameWork's "PC + mobile" shape (vendor/gamework/docs/session-modes.md):
 * `star` + `authoritative`. The display is the hub and the only device that
 * simulates; phones write stick input and read a small HUD back.
 *
 *   sky     reads stick:*, writes hud:*.        One entity, on the display.
 *   pilot   reads hud:{self}, writes stick:{self}. One per phone.
 *
 * Multiplayer is the same wiring with a bigger `MAX_PILOTS`: the display
 * already keeps one drone per pilot entity. What is missing for that is camera
 * work (split screen or one display per player), not networking.
 */

import { Role } from 'gamework';

export const SKY_ROLE: Role = {
  name: 'sky',
  reads: ['stick:*'],
  writes: ['hud:*'],
};

export const PILOT_ROLE: Role = {
  name: 'pilot',
  reads: ['hud:{self}'],
  writes: ['stick:{self}'],
};

export const ROLES = [SKY_ROLE, PILOT_ROLE];

/** Raise this (and give the display a camera per drone) for local multiplayer. */
export const MAX_PILOTS = 1;

/**
 * Stick input is an absolute value written ~30 times a second, so a lost write
 * is superseded by the next one. It takes GameWork's unreliable channel; the
 * HUD and the registry stay reliable.
 */
export const UNRELIABLE = ['stick:*'];

/** Phone → display, every frame-ish. All axes are -1..1. */
export interface StickInput {
  /** Positive = tilt right = turn right. */
  roll: number;
  /** Positive = tilt the top edge away = fly forward. */
  pitch: number;
  /** Positive = climb, negative = descend, 0 = hold altitude. */
  throttle: number;
  /** Per-phone counter. The channel is unordered, so stale packets are dropped by seq. */
  seq: number;
}

/** Display → phone, only when something changes. */
export interface Hud {
  rings: number;
  totalRings: number;
  crashed: boolean;
  /** Seconds, or null before the first lap is finished. */
  bestLap: number | null;
}

export const STICK_INTERVAL_MS = 33;

/** No stick for this long and the display treats the phone as let go: hover. */
export const STICK_TIMEOUT_MS = 1000;

export const neutralStick = (): StickInput => ({ roll: 0, pitch: 0, throttle: 0, seq: 0 });

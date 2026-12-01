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
 * Multiplayer is shared-screen: up to `MAX_PILOTS` phones join one display,
 * which keeps a drone per pilot entity and splits its screen between them.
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

/** Phones that can fly on one screen at once. The display splits into this many views at most. */
export const MAX_PILOTS = 4;

/** One colour per player slot, in join order. Shared by the drone model, the display HUD and the phone. */
export const PLAYER_COLOURS = [
  { name: 'White', hex: '#e8eef5' },
  { name: 'Orange', hex: '#ffb547' },
  { name: 'Pink', hex: '#ff7aa2' },
  { name: 'Blue', hex: '#7aa8ff' },
];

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
  /**
   * Total shots this phone has asked for, ever. A running count rather than a
   * "fire" flag so a lost packet loses no shots: the next packet carries the
   * new total and the display fires the difference.
   */
  shots: number;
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
  /** This player's slot in PLAYER_COLOURS. */
  slot: number;
  /** Drones this player has shot down. */
  kills: number;
  /** Colour name of whoever shot this drone down, while it is down from a hit. */
  downedBy: string | null;
}

export const STICK_INTERVAL_MS = 33;

/** No stick for this long and the display treats the phone as let go: hover. */
export const STICK_TIMEOUT_MS = 1000;

export const neutralStick = (): StickInput => ({ roll: 0, pitch: 0, throttle: 0, shots: 0, seq: 0 });

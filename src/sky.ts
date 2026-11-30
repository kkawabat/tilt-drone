/**
 * The display's side of the session: one drone per pilot, simulated here and
 * nowhere else. Kept free of DOM and three.js so tests can drive it across a
 * real GameWork Session over a fake transport.
 */

import { EntityHandle, Session } from 'gamework';
import { COURSE } from './course';
import { Bullet, COMBAT, fireBullet, shootDown, stepBullets } from './combat';
import { Hud, MAX_PILOTS, neutralStick, PLAYER_COLOURS, StickInput, STICK_TIMEOUT_MS } from './protocol';
import { createDrone, DroneState, START, stepDrone, StepEvents, TUNING } from './sim';

/** The drone flown from this screen's keyboard when no phone is connected. */
export const KEYBOARD_ID = 'keyboard';

interface InputSlot {
  stick: StickInput;
  receivedAt: number;
}

/** What happened to one drone this step: flight events plus combat. */
export interface DroneEvents extends StepEvents {
  /** This drone was shot down by `shotDownBy` (a drone id). */
  shotDownBy?: string;
}

/** Players line up in a square on the launch pad, by slot. */
export function spawnFor(slot: number | null) {
  if (slot === null) return START;
  const offsets = [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]];
  const [dx, dz] = offsets[slot % offsets.length];
  return { ...START, x: START.x + dx, z: START.z + dz };
}

export class SkyDirector {
  readonly drones = new Map<string, DroneState>();
  private readonly inputs = new Map<string, InputSlot>();
  private readonly lastHud = new Map<string, string>();
  /** Live bullets, for the renderer. */
  readonly bullets: Bullet[] = [];
  /** Drones shot down, per shooter. */
  readonly kills = new Map<string, number>();
  /** Player slot (colour and screen position) per pilot, lowest free on join. */
  private readonly slots = new Map<string, number>();
  private readonly lastShots = new Map<string, number>();
  private readonly pendingShots = new Map<string, number>();
  private readonly cooldowns = new Map<string, number>();
  private readonly downedBy = new Map<string, string>();
  private sky: EntityHandle | null = null;
  private eventHandlers = new Set<(id: string, events: DroneEvents) => void>();

  constructor(private readonly session: Session | null, private readonly now: () => number = () => Date.now()) {}

  /** Bind once the registry lists our sky entity. */
  attach(): void {
    if (!this.session || this.sky) return;
    const entity = this.session.localEntityOfRole('sky');
    if (!entity) return;
    this.sky = this.session.actAs(entity.entityId);
    this.sky.on('stick:*', (payload, meta) => {
      const stick = payload as StickInput;
      const slot = this.inputs.get(meta.author);
      // Unordered channel: drop anything older than what we already applied.
      if (slot && stick.seq <= slot.stick.seq) return;
      this.inputs.set(meta.author, { stick, receivedAt: this.now() });
    });
  }

  /** Reconcile drones with the pilots currently in the registry. */
  syncPilots(): string[] {
    const pilots = this.session ? this.session.entitiesOfRole('pilot').map((e) => e.entityId) : [];
    for (const id of [...this.drones.keys()]) {
      if (id !== KEYBOARD_ID && !pilots.includes(id)) this.forget(id);
    }
    for (const id of pilots) {
      if (!this.drones.has(id)) {
        const used = new Set(this.slots.values());
        let slot = 0;
        while (used.has(slot) && slot < MAX_PILOTS) slot++;
        this.slots.set(id, slot);
        this.drones.set(id, createDrone(spawnFor(slot)));
        this.kills.set(id, 0);
        this.lastHud.delete(id);
      }
    }
    // The keyboard drone only exists while there is no phone to fly with.
    if (pilots.length > 0) this.drones.delete(KEYBOARD_ID);
    else if (!this.drones.has(KEYBOARD_ID)) this.drones.set(KEYBOARD_ID, createDrone());
    return pilots;
  }

  private forget(id: string): void {
    this.drones.delete(id);
    this.inputs.delete(id);
    this.slots.delete(id);
    this.kills.delete(id);
    this.lastShots.delete(id);
    this.pendingShots.delete(id);
    this.cooldowns.delete(id);
    this.downedBy.delete(id);
  }

  /** Pilots in slot order, which is also the order of the split-screen views. */
  get pilotIds(): string[] {
    return [...this.drones.keys()]
      .filter((id) => id !== KEYBOARD_ID)
      .sort((a, b) => this.slotOf(a)! - this.slotOf(b)!);
  }

  /** Colour slot for a drone; the keyboard drone takes slot 0's colour. */
  slotOf(id: string): number | null {
    if (id === KEYBOARD_ID) return 0;
    return this.slots.get(id) ?? null;
  }

  colourOf(id: string) {
    return PLAYER_COLOURS[(this.slotOf(id) ?? 0) % PLAYER_COLOURS.length];
  }

  onEvents(handler: (id: string, events: DroneEvents) => void): void {
    this.eventHandlers.add(handler);
  }

  /** The stick a drone is flown with right now. A silent phone means hands off. */
  inputFor(id: string): StickInput {
    const slot = this.inputs.get(id);
    if (!slot || this.now() - slot.receivedAt > STICK_TIMEOUT_MS) return neutralStick();
    return slot.stick;
  }

  setLocalInput(id: string, stick: Omit<StickInput, 'seq'>): void {
    const prev = this.inputs.get(id)?.stick.seq ?? 0;
    this.inputs.set(id, { stick: { ...stick, seq: prev + 1 }, receivedAt: this.now() });
  }

  /**
   * Turn the phone's running shot count into queued shots. Only fresh input
   * counts: a timed-out phone reads as neutral (shots 0), which must not be
   * mistaken for a reset. A count that goes down means the phone reloaded.
   */
  private collectShots(id: string): void {
    const slot = this.inputs.get(id);
    if (!slot || this.now() - slot.receivedAt > STICK_TIMEOUT_MS) return;
    const shots = slot.stick.shots ?? 0;
    const last = this.lastShots.get(id);
    this.lastShots.set(id, shots);
    if (last === undefined || shots <= last) return;
    const pending = (this.pendingShots.get(id) ?? 0) + (shots - last);
    this.pendingShots.set(id, Math.min(COMBAT.maxPending, pending));
  }

  private fire(id: string, drone: DroneState, dt: number): void {
    const cooldown = Math.max(0, (this.cooldowns.get(id) ?? 0) - dt);
    this.cooldowns.set(id, cooldown);
    const pending = this.pendingShots.get(id) ?? 0;
    if (pending <= 0 || cooldown > 0) return;
    this.pendingShots.set(id, pending - 1);
    // A downed drone's trigger does nothing, and the shot is not saved for later.
    if (drone.crashTimer > 0) return;
    this.bullets.push(fireBullet(id, drone, this.drones));
    this.cooldowns.set(id, COMBAT.cooldown);
  }

  step(dt: number): void {
    const events = new Map<string, DroneEvents>();
    for (const [id, drone] of this.drones) {
      this.collectShots(id);
      const e: DroneEvents = stepDrone(drone, this.inputFor(id), dt);
      if (drone.crashTimer <= 0) this.downedBy.delete(id);
      this.fire(id, drone, dt);
      events.set(id, e);
    }

    for (const hit of stepBullets(this.bullets, this.drones, dt)) {
      const target = this.drones.get(hit.target);
      if (!target) continue;
      shootDown(target, TUNING.respawnSeconds);
      this.downedBy.set(hit.target, hit.shooter);
      this.kills.set(hit.shooter, (this.kills.get(hit.shooter) ?? 0) + 1);
      events.get(hit.target)!.shotDownBy = hit.shooter;
    }

    for (const [id, e] of events) {
      if (e.ring !== undefined || e.crashed || e.lap !== undefined || e.shotDownBy) {
        this.eventHandlers.forEach((h) => h(id, e));
      }
    }
    for (const [id, drone] of this.drones) {
      if (id !== KEYBOARD_ID) this.publishHud(id, drone);
    }
  }

  /** Reliable channel, so only write when it actually changed. */
  private publishHud(id: string, drone: DroneState): void {
    if (!this.sky) return;
    const hud: Hud = {
      rings: drone.ringsThisLap,
      totalRings: COURSE.length,
      crashed: drone.crashTimer > 0,
      bestLap: drone.bestLap === null ? null : Math.round(drone.bestLap * 10) / 10,
      slot: this.slotOf(id) ?? 0,
      kills: this.kills.get(id) ?? 0,
      downedBy: this.downedBy.has(id) ? this.colourOf(this.downedBy.get(id)!).name : null,
    };
    const key = JSON.stringify(hud);
    if (this.lastHud.get(id) === key) return;
    this.lastHud.set(id, key);
    this.sky.write(`hud:${id}`, hud);
  }
}

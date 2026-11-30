/**
 * The display's side of the session: one drone per pilot, simulated here and
 * nowhere else. Kept free of DOM and three.js so tests can drive it across a
 * real GameWork Session over a fake transport.
 */

import { EntityHandle, Session } from 'gamework';
import { COURSE } from './course';
import { Hud, neutralStick, StickInput, STICK_TIMEOUT_MS } from './protocol';
import { createDrone, DroneState, stepDrone, StepEvents } from './sim';

/** The drone flown from this screen's keyboard when no phone is connected. */
export const KEYBOARD_ID = 'keyboard';

interface InputSlot {
  stick: StickInput;
  receivedAt: number;
}

export class SkyDirector {
  readonly drones = new Map<string, DroneState>();
  private readonly inputs = new Map<string, InputSlot>();
  private readonly lastHud = new Map<string, string>();
  private sky: EntityHandle | null = null;
  private eventHandlers = new Set<(id: string, events: StepEvents) => void>();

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
    for (const id of pilots) {
      if (!this.drones.has(id)) {
        this.drones.set(id, createDrone());
        this.lastHud.delete(id);
      }
    }
    for (const id of [...this.drones.keys()]) {
      if (id !== KEYBOARD_ID && !pilots.includes(id)) {
        this.drones.delete(id);
        this.inputs.delete(id);
      }
    }
    // The keyboard drone only exists while there is no phone to fly with.
    if (pilots.length > 0) this.drones.delete(KEYBOARD_ID);
    else if (!this.drones.has(KEYBOARD_ID)) this.drones.set(KEYBOARD_ID, createDrone());
    return pilots;
  }

  get pilotIds(): string[] {
    return [...this.drones.keys()].filter((id) => id !== KEYBOARD_ID);
  }

  onEvents(handler: (id: string, events: StepEvents) => void): void {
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

  step(dt: number): void {
    for (const [id, drone] of this.drones) {
      const events = stepDrone(drone, this.inputFor(id), dt);
      if (events.ring !== undefined || events.crashed || events.lap !== undefined) {
        this.eventHandlers.forEach((h) => h(id, events));
      }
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
    };
    const key = JSON.stringify(hud);
    if (this.lastHud.get(id) === key) return;
    this.lastHud.set(id, key);
    this.sky.write(`hud:${id}`, hud);
  }
}

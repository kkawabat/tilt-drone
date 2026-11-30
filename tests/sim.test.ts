import { COURSE, passesThrough } from '../src/course';
import { neutralStick, StickInput } from '../src/protocol';
import { createDrone, DroneState, START, stepDrone, TUNING } from '../src/sim';
import { floorHeight, terrainHeight } from '../src/terrain';

const stick = (s: Partial<StickInput>): StickInput => ({ ...neutralStick(), ...s });

function fly(drone: DroneState, input: StickInput, seconds: number, dt = 1 / 60) {
  const events = [];
  for (let t = 0; t < seconds; t += dt) events.push(stepDrone(drone, input, dt));
  return events;
}

describe('terrain', () => {
  it('has a flat launch pad at the origin', () => {
    expect(terrainHeight(0, 0)).toBeCloseTo(0);
    expect(terrainHeight(10, -10)).toBeCloseTo(0);
  });

  it('is deterministic', () => {
    expect(terrainHeight(123.4, -56.7)).toBe(terrainHeight(123.4, -56.7));
  });
});

describe('drone', () => {
  it('sits on the pad until throttle is applied', () => {
    const d = createDrone();
    fly(d, stick({ pitch: 1, roll: 1 }), 1);
    expect(d.x).toBeCloseTo(START.x);
    expect(d.z).toBeCloseTo(START.z);
    expect(d.grounded).toBe(true);
  });

  it('climbs with throttle and holds altitude when released', () => {
    const d = createDrone();
    fly(d, stick({ throttle: 1 }), 2);
    expect(d.y).toBeGreaterThan(8);
    const y = d.y;
    fly(d, stick({}), 2);
    // Eases to a stop: a little overshoot from momentum, then holds.
    expect(d.y).toBeGreaterThan(y);
    const held = d.y;
    fly(d, stick({}), 2);
    expect(Math.abs(d.y - held)).toBeLessThan(0.05);
  });

  it('flies forward (-z at yaw 0) when tilted forward', () => {
    const d = createDrone();
    fly(d, stick({ throttle: 1 }), 1.5);
    fly(d, stick({ pitch: 1 }), 1);
    expect(d.z).toBeLessThan(-5);
    expect(Math.abs(d.x)).toBeLessThan(0.5);
  });

  it('turns right when tilted right', () => {
    const d = createDrone();
    fly(d, stick({ throttle: 1 }), 1);
    fly(d, stick({ roll: 1 }), 0.5);
    expect(d.yaw).toBeLessThan(0); // right turn = negative yaw
    expect(d.bank).toBeGreaterThan(0);
  });

  it('brakes to a hover when the phone is let go', () => {
    const d = createDrone();
    fly(d, stick({ throttle: 1 }), 1);
    fly(d, stick({ pitch: 1 }), 2);
    fly(d, stick({}), 4);
    expect(Math.hypot(d.vx, d.vz)).toBeLessThan(0.1);
  });

  it('crashes flying fast into a hillside, then respawns', () => {
    // Find a steep uphill slope heading -z (yaw 0) from somewhere off the pad.
    let spot: { x: number; z: number } | null = null;
    for (let z = -60; z > -300 && !spot; z -= 1) {
      for (let x = -150; x <= 150 && !spot; x += 3) {
        if (terrainHeight(x, z - 1) - terrainHeight(x, z) > 0.6 && terrainHeight(x, z) > 0) spot = { x, z };
      }
    }
    expect(spot).not.toBeNull();
    const d = createDrone();
    d.x = spot!.x;
    d.z = spot!.z;
    d.y = floorHeight(d.x, d.z) + TUNING.clearance + 0.01;
    d.grounded = false;
    d.vz = -TUNING.maxForward;
    const events = fly(d, stick({ pitch: 1 }), 3);
    expect(events.some((e) => e.crashed)).toBe(true);
    expect(d.crashTimer).toBe(0);
    expect(d.y).toBeGreaterThanOrEqual(floorHeight(d.x, d.z));
  });

  it('lands softly without crashing', () => {
    const d = createDrone();
    fly(d, stick({ throttle: 1 }), 1);
    const events = fly(d, stick({ throttle: -1 }), 4);
    expect(events.some((e) => e.crashed)).toBe(false);
    expect(d.grounded).toBe(true);
  });
});

describe('rings', () => {
  it('detects passing through the middle but not around the edge', () => {
    const ring = { x: 0, y: 10, z: 0, yaw: 0, radius: 5 };
    expect(passesThrough(ring, { x: 0, y: 10, z: 1 }, { x: 0, y: 10, z: -1 })).toBe(true);
    expect(passesThrough(ring, { x: 0, y: 10, z: -1 }, { x: 0, y: 10, z: 1 })).toBe(true);
    expect(passesThrough(ring, { x: 6, y: 10, z: 1 }, { x: 6, y: 10, z: -1 })).toBe(false);
    expect(passesThrough(ring, { x: 0, y: 10, z: 3 }, { x: 0, y: 10, z: 1 })).toBe(false);
  });

  it('every ring sits above the ground', () => {
    for (const r of COURSE) expect(r.y - r.radius).toBeGreaterThan(floorHeight(r.x, r.z) - 1);
  });

  it('counts a full lap by teleporting the drone through each ring in order', () => {
    const d = createDrone();
    d.grounded = false;
    let lap: number | undefined;
    for (let pass = 0; pass <= COURSE.length; pass++) {
      const ring = COURSE[pass % COURSE.length];
      const fx = -Math.sin(ring.yaw);
      const fz = -Math.cos(ring.yaw);
      d.x = ring.x - fx;
      d.y = ring.y;
      d.z = ring.z - fz;
      d.vx = fx * 120;
      d.vz = fz * 120;
      d.vy = 0;
      // Hold the stick so the velocity carries it 2m through the ring this step.
      const ev = stepDrone(d, stick({ pitch: 1 }), 1 / 60);
      expect(ev.ring).toBe(pass % COURSE.length);
      if (ev.lap !== undefined) lap = ev.lap;
    }
    expect(lap).toBeGreaterThan(0);
    expect(d.bestLap).toBe(lap);
  });
});

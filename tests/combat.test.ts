import { COMBAT, fireBullet, stepBullets } from '../src/combat';
import { createDrone, DroneState, stepDrone, TUNING } from '../src/sim';
import { neutralStick } from '../src/protocol';

function airborne(x: number, y: number, z: number, yaw = 0): DroneState {
  return { ...createDrone(), x, y, z, yaw, grounded: false };
}

function run(bullets: ReturnType<typeof fireBullet>[], drones: Map<string, DroneState>, seconds: number) {
  const hits = [];
  for (let t = 0; t < seconds; t += 1 / 60) hits.push(...stepBullets(bullets, drones, 1 / 60));
  return hits;
}

describe('bullets', () => {
  it('fly out of the nose and hit a drone straight ahead', () => {
    const drones = new Map([['a', airborne(0, 20, 0)], ['b', airborne(0, 20, -40)]]);
    const bullets = [fireBullet('a', drones.get('a')!, drones)];
    expect(bullets[0].vz).toBeLessThan(0);
    expect(run(bullets, drones, 1)).toEqual([{ shooter: 'a', target: 'b' }]);
    expect(bullets).toHaveLength(0);
  });

  it('never hit their own drone', () => {
    const drones = new Map([['a', airborne(0, 20, 0)]]);
    const bullets = [fireBullet('a', drones.get('a')!, drones)];
    expect(run(bullets, drones, 0.2)).toEqual([]);
  });

  it('aim at a drone inside the cone ahead, even above and off to one side', () => {
    const drones = new Map([['a', airborne(0, 20, 0)], ['b', airborne(2, 32, -50)]]);
    const bullets = [fireBullet('a', drones.get('a')!, drones)];
    expect(bullets[0].vy).toBeGreaterThan(0);
    expect(run(bullets, drones, 1)).toEqual([{ shooter: 'a', target: 'b' }]);
  });

  it('do not aim at a drone off to the side, and miss it', () => {
    const drones = new Map([['a', airborne(0, 20, 0)], ['b', airborne(30, 26, -30)]]);
    const bullets = [fireBullet('a', drones.get('a')!, drones)];
    expect(bullets[0].vy).toBe(0);
    expect(run(bullets, drones, 2)).toEqual([]);
  });

  it('pass through a drone with a respawn shield', () => {
    const shielded = { ...airborne(0, 20, -30), shield: 1 };
    const drones = new Map([['a', airborne(0, 20, 0)], ['b', shielded]]);
    expect(run([fireBullet('a', drones.get('a')!, drones)], drones, 1)).toEqual([]);
  });

  it('fizzle out after their range', () => {
    const drones = new Map([['a', airborne(0, 60, 0)]]);
    const bullets = [fireBullet('a', drones.get('a')!, drones)];
    run(bullets, drones, COMBAT.bulletLife + 0.1);
    expect(bullets).toHaveLength(0);
  });
});

describe('respawn shield', () => {
  it('is raised after a respawn and wears off', () => {
    const d = airborne(0, 20, 0);
    d.crashTimer = 0.05;
    for (let i = 0; i < 6; i++) stepDrone(d, neutralStick(), 1 / 60);
    expect(d.shield).toBeGreaterThan(TUNING.spawnShield - 0.1);
    for (let t = 0; t < TUNING.spawnShield + 0.1; t += 1 / 60) stepDrone(d, neutralStick(), 1 / 60);
    expect(d.shield).toBe(0);
  });
});

/**
 * Display and phone wired through a real GameWork Session, over GameWork's own
 * in-memory transport. Proves the roles, channels and star routing line up; it
 * says nothing about NAT traversal (see GameWork's CONTEXT.md on that).
 */
import { Session } from 'gamework';
import { FakeNet, FakeTransport } from '../vendor/gamework/tests/helpers/fake-network';
import { Hud, MAX_PILOTS, ROLES, UNRELIABLE } from '../src/protocol';
import { KEYBOARD_ID, SkyDirector } from '../src/sky';

const opts = (deviceId: string, role: string) => ({
  mode: { connectivity: 'star' as const, authority: 'authoritative' as const },
  deviceId,
  roles: ROLES,
  entities: [{ role }],
  maxEntities: { sky: 1, pilot: MAX_PILOTS },
  unreliable: UNRELIABLE,
});

async function pair() {
  const net = new FakeNet('star');
  const displayT = new FakeTransport(net, 'display');
  const display = new Session(displayT, opts('display', 'sky'));
  let clock = 0;
  const sky = new SkyDirector(display, () => clock);
  display.onRegistry(() => {
    sky.attach();
    sky.syncPilots();
  });
  await display.initialize();
  await display.host();

  const phoneT = new FakeTransport(net, 'phone');
  const phone = new Session(phoneT, opts('phone', 'pilot'));
  await phone.initialize();
  await phone.join('ROOM01');
  phoneT.fireConnected('display');
  displayT.fireConnected('phone');

  return { net, display, phone, sky, tick: (ms: number) => (clock += ms) };
}

describe('display ↔ phone session', () => {
  it('gives the phone a drone and drops the keyboard drone', async () => {
    const { sky, phone } = await pair();
    const me = phone.localEntityOfRole('pilot');
    expect(me).not.toBeNull();
    expect(sky.pilotIds).toEqual([me!.entityId]);
    expect(sky.drones.has(KEYBOARD_ID)).toBe(false);
  });

  it('delivers stick input over the unreliable channel and flies the drone', async () => {
    const { sky, phone, net } = await pair();
    const me = phone.actAs(phone.localEntityOfRole('pilot')!.entityId);
    me.write('stick:{self}', { roll: 0, pitch: 0, throttle: 1, seq: 1 });
    for (let i = 0; i < 60; i++) sky.step(1 / 60);
    const drone = sky.drones.get(me.id)!;
    expect(drone.y).toBeGreaterThan(2);
    expect(net.deliveriesFor(`stick:${me.id}`)).toEqual(['unreliable']);
  });

  it('ignores stale stick packets and times out a silent phone', async () => {
    const { sky, phone, tick } = await pair();
    const me = phone.actAs(phone.localEntityOfRole('pilot')!.entityId);
    me.write('stick:{self}', { roll: 0, pitch: 1, throttle: 0, seq: 5 });
    me.write('stick:{self}', { roll: 0, pitch: -1, throttle: 0, seq: 4 });
    expect(sky.inputFor(me.id).pitch).toBe(1);
    tick(2000);
    expect(sky.inputFor(me.id).pitch).toBe(0);
  });

  it('sends the HUD back to the phone reliably, only on change', async () => {
    const { sky, phone, net } = await pair();
    const me = phone.actAs(phone.localEntityOfRole('pilot')!.entityId);
    const huds: Hud[] = [];
    me.on('hud:{self}', (p) => huds.push(p as Hud));
    for (let i = 0; i < 30; i++) sky.step(1 / 60);
    expect(huds.length).toBe(1);
    expect(huds[0]).toMatchObject({ rings: 0, totalRings: 12, crashed: false });
    expect(net.deliveriesFor(`hud:${me.id}`)).toEqual(['reliable']);
  });

  async function addPhone(net: FakeNet, name: string) {
    const t = new FakeTransport(net, name);
    const phone = new Session(t, opts(name, 'pilot'));
    await phone.initialize();
    await phone.join('ROOM01');
    t.fireConnected('display');
    net.transports.get('display')!.fireConnected(name);
    return phone;
  }

  it('seats up to MAX_PILOTS phones, each with its own colour, and turns the next away', async () => {
    const { net, sky } = await pair();
    expect(MAX_PILOTS).toBe(4);
    for (let i = 2; i <= MAX_PILOTS; i++) await addPhone(net, `phone${i}`);
    expect(sky.pilotIds.length).toBe(MAX_PILOTS);
    expect(new Set(sky.pilotIds.map((id) => sky.slotOf(id))).size).toBe(MAX_PILOTS);
    const extra = await addPhone(net, 'phone5');
    expect(extra.localEntityOfRole('pilot')).toBeNull();
    expect(sky.pilotIds.length).toBe(MAX_PILOTS);
  });

  it('fires from a phone tap and shoots another phone down', async () => {
    const { net, sky, phone } = await pair();
    const phone2 = await addPhone(net, 'phone2');
    const a = phone.actAs(phone.localEntityOfRole('pilot')!.entityId);
    const b = phone2.actAs(phone2.localEntityOfRole('pilot')!.entityId);
    const huds: Hud[] = [];
    b.on('hud:{self}', (p) => huds.push(p as Hud));

    // Put both in the air, B straight ahead of A.
    const da = sky.drones.get(a.id)!;
    const db = sky.drones.get(b.id)!;
    Object.assign(da, { x: 0, y: 20, z: 0, yaw: 0, grounded: false });
    Object.assign(db, { x: 0, y: 20, z: -30, yaw: 0, grounded: false });

    a.write('stick:{self}', { roll: 0, pitch: 0, throttle: 0, shots: 0, seq: 1 });
    sky.step(1 / 60);
    a.write('stick:{self}', { roll: 0, pitch: 0, throttle: 0, shots: 1, seq: 2 });
    for (let i = 0; i < 40; i++) sky.step(1 / 60);

    expect(sky.kills.get(a.id)).toBe(1);
    expect(db.crashTimer).toBeGreaterThan(0);
    expect(huds[huds.length - 1]).toMatchObject({ crashed: true, downedBy: sky.colourOf(a.id).name });
  });
});

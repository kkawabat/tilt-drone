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

  it('turns away a second phone while MAX_PILOTS is 1', async () => {
    const { net, sky } = await pair();
    const t2 = new FakeTransport(net, 'phone2');
    const phone2 = new Session(t2, opts('phone2', 'pilot'));
    await phone2.initialize();
    await phone2.join('ROOM01');
    t2.fireConnected('display');
    net.transports.get('display')!.fireConnected('phone2');
    expect(phone2.localEntityOfRole('pilot')).toBeNull();
    expect(sky.pilotIds.length).toBe(1);
  });
});

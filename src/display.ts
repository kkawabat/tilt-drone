/**
 * The big screen. Hosts the GameWork room, shows a QR for the phone, runs the
 * simulation and draws it. Works with the keyboard alone if pairing fails.
 */

import QRCode from 'qrcode';
import { Session, WebRTCNetworkEngine } from 'gamework';
import { COURSE } from './course';
import { createNetworkConfig, DATA_CHANNEL_CONFIG } from './network';
import { MAX_PILOTS, ROLES, UNRELIABLE } from './protocol';
import { SkyScene } from './scene';
import { KEYBOARD_ID, SkyDirector } from './sky';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const deviceId = `display_${Math.random().toString(36).slice(2, 11)}`;
let session: Session | null = null;
let director: SkyDirector;
let scene: SkyScene;
let pairingDismissed = false;
let roomOpen = false;

// --- keyboard ----------------------------------------------------------------

const keys = new Set<string>();
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
  keys.add(e.code);
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

function keyboardStick(): { roll: number; pitch: number; throttle: number } {
  const axis = (pos: string[], neg: string[]): number =>
    (pos.some((k) => keys.has(k)) ? 1 : 0) - (neg.some((k) => keys.has(k)) ? 1 : 0);
  return {
    roll: axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']),
    pitch: axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']),
    throttle: axis(['Space'], ['ShiftLeft', 'ShiftRight']),
  };
}

// --- pairing -----------------------------------------------------------------

function setPairStatus(text: string): void {
  $('pairStatus').textContent = text;
}

function showPairing(show: boolean): void {
  $('pairing').hidden = !show;
  $('showPairing').hidden = show || director.pilotIds.length >= MAX_PILOTS;
}

async function openRoom(): Promise<void> {
  const network = new WebRTCNetworkEngine(createNetworkConfig(), DATA_CHANNEL_CONFIG, deviceId);
  network.onSignalingClosed(() => {
    roomOpen = false;
    if (director.pilotIds.length === 0) {
      setPairStatus('This room expired. Reload the page to get a new code.');
      $('qr').innerHTML = '<span class="muted">Expired</span>';
    }
  });

  session = new Session(network, {
    mode: { connectivity: 'star', authority: 'authoritative' },
    deviceId,
    roles: ROLES,
    entities: [{ role: 'sky' }],
    maxEntities: { sky: 1, pilot: MAX_PILOTS },
    unreliable: UNRELIABLE,
  });
  director = new SkyDirector(session);
  director.syncPilots();
  wireDirector();

  session.onRegistry(() => {
    director.attach();
    const before = director.pilotIds.length;
    const pilots = director.syncPilots();
    if (pilots.length > before) {
      flash('Phone connected');
      showPairing(false);
    } else if (pilots.length < before) {
      flash('Phone disconnected');
      if (pilots.length === 0 && !pairingDismissed) showPairing(true);
    }
    $('showPairing').hidden = !$('pairing').hidden || pilots.length >= MAX_PILOTS;
    setPairStatus(pilots.length ? 'Phone connected.' : 'Waiting for a phone…');
  });
  session.onPeerFailed(() =>
    setPairStatus('Could not connect to the phone. Try putting both on the same Wi-Fi.')
  );

  await session.initialize();
  const code = await session.host();
  roomOpen = true;
  $('roomCode').textContent = code;
  setPairStatus('Waiting for a phone…');

  const url = new URL('pilot.html', window.location.href);
  url.search = `?room=${code}`;
  const canvas = document.createElement('canvas');
  try {
    await QRCode.toCanvas(canvas, url.toString(), { width: 200, margin: 1 });
    $('qr').replaceChildren(canvas);
  } catch {
    $('qr').textContent = url.toString();
  }
}

// --- HUD ---------------------------------------------------------------------

let bannerTimer = 0;
function flash(text: string, seconds = 1.6): void {
  const el = $('banner');
  el.textContent = text;
  el.hidden = false;
  bannerTimer = seconds;
}

const fmt = (s: number | null): string => (s === null ? '--' : s.toFixed(1));

function wireDirector(): void {
  director.onEvents((_id, events) => {
    if (events.crashed) flash('Crashed!');
    else if (events.lap !== undefined) flash(`Lap ${events.lap.toFixed(1)}s`, 2.5);
    else if (events.ring === 0) flash('Go!', 1);
  });
}

function followedId(): string | null {
  return director.pilotIds[0] ?? (director.drones.has(KEYBOARD_ID) ? KEYBOARD_ID : null);
}

function updateHud(): void {
  const id = followedId();
  const d = id ? director.drones.get(id) : undefined;
  if (!d) return;
  $('hudRings').textContent = `${d.ringsThisLap} / ${COURSE.length}`;
  $('hudLap').textContent = fmt(d.lapTime);
  $('hudBest').textContent = fmt(d.bestLap);
  $('hudSpeed').textContent = `${Math.round(Math.hypot(d.vx, d.vz) * 3.6)}`;
  $('hudAlt').textContent = `${Math.max(0, Math.round(d.y))}`;
}

// --- loop --------------------------------------------------------------------

let last = 0;
function frame(time: number): void {
  const dt = last ? Math.min((time - last) / 1000, 0.1) : 0;
  last = time;
  if (dt > 0) {
    // Keyboard flies the keyboard drone, or nudges the phone's drone for testing.
    const kb = keyboardStick();
    const target = director.drones.has(KEYBOARD_ID) ? KEYBOARD_ID : null;
    if (target) director.setLocalInput(target, kb);
    director.step(dt);
    scene.render(director.drones, followedId(), dt);
    updateHud();
    if (bannerTimer > 0) {
      bannerTimer -= dt;
      if (bannerTimer <= 0) $('banner').hidden = true;
    }
  }
  requestAnimationFrame(frame);
}

async function main(): Promise<void> {
  scene = new SkyScene($('scene'));
  director = new SkyDirector(null);
  director.syncPilots();
  wireDirector();

  $('hidePairing').addEventListener('click', () => {
    pairingDismissed = true;
    showPairing(false);
  });
  $('showPairing').addEventListener('click', () => {
    pairingDismissed = false;
    showPairing(true);
    if (!roomOpen && director.pilotIds.length === 0) window.location.reload();
  });
  requestAnimationFrame(frame);

  try {
    await openRoom();
  } catch (error) {
    // No signaling (offline, or local dev without a server): keyboard still flies.
    console.warn('[tilt-drone] pairing unavailable', error);
    director = new SkyDirector(null);
    director.syncPilots();
    wireDirector();
    $('qr').innerHTML = '<span class="muted">Unavailable</span>';
    setPairStatus('Phone pairing is unavailable right now. You can still fly with the keyboard.');
  }
}

main();

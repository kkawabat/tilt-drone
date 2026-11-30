/**
 * The big screen. Hosts the GameWork room, shows a QR for phones, runs the
 * simulation and draws it, split between up to MAX_PILOTS players. Works with
 * the keyboard alone if pairing fails.
 */

import QRCode from 'qrcode';
import { Session, WebRTCNetworkEngine } from 'gamework';
import { COURSE } from './course';
import { createNetworkConfig, DATA_CHANNEL_CONFIG } from './network';
import { MAX_PILOTS, ROLES, UNRELIABLE } from './protocol';
import { SkyScene } from './scene';
import { DroneEvents, KEYBOARD_ID, SkyDirector } from './sky';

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

// F fires: one shot per press, repeating while held (the display's cooldown sets the rate).
let keyboardShots = 0;
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyF') keyboardShots++;
});

function keyboardStick(): { roll: number; pitch: number; throttle: number; shots: number } {
  const axis = (pos: string[], neg: string[]): number =>
    (pos.some((k) => keys.has(k)) ? 1 : 0) - (neg.some((k) => keys.has(k)) ? 1 : 0);
  return {
    roll: axis(['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']),
    pitch: axis(['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']),
    throttle: axis(['Space'], ['ShiftLeft', 'ShiftRight']),
    shots: keyboardShots,
  };
}

// --- pairing -----------------------------------------------------------------

function setPairStatus(text: string): void {
  $('pairStatus').textContent = text;
}

function showPairing(show: boolean): void {
  $('pairing').hidden = !show;
  updateJoinUi();
}

/**
 * With nobody flying, the big pairing card (or a button to bring it back).
 * With some players and room for more, a small join card in the corner.
 */
function updateJoinUi(): void {
  const count = director.pilotIds.length;
  const room = roomOpen && count < MAX_PILOTS;
  $('showPairing').hidden = !$('pairing').hidden || count > 0;
  $('joinCard').hidden = !room || count === 0;
  $('joinCount').textContent = `${count} of ${MAX_PILOTS} flying`;
}

async function openRoom(): Promise<void> {
  const network = new WebRTCNetworkEngine(createNetworkConfig(), DATA_CHANNEL_CONFIG, deviceId);
  network.onSignalingClosed(() => {
    roomOpen = false;
    updateJoinUi();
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
    const previous = director.pilotIds;
    const before = previous.length;
    const pilots = director.syncPilots();
    if (pilots.length > before) {
      const id = pilots.find((p) => !previous.includes(p)) ?? pilots[pilots.length - 1];
      flash(`${director.colourOf(id).name} joined`);
      showPairing(false);
    } else if (pilots.length < before) {
      flash('A player left');
      if (pilots.length === 0 && !pairingDismissed) showPairing(true);
    }
    updateJoinUi();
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
  $('joinCode').textContent = code;
  const canvas = document.createElement('canvas');
  const small = document.createElement('canvas');
  try {
    await QRCode.toCanvas(canvas, url.toString(), { width: 200, margin: 1 });
    await QRCode.toCanvas(small, url.toString(), { width: 88, margin: 1 });
    $('qr').replaceChildren(canvas);
    $('joinQr').replaceChildren(small);
  } catch {
    $('qr').textContent = url.toString();
  }
  updateJoinUi();
}

// --- HUD ---------------------------------------------------------------------

/** One HUD panel per view, laid over its part of the split screen. */
interface ViewHud {
  root: HTMLElement;
  banner: HTMLElement;
  bannerTimer: number;
  fields: Record<'player' | 'rings' | 'lap' | 'best' | 'hits' | 'speed' | 'alt', HTMLElement>;
}
const viewHuds = new Map<string, ViewHud>();

function makeViewHud(): ViewHud {
  const root = document.createElement('div');
  root.className = 'view';
  root.innerHTML = `
    <div class="hud">
      <div class="hud-block hud-player"><span class="hud-swatch"></span><span data-f="player"></span></div>
      <div class="hud-block"><div class="hud-label">Rings</div><div class="hud-value" data-f="rings"></div></div>
      <div class="hud-block"><div class="hud-label">Lap</div><div class="hud-value" data-f="lap"></div></div>
      <div class="hud-block hud-extra"><div class="hud-label">Best</div><div class="hud-value" data-f="best"></div></div>
      <div class="hud-block"><div class="hud-label">Hits</div><div class="hud-value" data-f="hits"></div></div>
      <div class="hud-block hud-extra"><div class="hud-label">Speed</div><div class="hud-value" data-f="speed"></div></div>
      <div class="hud-block hud-extra"><div class="hud-label">Alt</div><div class="hud-value" data-f="alt"></div></div>
    </div>
    <div class="banner" hidden></div>`;
  const f = (name: string): HTMLElement => root.querySelector(`[data-f="${name}"]`) as HTMLElement;
  $('views').appendChild(root);
  return {
    root,
    banner: root.querySelector('.banner') as HTMLElement,
    bannerTimer: 0,
    fields: { player: f('player'), rings: f('rings'), lap: f('lap'), best: f('best'), hits: f('hits'), speed: f('speed'), alt: f('alt') },
  };
}

let bannerTimer = 0;
/** A message across the whole screen (joins and leaves). */
function flash(text: string, seconds = 1.6): void {
  const el = $('banner');
  el.textContent = text;
  el.hidden = false;
  bannerTimer = seconds;
}

/** A message in one player's view. */
function flashView(id: string, text: string, seconds = 1.6): void {
  const hud = viewHuds.get(id);
  if (!hud) return;
  hud.banner.textContent = text;
  hud.banner.hidden = false;
  hud.bannerTimer = seconds;
}

const fmt = (s: number | null): string => (s === null ? '--' : s.toFixed(1));

function wireDirector(): void {
  director.onEvents((id: string, events: DroneEvents) => {
    if (events.shotDownBy) {
      const by = director.colourOf(events.shotDownBy).name;
      flashView(id, `Shot down by ${by}!`, 2);
      flashView(events.shotDownBy, `Hit ${director.colourOf(id).name}!`, 1.4);
    } else if (events.crashed) flashView(id, 'Crashed!');
    else if (events.lap !== undefined) flashView(id, `Lap ${events.lap.toFixed(1)}s`, 2.5);
    else if (events.ring === 0) flashView(id, 'Go!', 1);
  });
}

/** Who gets a view: every phone, or the keyboard drone when there are none. */
function viewIds(): string[] {
  const pilots = director.pilotIds;
  if (pilots.length) return pilots;
  return director.drones.has(KEYBOARD_ID) ? [KEYBOARD_ID] : [];
}

function updateHuds(views: string[], dt: number): void {
  for (const [id, hud] of viewHuds) {
    if (!views.includes(id)) {
      hud.root.remove();
      viewHuds.delete(id);
    }
  }
  const rects = scene.layout(views.length);
  $('views').classList.toggle('compact', views.length > 1);
  const multi = views.length > 1;
  views.forEach((id, i) => {
    let hud = viewHuds.get(id);
    if (!hud) {
      hud = makeViewHud();
      viewHuds.set(id, hud);
    }
    const r = rects[i];
    Object.assign(hud.root.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    const d = director.drones.get(id);
    if (!d) return;
    const colour = director.colourOf(id);
    (hud.root.querySelector('.hud-swatch') as HTMLElement).style.background = colour.hex;
    hud.fields.player.textContent = id === KEYBOARD_ID ? 'Keyboard' : colour.name;
    hud.fields.rings.textContent = `${d.ringsThisLap} / ${COURSE.length}`;
    hud.fields.lap.textContent = fmt(d.lapTime);
    hud.fields.best.textContent = fmt(d.bestLap);
    hud.fields.hits.textContent = `${director.kills.get(id) ?? 0}`;
    hud.fields.hits.parentElement!.hidden = !multi;
    hud.fields.speed.textContent = `${Math.round(Math.hypot(d.vx, d.vz) * 3.6)}`;
    hud.fields.alt.textContent = `${Math.max(0, Math.round(d.y))}`;
    if (hud.bannerTimer > 0) {
      hud.bannerTimer -= dt;
      if (hud.bannerTimer <= 0) hud.banner.hidden = true;
    }
  });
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
    const views = viewIds();
    scene.render(director.drones, views, director.bullets, (id) => director.colourOf(id).hex, dt);
    updateHuds(views, dt);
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
  $('views').replaceChildren();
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

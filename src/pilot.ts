/**
 * The phone. Joins the display's room, turns tilt into stick input and streams
 * it. All flying happens on the display; this page only steers.
 */

import { EntityHandle, Session, WebRTCNetworkEngine } from 'gamework';
import { createNetworkConfig, DATA_CHANNEL_CONFIG } from './network';
import { Hud, MAX_PILOTS, ROLES, STICK_INTERVAL_MS, UNRELIABLE } from './protocol';
import { calibrateTilt, enableTilt, tiltReceiving, tiltStick, tiltSupported } from './tilt';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
type View = 'joinView' | 'connectView' | 'readyView' | 'flyView';

function show(view: View): void {
  for (const v of ['joinView', 'connectView', 'readyView', 'flyView'] as View[]) $(v).hidden = v !== view;
}

function message(text: string | null): void {
  const el = $('pilotMessage');
  el.hidden = !text;
  el.textContent = text ?? '';
}

/**
 * Keep the same device id across a reload of this tab, so the display re-seats
 * the phone on its existing drone instead of treating it as a stranger.
 */
function deviceIdFor(room: string): string {
  const key = `tilt-drone:device:${room}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const id = `pilot_${Math.random().toString(36).slice(2, 11)}`;
    sessionStorage.setItem(key, id);
    return id;
  } catch {
    return `pilot_${Math.random().toString(36).slice(2, 11)}`;
  }
}

let pilot: EntityHandle | null = null;
let seq = 0;
let throttle = 0;
let flying = false;
let usingTouchStick = false;
const touchStick = { roll: 0, pitch: 0 };

// --- connect -----------------------------------------------------------------

async function join(room: string): Promise<void> {
  show('connectView');
  const deviceId = deviceIdFor(room);
  const network = new WebRTCNetworkEngine(createNetworkConfig(), DATA_CHANNEL_CONFIG, deviceId);
  const session = new Session(network, {
    mode: { connectivity: 'star', authority: 'authoritative' },
    deviceId,
    roles: ROLES,
    entities: [{ role: 'pilot' }],
    maxEntities: { sky: 1, pilot: MAX_PILOTS },
    unreliable: UNRELIABLE,
  });

  // A joiner learns its entity id only when the registry arrives.
  session.onRegistry(() => {
    if (pilot) return;
    const mine = session.localEntityOfRole('pilot');
    if (mine) {
      pilot = session.actAs(mine.entityId);
      pilot.on('hud:{self}', (payload) => renderHud(payload as Hud));
      message(null);
      show('readyView');
    } else if (session.entities.length > 0) {
      $('connectStatus').textContent = 'Someone else is already flying on that screen.';
    }
  });
  session.onPeerFailed(() =>
    message('Could not reach the screen. Try putting both devices on the same Wi-Fi.')
  );

  try {
    await session.initialize();
    await session.join(room);
    $('connectStatus').textContent = 'Found the screen, connecting…';
  } catch (error) {
    $('connectStatus').textContent = `Could not join room ${room}. Check the code on the screen.`;
    console.warn('[tilt-drone] join failed', error);
  }
}

// --- flying ------------------------------------------------------------------

async function startFlying(): Promise<void> {
  const granted = await enableTilt();
  if (granted) {
    calibrateTilt();
  }
  flying = true;
  show('flyView');
  requestWakeLock();
  // If no orientation data shows up (desktop browser, or permission denied),
  // fall back to dragging the stick pad with a finger.
  setTimeout(() => {
    if (!tiltReceiving()) {
      usingTouchStick = true;
      $('flyHint').textContent = granted || !tiltSupported()
        ? 'No tilt sensor found. Drag the circle to steer.'
        : 'Motion access was declined. Drag the circle to steer.';
    }
  }, 800);
}

function currentStick(): { roll: number; pitch: number } {
  return usingTouchStick ? touchStick : tiltStick();
}

function sendLoop(): void {
  if (flying && pilot) {
    const stick = currentStick();
    pilot.write('stick:{self}', { roll: stick.roll, pitch: stick.pitch, throttle, seq: ++seq });
    renderStick(stick);
  }
}

function renderStick(stick: { roll: number; pitch: number }): void {
  // Pitch forward (positive) moves the dot up the screen.
  const dot = $('stickDot');
  dot.style.left = `${50 + stick.roll * 38}%`;
  dot.style.top = `${50 - stick.pitch * 38}%`;
}

function renderHud(hud: Hud): void {
  const best = hud.bestLap === null ? '' : ` · Best ${hud.bestLap.toFixed(1)}s`;
  $('flyHud').textContent = hud.crashed ? 'Crashed! Respawning…' : `Rings ${hud.rings} / ${hud.totalRings}${best}`;
  if (hud.crashed) navigator.vibrate?.(200);
}

let wakeLock: { release: () => Promise<void> } | null = null;
async function requestWakeLock(): Promise<void> {
  try {
    const nav = navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } };
    wakeLock = (await nav.wakeLock?.request('screen')) ?? null;
  } catch {
    wakeLock = null;
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && flying && !wakeLock) requestWakeLock();
  if (document.visibilityState === 'hidden') wakeLock = null;
});

function holdButton(id: string, value: number): void {
  const el = $(id);
  const press = (e: Event): void => {
    e.preventDefault();
    throttle = value;
    el.classList.add('active');
  };
  const release = (e: Event): void => {
    e.preventDefault();
    if (throttle === value) throttle = 0;
    el.classList.remove('active');
  };
  el.addEventListener('pointerdown', press);
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('pointerleave', release);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

function wireTouchStick(): void {
  const pad = $('stickPad');
  let active: number | null = null;
  const update = (e: PointerEvent): void => {
    const r = pad.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 2 - 1;
    const y = ((e.clientY - r.top) / r.height) * 2 - 1;
    const len = Math.hypot(x, y);
    const scale = len > 1 ? 1 / len : 1;
    touchStick.roll = x * scale;
    touchStick.pitch = -y * scale;
  };
  pad.addEventListener('pointerdown', (e) => {
    if (!usingTouchStick) return;
    active = e.pointerId;
    try {
      pad.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already-released pointer; dragging still works without capture.
    }
    update(e);
  });
  pad.addEventListener('pointermove', (e) => {
    if (e.pointerId === active) update(e);
  });
  const end = (e: PointerEvent): void => {
    if (e.pointerId !== active) return;
    active = null;
    touchStick.roll = touchStick.pitch = 0;
  };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
}

// --- boot --------------------------------------------------------------------

function main(): void {
  holdButton('upBtn', 1);
  holdButton('downBtn', -1);
  wireTouchStick();
  $('flyBtn').addEventListener('click', () => void startFlying());
  $('levelBtn').addEventListener('click', () => {
    calibrateTilt();
    $('flyHint').textContent = 'Levelled. This grip is now neutral.';
  });
  $<HTMLFormElement>('joinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $<HTMLInputElement>('codeInput').value.trim().toUpperCase();
    if (!code) return;
    history.replaceState(null, '', `?room=${encodeURIComponent(code)}`);
    void join(code);
  });
  setInterval(sendLoop, STICK_INTERVAL_MS);

  const room = new URLSearchParams(window.location.search).get('room');
  if (room) void join(room.toUpperCase());
  else show('joinView');
}

main();

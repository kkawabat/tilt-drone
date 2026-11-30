# Tilt Drone

Toy drone flight sim. A desktop/monitor shows the world; phones are the
controllers (up to 4, split screen), tilting steers and tapping fires. Fly through a loop of 12 rings for a lap
time. Original game: the world, drone and look are ours.

A static site: Vite + TypeScript + three.js, no framework, no server of its
own. Deployed to GitHub Pages on push to `main` and served at
games.kankawabata.com/tilt-drone/ (the `kkawabat.github.io` custom domain),
the same way as tetris-practice. Linked from the portfolio as an external card
(`url` in `portfolio/apps/new_main/projects_config.py`).

## How phone and screen pair

Through GameWork (kkawabat/gamework), vendored as a git submodule at
`vendor/gamework` and imported from source as `gamework` (Vite alias, tsconfig
path, Jest mapper). GameWork has no runtime deps and no published package yet;
bump the submodule to pick up library changes.

Session shape is GameWork's "PC + mobile": `star` + `authoritative`
(`src/protocol.ts`).

- The display hosts the room, holds the `sky` entity, runs the simulation for
  every drone (`src/sky.ts`, `src/sim.ts`) and draws it (`src/scene.ts`).
- A phone opens `pilot.html?room=CODE` (from the QR), holds a `pilot` entity,
  writes `stick:{self}` at ~30Hz on the unreliable channel, and reads
  `hud:{self}` (reliable, written only on change).
- Engine is built with `dialPolicy: 'host'`, so phones only dial the display.
- The session never locks, so a phone that reloads (same device id, kept in
  sessionStorage) is re-seated on its drone.
- Signaling is the existing Cloud Run service; its public `wss://` URL is set in
  `.github/workflows/deploy.yml`. No GCP credentials belong in this repo.

The display also flies with the keyboard (W/S, A/D, Space/Shift) when no phone
is connected or pairing is unavailable.

## Multiplayer

Shared screen: up to `MAX_PILOTS` (4) phones join one display. Each pilot gets
a slot (lowest free on join) that sets its colour (`PLAYER_COLOURS`), its spot
on the launch pad and its place in the split screen (1 full, 2 side by side,
3–4 in a 2×2 grid; with 3 the spare quarter shows the course from above). While
there is room, a small join QR sits in the corner.

Shooting: tap anywhere on the phone's flying screen (not the buttons, and not
the stick circle when it is the drag stick) to fire; hold to keep firing. The
phone sends a running `shots` count inside its stick packet rather than a
"fire" event, so a lost unreliable packet loses no shots; the display fires the
difference, capped and rate-limited (`src/combat.ts`, `COMBAT`). Bullets are
simulated only on the display, with aim assist toward a drone in a narrow cone
ahead (drones can't aim up or down by hand). A hit downs the drone like a crash;
respawned drones are shielded for `TUNING.spawnShield` seconds. The phone's HUD
gets its slot, hit count and who shot it down.

Remote play (each player on their own screen) is not built. It would mean
several `sky` displays in one room, which is a decision about who owns the
simulation (one display authoritative and the others mirrors, or each
simulating its own drone), plus signaling across rooms. GameWork's star mode
assumes one hub, so that is library work too, not just a config change.

## Layout

- `src/terrain.ts` — height field, pure. Shared by physics and mesh.
- `src/course.ts` — ring positions and pass-through test.
- `src/combat.ts` — bullets, aim assist and hit tests. Pure.
- `src/sim.ts` — drone flight model. Pure; arcade "attitude hold": tilt sets
  target speed and turn rate, let go and it brakes to a hover. Crashes are
  impacts faster than `crashSpeed` along the ground normal.
- `src/tilt.ts` — two-axis tilt from DeviceOrientation, relative to the grip at
  calibration. iOS needs the permission prompt from a tap and HTTPS.
- `src/sky.ts` — display side of the session. `src/display.ts` is its page.
- `src/pilot.ts` — the phone controller. Falls back to a drag stick when there
  is no tilt data.

## Commands

`npm run dev` · `npm test` · `npm run build` (output in `dist/`)

Clone with `--recurse-submodules` (or `git submodule update --init`).
To test pairing locally: `cd vendor/gamework/server && npm ci && npm run build &&
node dist/server/server.js`, then `cp .env.example .env` and `npm run dev`. Phones
need HTTPS for motion sensors, so real tilt only works on the deployed site (or a
local HTTPS tunnel).

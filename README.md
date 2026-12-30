# IRONFALL – 15-player web battleground

## Play online over the internet
Follow DEPLOY.md (free, about 10 minutes, no command line).
Any other Node host with WebSockets also works: build `npm install --include=dev && npm run build`,
start `npm start`. The server reads `PORT`; optional `SEED`, `MAX_ROOMS` (default 20), `LOBBY_SECONDS` (default 45).

The browser build uses seed 1337 (`SEED` in client/src/main.js). If you change the server SEED,
change it there too and rebuild.

## Run it on your own computer (Node.js 18 or newer)
    npm install
    npm run dev          # builds, then serves http://localhost:8080

## Play without a server
Open `dist/ironfall-solo.html` (made by `npm run build`): you against 14 bots.

## How matches work
A room starts 45 s after the first player joins. Empty places are filled with bots, so a match
always has 15. Player 16 opens a new room. People cannot join a match already in progress.

## Controls
WASD move · Shift sprint · Space jump · C crouch · Click fire · Right-click aim · R reload
E swap weapon · H medkit · 1-3 / wheel weapons · G colour grade · M mute · Esc menu
Phones: on-screen stick and buttons.

## Where things are
| Feature | File |
|---|---|
| Hydraulic erosion, island, buildings | shared/map.js |
| Match rules, zone, loot, hit detection, lag compensation | shared/match.js |
| Movement and ray casting (also used for client prediction) | shared/physics.js |
| Bots | shared/bots.js |
| Weapon stats | shared/constants.js |
| Hard-surface models, clear coat, surface erosion shader | client/src/models.js |
| Planar-reflection water, terrain, sky, props | client/src/world.js |
| Muzzle flash, smoke, sparks, tracers, casings, decals | client/src/effects.js |
| Bloom, tone mapping, colour grades | client/src/grading.js |
| Synthesised gun sound and effects | client/src/audio.js |
| Server | server/index.js |

## Test
    npm test             # full bot matches + a 17-client server test

## Not included
Accounts, matchmaking across several servers, voice chat, vehicles you can drive, and serious
anti-cheat (the server decides movement and hits, but cannot detect aim bots).

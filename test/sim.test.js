// Headless: run full bot matches and check the rules hold.
import assert from 'node:assert';
import { Match } from '../shared/match.js';
import { createMap } from '../shared/map.js';

const t0 = Date.now();
const map = createMap(1337);
console.log('map', Date.now() - t0, 'ms', 'colliders', map.colliders.length, 'loot spots', map.lootSpots.length);
assert.deepStrictEqual(map.h.slice(0, 5000), createMap(1337).h.slice(0, 5000), 'map must be deterministic');

for (let run = 0; run < 3; run++) {
  const m = new Match({ map });
  m.drainEvents();
  m.start();
  const kills = {};
  let shots = 0, hits = 0, steps = 0;
  const t = Date.now();
  while (m.state === 'playing' && steps < 30 * 600) {
    m.step(1 / 30); steps++;
    for (const e of m.drainEvents()) {
      if (e.type === 'kill') kills[e.w] = (kills[e.w] || 0) + 1;
      if (e.type === 'shot') shots++;
      if (e.type === 'hit') hits++;
    }
    for (const p of m.players.values()) assert(Number.isFinite(p.x + p.y + p.z), 'bad position');
  }
  assert.equal(m.players.size, 15);
  assert.equal(m.state, 'ended', 'match must finish');
  console.log(`match ${run + 1}: ${(steps / 30).toFixed(0)}s game time, ${((Date.now() - t) / steps).toFixed(2)} ms/tick, shots ${shots}, hits ${hits}, deaths by`, kills);
}
// a silent human falls from the drop, and the lobby restarts after a win
const m = new Match({ map, lobbySeconds: 1 });
const me = m.addPlayer('Idle');
for (let i = 0; i < 40; i++) m.step(1 / 30);
assert.equal(m.state, 'playing');
for (let i = 0; i < 30 * 15; i++) m.step(1 / 30);
assert(!me.chute, 'idle player must land');
let guard = 0;
while (m.state === 'playing' && guard++ < 30 * 600) m.step(1 / 30);
for (let i = 0; i < 30 * 13; i++) { m.step(1 / 30); if (m.state === 'lobby') break; }
assert.equal(m.state, 'lobby');
assert.equal(m.players.size, 1, 'bots are cleared for the next lobby');
console.log('sim OK');

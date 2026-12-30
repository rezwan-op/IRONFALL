// 17 real WebSocket clients: 15 fill one match, the rest go to a second room.
import assert from 'node:assert';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';

const srv = startServer({ port: 0, lobbySeconds: 1 });
await new Promise(r => srv.server.on('listening', r));
const url = `ws://localhost:${srv.server.address().port}`;

function client(i) {
  const c = { ws: new WebSocket(url), snaps: 0, bytes: 0 };
  c.ws.on('open', () => c.ws.send(JSON.stringify({ type: 'join', name: 'T' + i })));
  c.ws.on('message', d => {
    const m = JSON.parse(d);
    if (m.type === 'welcome') c.id = m.id;
    if (m.type === 'snap') { c.snaps++; c.bytes += d.length; c.wire = c.ws._socket.bytesRead; c.self = m.self; c.state = m.state; }
  });
  return c;
}
const clients = [];
for (let i = 0; i < 17; i++) { clients.push(client(i)); await new Promise(r => setTimeout(r, 15)); }
await new Promise(r => setTimeout(r, 1800));
assert.equal(srv.rooms.size, 2, 'the 16th player must open a second room');
assert.deepStrictEqual([...srv.rooms].map(r => r.clients.size), [15, 2]);
assert.equal(clients[0].state.players.length, 15);
assert.equal(clients[16].state.players.length, 15, 'second room is topped up with bots');

let seq = 0;
const x0 = clients[0].self.x, z0 = clients[0].self.z;
const timer = setInterval(() => {
  seq++;
  for (const c of clients) c.ws.send(JSON.stringify({ type: 'input', cmd: { seq, dt: 1 / 30, mx: 0, mz: 1, yaw: 0, pitch: 0, b: 4 } }));
}, 33);
await new Promise(r => setTimeout(r, 2000));
clearInterval(timer);
const c = clients[0];
assert(c.self.ack > 30, 'inputs are acknowledged');
assert(Math.hypot(c.self.x - x0, c.self.z - z0) > 5, 'player moved');
console.log(`server OK: 2 rooms, ${(c.bytes / c.snaps).toFixed(0)} B per snapshot, ${(c.wire / c.snaps).toFixed(0)} B on the wire, ack ${c.self.ack}`);
for (const k of clients) k.ws.close();
await new Promise(r => setTimeout(r, 300));
assert.equal(srv.rooms.size, 0, 'empty rooms are removed');
srv.close();

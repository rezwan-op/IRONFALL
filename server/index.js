// Game server: serves the built client and runs authoritative 15-player matches over WebSocket.
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Match } from '../shared/match.js';
import { createMap } from '../shared/map.js';
import { MAX_PLAYERS, TICK_RATE, SNAP_RATE, LOBBY_SECONDS } from '../shared/constants.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const FILES = new Set(['/index.html', '/game.js']);

export function startServer({ port = Number(process.env.PORT) || 8080, lobbySeconds = Number(process.env.LOBBY_SECONDS) || LOBBY_SECONDS } = {}) {
  const seed = Number(process.env.SEED) || 1337;
  const map = createMap(seed);
  const rooms = new Set();
  const maxRooms = Number(process.env.MAX_ROOMS) || 20;

  const server = http.createServer(async (req, res) => {
    let url = (req.url || '/').split('?')[0];
    if (url === '/health') { res.end(JSON.stringify({ rooms: rooms.size, players: [...rooms].reduce((n, r) => n + r.clients.size, 0) })); return; }
    if (url === '/') url = '/index.html';
    if (!FILES.has(url)) { res.writeHead(404); res.end('not found'); return; }
    try {
      const body = await readFile(path.join(root, url));
      const headers = { 'Content-Type': TYPES[path.extname(url)], 'Cache-Control': 'no-cache' };
      // hosts bill bandwidth, so compress and let browsers revalidate instead of re-downloading
      headers.ETag = `"${createHash('sha1').update(body).digest('base64url')}"`;
      if (req.headers['if-none-match'] === headers.ETag) { res.writeHead(304, headers); res.end(); return; }
      if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) { headers['Content-Encoding'] = 'gzip'; res.writeHead(200, headers); res.end(gzipSync(body)); return; }
      res.writeHead(200, headers);
      res.end(body);
    } catch { res.writeHead(500); res.end('Run "npm run build" first.'); }
  });

  const wss = new WebSocketServer({
    server, maxPayload: 2048,
    perMessageDeflate: { threshold: 200, serverMaxWindowBits: 12, zlibDeflateOptions: { level: 3, memLevel: 6 } },
  });
  const send = (ws, msg) => { if (ws.readyState === 1 && ws.bufferedAmount < 1 << 20) ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); };

  function findRoom() {
    for (const r of rooms) if (r.match.state === 'lobby' && r.clients.size < MAX_PLAYERS) return r;
    if (rooms.size >= maxRooms) return null;
    const room = { match: new Match({ seed, map, lobbySeconds }), clients: new Map() };
    room.match.drainEvents();
    rooms.add(room);
    return room;
  }

  wss.on('connection', ws => {
    let room = null, id = 0, count = 0, windowStart = Date.now();
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => {});
    ws.on('message', data => {
      const now = Date.now();
      if (now - windowStart > 1000) { windowStart = now; count = 0; }
      if (++count > 150) return;                       // flood guard
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'join' && !room) {
        const r = findRoom();
        const name = typeof msg.name === 'string' ? msg.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() : '';
        const p = r && r.match.addPlayer(name || 'Player');
        if (!p) { send(ws, { type: 'full' }); return; }
        room = r; id = p.id;
        room.clients.set(id, ws);
        send(ws, { type: 'welcome', id, seed, names: room.match.names(), loot: [...room.match.loot.values()], state: room.match.publicState() });
      } else if (msg.type === 'input' && room) {
        const c = msg.cmd;
        if (!c || ![c.seq, c.dt, c.mx, c.mz, c.yaw, c.pitch, c.b].every(Number.isFinite)) return;
        room.match.queueInput(id, {
          seq: c.seq, dt: c.dt, mx: Math.max(-1, Math.min(1, c.mx)), mz: Math.max(-1, Math.min(1, c.mz)),
          yaw: c.yaw, pitch: c.pitch, b: c.b | 0, sw: Number.isInteger(c.sw) ? c.sw : undefined,
          vt: Number.isFinite(c.vt) ? c.vt : undefined,
        });
      } else if (msg.type === 'ping') send(ws, { type: 'pong', t: msg.t });
    });
    ws.on('close', () => {
      if (!room) return;
      room.clients.delete(id);
      room.match.removePlayer(id);
      if (!room.clients.size) rooms.delete(room);
    });
  });

  let last = process.hrtime.bigint(), acc = 0, snapAcc = 0;
  const loop = setInterval(() => {
    const now = process.hrtime.bigint();
    acc = Math.min(acc + Number(now - last) / 1e9, 0.25);
    last = now;
    const dt = 1 / TICK_RATE;
    while (acc >= dt) {
      acc -= dt; snapAcc += dt;
      for (const r of rooms) r.match.step(dt);
      if (snapAcc >= 1 / SNAP_RATE - 1e-9) {
        snapAcc -= 1 / SNAP_RATE;
        for (const r of rooms) {
          const events = r.match.drainEvents();
          const state = r.match.publicState();
          const names = events.some(e => e.type === 'start' || e.type === 'reset') || r.clients.size !== r.named ? r.match.names() : undefined;
          r.named = r.clients.size;
          const shared = JSON.stringify({ state, events, names }).slice(1);
          for (const [pid, ws] of r.clients) send(ws, `{"type":"snap","self":${JSON.stringify(r.match.selfState(pid))},${shared}`);
        }
      }
    }
  }, 1000 / TICK_RATE / 2);

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      ws.isAlive = false; ws.ping();
    }
  }, 15000);

  server.listen(port);
  return {
    server, rooms,
    close() { clearInterval(loop); clearInterval(heartbeat); for (const ws of wss.clients) ws.terminate(); server.close(); },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { server } = startServer();
  server.on('listening', () => console.log(`IRONFALL running on http://localhost:${server.address().port}`));
}

// Two transports with one message protocol: a real server, or a match run inside the browser.
import { Match } from '../../shared/match.js';
import { TICK_RATE } from '../../shared/constants.js';

export function onlineTransport(url, name, onMessage, onClose) {
  const ws = new WebSocket(url);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'join', name }));
  ws.onmessage = e => onMessage(JSON.parse(e.data));
  ws.onclose = () => onClose();
  return {
    online: true,
    send(cmd) { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'input', cmd })); },
    update() {},
  };
}

export function localTransport(map, name, onMessage) {
  const match = new Match({ map, lobbySeconds: 4 });
  match.drainEvents();
  const me = match.addPlayer(name || 'You');
  let acc = 0;
  onMessage({ type: 'welcome', id: me.id, seed: map.seed, names: match.names(), loot: [...match.loot.values()], state: match.publicState() });
  return {
    online: false,
    match,
    send(cmd) { match.queueInput(me.id, cmd); },
    update(dt) {
      acc = Math.min(acc + dt, 0.2);
      let stepped = false;
      while (acc >= 1 / TICK_RATE) { acc -= 1 / TICK_RATE; match.step(1 / TICK_RATE); stepped = true; }
      if (!stepped) return;
      const events = match.drainEvents();
      const names = events.some(e => e.type === 'start' || e.type === 'reset') ? match.names() : undefined;
      onMessage({ type: 'snap', self: match.selfState(me.id), state: match.publicState(), events, names });
    },
  };
}

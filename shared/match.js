// Authoritative match logic: lobby -> drop -> shrinking zone -> last one standing.
import { MAX_PLAYERS, WEAPONS, ZONE_PHASES, ZONE_START_RADIUS, LOBBY_SECONDS, END_SECONDS, BTN } from './constants.js';
import { createMap, heightAt } from './map.js';
import { movePlayer, rayWorld, rayBox, spreadDir, aimDir, eyeHeight, STAND, CROUCHED, RADIUS } from './physics.js';
import { botThink } from './bots.js';

const BOT_NAMES = ['Viper', 'Ghost', 'Raven', 'Mako', 'Onyx', 'Saber', 'Koda', 'Nyx', 'Bruno', 'Echo', 'Falcon', 'Juno', 'Rook', 'Tiger', 'Zed', 'Kestrel'];
const round = v => Math.round(v * 100) / 100;

export class Match {
  constructor({ seed = 1337, lobbySeconds = LOBBY_SECONDS, map } = {}) {
    this.seed = seed;
    this.map = map || createMap(seed);
    this.lobbySeconds = lobbySeconds;
    this.players = new Map();
    this.nextId = 1;
    this.events = [];
    this.reset();
  }

  reset() {
    this.state = 'lobby';
    this.time = 0;
    this.timer = this.lobbySeconds;
    this.loot = new Map();
    this.nextLoot = 1;
    this.winner = null;
    for (const [id, p] of this.players) if (p.bot) this.players.delete(id);
    this.zone = { x: 0, z: 0, r: ZONE_START_RADIUS, from: null, to: null, phase: 0, stage: 'wait', t: ZONE_PHASES[0].wait, dps: 1 };
    this.spawnLoot();
    let i = 0;
    for (const p of this.players.values()) this.spawn(p, i++);
    this.events.push({ type: 'reset' });
  }

  spawnLoot() {
    const table = ['rifle', 'rifle', 'rifle', 'smg', 'smg', 'smg', 'shotgun', 'shotgun', 'sniper'];
    for (const [x, y, z] of this.map.lootSpots) {
      const r = Math.random();
      if (r < 0.5) {
        const w = table[(Math.random() * table.length) | 0];
        this.addLoot('weapon', x, y, z, w);
        this.addLoot('ammo', x + 0.7, y, z + 0.3, WEAPONS[w].ammo);
      } else if (r < 0.68) this.addLoot('medkit', x, y, z);
      else if (r < 0.84) this.addLoot('armor', x, y, z);
      else this.addLoot('ammo', x, y, z, ['light', 'medium', 'shell', 'heavy'][(Math.random() * 4) | 0]);
    }
  }

  addLoot(kind, x, y, z, w) {
    const item = { id: this.nextLoot++, kind, w, x: round(x), y: round(y), z: round(z) };
    this.loot.set(item.id, item);
    this.events.push({ type: 'lootAdd', item });
    return item;
  }

  addPlayer(name, bot = false) {
    if (this.players.size >= MAX_PLAYERS) {
      const b = bot ? null : [...this.players.values()].find(p => p.bot);
      if (!b || this.state !== 'lobby') return null;
      this.players.delete(b.id);
    }
    const p = { id: this.nextId++, name: String(name || 'Player').slice(0, 16), bot };
    this.players.set(p.id, p);
    this.spawn(p, this.players.size - 1);
    return p;
  }

  removePlayer(id) {
    const p = this.players.get(id);
    if (!p) return;
    if (this.state === 'playing' && p.alive) this.kill(p, null, 'left');
    this.players.delete(id);
  }

  spawn(p, index) {
    const a = (index / MAX_PLAYERS) * Math.PI * 2 + this.time, r = 55 + Math.random() * 80;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    Object.assign(p, {
      x, z, y: heightAt(this.map, x, z) + 0.1, vx: 0, vy: 0, vz: 0, yaw: Math.atan2(x, z), pitch: -0.2,
      ground: true, crouch: false, chute: false, alive: true, hp: 100, armor: 0, medkits: 1,
      slots: [{ id: 'pistol', mag: WEAPONS.pistol.mag }], cur: 0,
      ammo: { light: 36, medium: 0, shell: 0, heavy: 0 },
      cooldown: 0, reloading: 0, healing: 0, prevB: 0, kills: 0, damage: 0, place: 0,
      queue: [], budget: 0, ack: 0, history: [], moving: false, brain: null,
    });
  }

  start() {
    let n = this.players.size;
    for (let i = 0; n < MAX_PLAYERS; i++, n++) this.addPlayer(BOT_NAMES[i % BOT_NAMES.length], true);
    this.state = 'playing';
    this.time = 0;
    let i = 0;
    for (const p of this.players.values()) {
      this.spawn(p, i++);
      p.y = 75 + Math.random() * 6;
      p.ground = false;
      p.chute = true;
    }
    this.events.push({ type: 'start' });
  }

  get aliveCount() {
    let n = 0;
    for (const p of this.players.values()) if (p.alive) n++;
    return n;
  }

  queueInput(id, cmd) {
    const p = this.players.get(id);
    if (p && p.queue.length < 90) p.queue.push(cmd);
  }

  step(dt) {
    this.time += dt;
    if (this.state === 'lobby') {
      if ([...this.players.values()].some(p => !p.bot)) this.timer -= dt;
      else this.timer = this.lobbySeconds;
      if (this.timer <= 0) this.start();
    }

    for (const p of this.players.values()) {
      if (p.bot) {
        if (p.alive && this.state === 'playing') this.runCommand(p, botThink(this, p, dt), dt);
        continue;
      }
      // time budget stops a client from moving faster by sending more input
      p.budget = Math.min(p.budget + dt, 0.3);
      while (p.queue.length && p.budget > 0) {
        const cmd = p.queue.shift();
        const cdt = Math.min(0.05, Math.max(0, cmd.dt || 0));
        p.budget -= cdt;
        p.ack = cmd.seq;
        if (p.alive) this.runCommand(p, cmd, cdt);
      }
      // a silent client (background tab, lag, cheat) still falls and stays in the world
      if (p.alive && p.budget >= 0.29) {
        p.budget -= dt;
        this.runCommand(p, { seq: p.ack, mx: 0, mz: 0, yaw: p.yaw, pitch: p.pitch, b: 0 }, dt);
      }
    }
    for (const p of this.players.values()) {
      p.history.push({ t: this.time, x: p.x, y: p.y, z: p.z, crouch: p.crouch });
      while (p.history.length && this.time - p.history[0].t > 1) p.history.shift();
    }

    if (this.state === 'playing') {
      this.stepZone(dt);
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const d = Math.hypot(p.x - this.zone.x, p.z - this.zone.z);
        if (d > this.zone.r && !p.chute) {
          p.hp -= this.zone.dps * dt;
          if (p.hp <= 0) this.kill(p, null, 'zone');
        }
      }
      if (this.aliveCount <= 1) {
        const w = [...this.players.values()].find(p => p.alive);
        if (w) { w.place = 1; this.winner = w.id; }
        this.state = 'ended';
        this.timer = END_SECONDS;
        this.events.push({ type: 'end', winner: w ? w.id : 0, name: w ? w.name : '' });
      }
    } else if (this.state === 'ended') {
      this.timer -= dt;
      if (this.timer <= 0) this.reset();
    }
  }

  stepZone(dt) {
    const z = this.zone;
    if (z.phase >= ZONE_PHASES.length) return;
    const ph = ZONE_PHASES[z.phase];
    if (!z.to) {
      const room = Math.max(0, Math.min(z.r, 130) - ph.radius) * 0.8;
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * room;
      z.to = { x: z.x + Math.cos(a) * d, z: z.z + Math.sin(a) * d, r: ph.radius };
    }
    z.t -= dt;
    if (z.stage === 'wait' && z.t <= 0) {
      z.stage = 'shrink'; z.t = ph.shrink; z.from = { x: z.x, z: z.z, r: z.r }; z.dps = ph.dps;
      this.events.push({ type: 'zone' });
    } else if (z.stage === 'shrink') {
      const k = Math.min(1, 1 - z.t / ph.shrink);
      z.x = z.from.x + (z.to.x - z.from.x) * k;
      z.z = z.from.z + (z.to.z - z.from.z) * k;
      z.r = z.from.r + (z.to.r - z.from.r) * k;
      if (z.t <= 0) {
        z.phase++; z.stage = 'wait'; z.to = null;
        z.t = z.phase < ZONE_PHASES.length ? ZONE_PHASES[z.phase].wait : 0;
        if (z.phase >= ZONE_PHASES.length) z.dps = 20;
      }
    }
    if (z.phase >= ZONE_PHASES.length) z.r = Math.max(0, z.r - dt);
  }

  runCommand(p, cmd, dt) {
    p.yaw = cmd.yaw; p.pitch = Math.max(-1.5, Math.min(1.5, cmd.pitch));
    const wasChute = p.chute;
    movePlayer(this.map, p, cmd, dt);
    if (wasChute && !p.chute) this.events.push({ type: 'land', id: p.id });
    p.moving = Math.hypot(p.vx, p.vz) > 0.8;

    const b = cmd.b, pressed = b & ~p.prevB;
    p.prevB = b;
    const slot = p.slots[p.cur], W = WEAPONS[slot.id];
    p.cooldown = Math.max(0, p.cooldown - dt);

    if (cmd.sw !== undefined && cmd.sw !== p.cur && p.slots[cmd.sw]) {
      p.cur = cmd.sw; p.reloading = 0; p.healing = 0; p.cooldown = 0.35;
      return;
    }
    if (p.reloading > 0) {
      p.reloading -= dt;
      if (p.reloading <= 0) {
        const take = Math.min(W.mag - slot.mag, p.ammo[W.ammo]);
        slot.mag += take; p.ammo[W.ammo] -= take; p.reloading = 0;
      }
    }
    if (p.healing > 0) {
      p.healing -= dt;
      if (p.healing <= 0) { p.hp = Math.min(100, p.hp + 65); p.medkits--; p.healing = 0; }
    }
    if (pressed & BTN.USE) this.useItem(p);
    this.autoPickup(p);
    if (p.chute || this.state !== 'playing') return;

    if (pressed & BTN.HEAL && p.medkits > 0 && p.hp < 100 && !p.healing) { p.healing = 2.5; p.reloading = 0; this.events.push({ type: 'heal', id: p.id }); }
    const wantReload = pressed & BTN.RELOAD || (slot.mag === 0 && b & BTN.FIRE);
    if (wantReload && !p.reloading && slot.mag < W.mag && p.ammo[W.ammo] > 0) {
      p.reloading = W.reload; p.healing = 0;
      this.events.push({ type: 'reload', id: p.id });
    }
    if (b & BTN.FIRE && (W.auto || pressed & BTN.FIRE) && p.cooldown <= 0.001 && !p.reloading) {
      if (slot.mag <= 0) { if (pressed & BTN.FIRE) this.events.push({ type: 'dry', id: p.id }); return; }
      slot.mag--; p.cooldown = W.interval; p.healing = 0;
      this.fire(p, slot.id, cmd);
    }
  }

  // positions of other players as the shooter saw them (lag compensation)
  rewound(p, t) {
    if (t === undefined || t >= this.time) return p;
    t = Math.max(t, this.time - 0.35);
    for (let i = p.history.length - 1; i >= 0; i--) if (p.history[i].t <= t) return p.history[i];
    return p.history[0] || p;
  }

  fire(p, wid, cmd) {
    const W = WEAPONS[wid];
    const ox = p.x, oy = p.y + eyeHeight(p), oz = p.z;
    let spread = cmd.b & BTN.ADS ? W.ads : W.spread;
    if (!p.ground) spread += 0.04;
    else if (p.moving && !(cmd.b & BTN.ADS)) spread *= 1.35;
    if (p.crouch) spread *= 0.7;
    const hits = [];
    const hurt = new Map();
    for (let n = 0; n < W.pellets; n++) {
      const [dx, dy, dz] = spreadDir(cmd.yaw, cmd.pitch, spread);
      const wall = rayWorld(this.map, ox, oy, oz, dx, dy, dz, W.range);
      let best = wall.t, victim = null, head = false;
      for (const q of this.players.values()) {
        if (q === p || !q.alive) continue;
        const r = this.rewound(q, p.bot ? undefined : cmd.vt);
        const hgt = r.crouch ? CROUCHED : STAND;
        const body = rayBox(ox, oy, oz, dx, dy, dz, r.x - RADIUS, r.y, r.z - RADIUS, r.x + RADIUS, r.y + hgt - 0.36, r.z + RADIUS);
        const skull = rayBox(ox, oy, oz, dx, dy, dz, r.x - 0.2, r.y + hgt - 0.36, r.z - 0.2, r.x + 0.2, r.y + hgt + 0.04, r.z + 0.2);
        if (body && body.t < best) { best = body.t; victim = q; head = false; }
        if (skull && skull.t < best) { best = skull.t; victim = q; head = true; }
      }
      const end = [round(ox + dx * best), round(oy + dy * best), round(oz + dz * best)];
      if (victim) {
        let dmg = W.dmg * (head ? 2 : 1);
        if (best > W.range * 0.5) dmg *= 1 - 0.4 * Math.min(1, (best - W.range * 0.5) / (W.range * 0.5));
        if (p.bot) dmg *= 0.7;
        const h = hurt.get(victim) || { dmg: 0, head: false };
        h.dmg += dmg; h.head ||= head;
        hurt.set(victim, h);
        hits.push([...end, 'flesh', 0, 0, 0]);
      } else if (wall.mat) hits.push([...end, wall.mat, ...wall.n]);
      else hits.push([...end, 'none', 0, 0, 0]);
    }
    this.events.push({ type: 'shot', id: p.id, w: wid, o: [round(ox), round(oy), round(oz)], hits });
    for (const [victim, h] of hurt) this.damage(victim, h.dmg, p, wid, h.head);
  }

  damage(v, dmg, by, wid, head) {
    if (!v.alive || this.state !== 'playing') return;
    let real = dmg;
    if (v.armor > 0) {
      const absorbed = Math.min(v.armor, dmg * 0.55);
      v.armor -= absorbed; real -= absorbed;
    }
    v.hp -= real;
    by.damage += dmg;
    if (v.bot && v.brain) { v.brain.alert = by.id; v.brain.alertT = 4; }
    this.events.push({ type: 'hit', target: v.id, by: by.id, dmg: Math.round(dmg), head, from: [round(by.x), round(by.z)] });
    if (v.hp <= 0) this.kill(v, by, wid, head);
  }

  kill(v, by, wid, head = false) {
    v.place = this.aliveCount;
    v.alive = false; v.hp = 0; v.chute = false;
    if (by) by.kills++;
    this.events.push({ type: 'kill', victim: v.id, vname: v.name, killer: by ? by.id : 0, kname: by ? by.name : '', w: wid, head, place: v.place });
    const y = heightAt(this.map, v.x, v.z), gy = Math.max(y, v.y);
    let off = 0;
    const drop = (kind, w) => { const a = off++ * 1.9; this.addLoot(kind, v.x + Math.cos(a) * 0.9, gy, v.z + Math.sin(a) * 0.9, w); };
    for (const s of v.slots) if (s.id !== 'pistol') { drop('weapon', s.id); drop('ammo', WEAPONS[s.id].ammo); }
    if (v.medkits > 0) drop('medkit');
  }

  removeLoot(id, by) {
    this.loot.delete(id);
    this.events.push({ type: 'lootRemove', id, by });
  }

  autoPickup(p) {
    for (const it of this.loot.values()) {
      const dx = it.x - p.x, dz = it.z - p.z;
      if (dx * dx + dz * dz > 1.7 || Math.abs(it.y - p.y) > 1.6) continue;
      if (it.kind === 'ammo') {
        const w = Object.values(WEAPONS).find(w => w.ammo === it.w);
        p.ammo[it.w] += w.pack; this.removeLoot(it.id, p.id);
      } else if (it.kind === 'medkit' && p.medkits < 4) { p.medkits++; this.removeLoot(it.id, p.id); }
      else if (it.kind === 'armor' && p.armor < 100) { p.armor = 100; this.removeLoot(it.id, p.id); }
      else if (it.kind === 'weapon' && p.slots.length < 3 && !p.slots.some(s => s.id === it.w)) this.takeWeapon(p, it);
    }
  }

  takeWeapon(p, it) {
    const slot = { id: it.w, mag: WEAPONS[it.w].mag };
    if (p.slots.some(s => s.id === it.w)) return;
    if (p.slots.length < 3) {
      p.slots.push(slot);
      if (p.slots[p.cur].id === 'pistol') { p.cur = p.slots.length - 1; p.reloading = 0; p.cooldown = 0.35; }
    } else {
      const i = p.cur === 0 ? 1 : p.cur;      // never drop the pistol
      this.addLoot('weapon', p.x, p.y, p.z + 1.6, p.slots[i].id);
      p.slots[i] = slot; p.cur = i; p.reloading = 0; p.cooldown = 0.35;
    }
    this.removeLoot(it.id, p.id);
  }

  useItem(p) {
    let best = null, bd = 6;
    for (const it of this.loot.values()) {
      if (it.kind !== 'weapon' || p.slots.some(s => s.id === it.w)) continue;
      const d = (it.x - p.x) ** 2 + (it.z - p.z) ** 2;
      if (d < bd && Math.abs(it.y - p.y) < 1.8) { bd = d; best = it; }
    }
    if (best) this.takeWeapon(p, best);
  }

  // ---- serialisation ----
  publicState() {
    const z = this.zone;
    return {
      t: this.time, state: this.state, timer: this.timer, alive: this.aliveCount, winner: this.winner,
      zone: { x: round(z.x), z: round(z.z), r: round(z.r), t: round(z.t), stage: z.stage, phase: z.phase, to: z.to && { x: round(z.to.x), z: round(z.to.z), r: z.to.r } },
      players: [...this.players.values()].map(p => [
        p.id, round(p.x), round(p.y), round(p.z), round(p.yaw), round(p.pitch),
        (p.alive ? 1 : 0) | (p.crouch ? 2 : 0) | (p.chute ? 4 : 0) | (p.ground ? 8 : 0) | (p.reloading ? 16 : 0),
        p.slots[p.cur].id, p.kills,
      ]),
    };
  }
  selfState(id) {
    const p = this.players.get(id);
    if (!p) return null;
    return {
      x: p.x, y: p.y, z: p.z, vx: p.vx, vy: p.vy, vz: p.vz, ground: p.ground, crouch: p.crouch, chute: p.chute, alive: p.alive,
      hp: Math.ceil(p.hp), armor: Math.ceil(p.armor), medkits: p.medkits, slots: p.slots.map(s => ({ ...s })), cur: p.cur,
      ammo: { ...p.ammo }, reloading: p.reloading, healing: p.healing, kills: p.kills, damage: Math.round(p.damage), place: p.place, ack: p.ack,
    };
  }
  names() { return [...this.players.values()].map(p => [p.id, p.name, p.bot]); }
  drainEvents() { const e = this.events; this.events = []; return e; }
}

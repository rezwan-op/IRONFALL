import * as THREE from 'three';
import { createMap, heightAt, WORLD, WATER_LEVEL } from '../../shared/map.js';
import { movePlayer, rayWorld, spreadDir, aimDir } from '../../shared/physics.js';
import { WEAPONS, BTN } from '../../shared/constants.js';
import { createMaterials, buildWeapon, buildSoldier } from './models.js';
import { createWorld, createEnvironment, SUN_DIR } from './world.js';
import { createEffects, createFlash } from './effects.js';
import { createPipeline, GRADES } from './grading.js';
import { createAudio } from './audio.js';
import { onlineTransport, localTransport } from './net.js';

const $ = id => document.getElementById(id);
const SEED = 1337;
const INTERP = 0.1;
const CMD_DT = 1 / 60;
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};
const QUALITY = {
  low: { ratio: 0.75, shadows: 0, reflection: 256, bloom: false, msaa: 0, grass: false },
  medium: { ratio: 1, shadows: 1024, reflection: 512, bloom: true, msaa: 2, grass: true },
  high: { ratio: 1.6, shadows: 2048, reflection: 1024, bloom: true, msaa: 4, grass: true },
};

const touch = matchMedia('(pointer: coarse)').matches;
$('name').value = store.get('name', '');
$('sens').value = store.get('sens', '1');
$('quality').value = store.get('quality', touch ? 'low' : 'medium');
for (const g of Object.keys(GRADES)) $('grade').add(new Option(g, g));
$('grade').value = store.get('grade', 'Tactical');
const onlineCapable = location.protocol.startsWith('http') && !window.__SOLO__;
if (!onlineCapable) { $('online').classList.add('hidden'); $('solo').classList.add('go'); }

const audio = createAudio();
let G = null;        // renderer + world, built on first play
let S = null;        // state of the current match

// ---------------------------------------------------------------- graphics setup
function setupGraphics() {
  const quality = QUALITY[$('quality').value];
  const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio * quality.ratio, quality.ratio < 1 ? quality.ratio : 2));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  renderer.shadowMap.enabled = quality.shadows > 0;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.08, 1500);
  camera.rotation.order = 'YXZ';
  const map = createMap(SEED);
  const M = createMaterials();
  const world = createWorld(scene, renderer, map, M, quality);
  const effects = createEffects(scene, map);

  const viewScene = new THREE.Scene();
  const viewCamera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.01, 10);
  viewScene.environment = createEnvironment(renderer);
  viewScene.add(new THREE.HemisphereLight(0xcfe0f5, 0x40362a, 0.9));
  const key = new THREE.DirectionalLight(0xffe2bc, 2.2);
  viewScene.add(key, viewCamera);
  const flashLight = new THREE.PointLight(0xffa040, 0, 3);
  viewCamera.add(flashLight);

  const vm = new THREE.Group();
  viewCamera.add(vm);
  vm.scale.setScalar(0.82);
  const guns = {};
  for (const id of Object.keys(WEAPONS)) {
    const g = buildWeapon(id, M);
    const hands = new THREE.Group();
    const sleeve = new THREE.BoxGeometry(0.075, 0.075, 0.34);
    const right = new THREE.Mesh(sleeve, M.cloth); right.position.set(0.07, -0.13, 0.17); right.rotation.set(0.45, 0.38, 0);
    const glove = new THREE.BoxGeometry(0.07, 0.07, 0.09);
    const rg = new THREE.Mesh(glove, M.polymer); rg.position.set(0.012, -0.055, 0.035);
    hands.add(right, rg);
    if (id !== 'pistol') {
      const lg = new THREE.Mesh(glove, M.polymer); lg.position.set(-0.035, -0.005, -0.31);
      const left = new THREE.Mesh(sleeve, M.cloth); left.position.set(-0.15, -0.09, -0.17); left.rotation.set(0.33, -0.8, 0);
      hands.add(lg, left);
    }
    g.add(hands); g.visible = false; vm.add(g); guns[id] = g;
  }
  const vmFlash = createFlash();
  viewCamera.add(vmFlash);

  const pipeline = createPipeline(renderer, scene, camera, viewScene, viewCamera, quality);
  pipeline.setGrade($('grade').value);
  const templates = [0xc8502e, 0x2f78b7, 0xd9a321, 0x5f9e4f, 0x8a5bc4].map(c => buildSoldier(M, c));
  const worldGuns = Object.fromEntries(Object.keys(WEAPONS).map(id => [id, buildWeapon(id, M)]));

  G = { renderer, scene, camera, map, M, world, effects, viewScene, viewCamera, key, vm, guns, vmFlash, flashLight, pipeline, templates, worldGuns, quality };
  resize();
  const mm = document.createElement('canvas');       // minimap background
  mm.width = mm.height = 360;
  const g = mm.getContext('2d'), img = g.createImageData(360, 360);
  for (let j = 0; j < 360; j++) for (let i = 0; i < 360; i++) {
    const x = i - 180, z = j - 180, h = heightAt(map, x, z), shade = (h - heightAt(map, x - 2, z - 2)) * 26;
    const base = h < WATER_LEVEL ? [34, 70, 96] : h < 1 ? [150, 136, 100] : [70 + h * 4, 90 + h * 3, 55 + h * 3.5];
    img.data.set([base[0] + shade, base[1] + shade, base[2] + shade, 255], (j * 360 + i) * 4);
  }
  g.putImageData(img, 0, 0);
  g.fillStyle = '#c9ccd0';
  for (const p of map.props) if (['roof', 'container', 'apc', 'platform'].includes(p.type)) g.fillRect(p.x + 180 - p.sx / 2, p.z + 180 - p.sz / 2, p.sx, p.sz);
  g.fillStyle = '#fff'; g.font = 'bold 9px sans-serif'; g.textAlign = 'center';
  for (const p of map.pois) g.fillText(p.name, p.x + 180, p.z + 180 - p.r * 0.7);
  G.minimap = mm;
}

function resize() {
  if (!G) return;
  G.renderer.setSize(innerWidth, innerHeight, false);
  G.pipeline.resize(innerWidth, innerHeight);
  for (const c of [G.camera, G.viewCamera]) { c.aspect = innerWidth / innerHeight; c.updateProjectionMatrix(); }
}
addEventListener('resize', resize);

// ---------------------------------------------------------------- match session
function newSession() {
  return {
    id: 0, net: null, names: new Map(), others: new Map(), loot: new Map(), pub: null, self: null,
    p: { x: 0, y: 10, z: 0, vx: 0, vy: 0, vz: 0, ground: true, crouch: false, chute: false },
    prev: new THREE.Vector3(), err: new THREE.Vector3(), eye: 1.62, seq: 0, pending: [], shots: [], acc: 0,
    offset: null, yaw: 0, pitch: -0.15, cur: 0, cooldown: 0, prevB: 0, swap: undefined, recoil: 0, kick: 0, ads: 0, bob: 0,
    damage: 0, marker: 0, dirT: 0, dirFrom: [0, 0], spectate: 0, bannerT: 0, banner: '', stepT: 0, oriented: false,
  };
}

function start(mode) {
  const name = $('name').value.trim() || 'Rookie';
  store.set('name', name); store.set('quality', $('quality').value); store.set('grade', $('grade').value); store.set('sens', $('sens').value);
  audio.init();
  $('status').textContent = 'Building the island…';
  $('solo').disabled = $('online').disabled = true;
  setTimeout(() => {
    try {
      if (!G) setupGraphics();
      S = newSession();
      const onMessage = m => { if (S) handle(m); };
      if (mode === 'online') {
        const session = S;
        S.net = onlineTransport(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`, name, onMessage, () => { if (S === session) leave('Connection to the server was lost.'); });
      } else S.net = localTransport(G.map, name, onMessage);
      $('status').textContent = '';
      showGame();
    } catch (e) {
      console.error(e);
      $('status').textContent = 'Could not start: ' + e.message;
    }
    $('solo').disabled = $('online').disabled = false;
  }, 40);
}

function showGame() {
  $('menu').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (touch) { $('touch').classList.remove('hidden'); $('help').classList.add('hidden'); }
  else lock();
}
function showMenu(paused) {
  $('menu').classList.remove('hidden');
  for (const id of ['name', 'solo', 'online']) $(id).classList.toggle('hidden', paused || (id === 'online' && !onlineCapable));
  $('quality').disabled = !!G;
  $('resume').classList.toggle('hidden', !paused);
  $('quit').classList.toggle('hidden', !paused);
  keys.clear(); buttons = 0;
}
function leave(message = '') {
  const s = S;
  S = null;
  if (s && s.net && s.net.online) location.reload();
  for (const o of s ? s.others.values() : []) G.scene.remove(o.model);
  G.world.clearLoot(); G.effects.clear();
  $('hud').classList.add('hidden'); $('touch').classList.add('hidden'); $('scope').classList.add('hidden');
  $('feed').textContent = '';
  showMenu(false);
  $('status').textContent = message;
}

// ---------------------------------------------------------------- server messages
function handle(m) {
  if (m.type === 'full') { leave('All matches are full. Try again in a minute.'); return; }
  if (m.type === 'welcome') {
    S.id = m.id;
    S.names = new Map(m.names.map(([id, n]) => [id, n]));
    G.world.clearLoot();
    for (const it of m.loot) { S.loot.set(it.id, it); G.world.addLoot(it); }
    applyState(m.state);
    const me = m.state.players.find(a => a[0] === S.id);
    Object.assign(S.p, { x: me[1], y: me[2], z: me[3] });
    S.prev.set(me[1], me[2], me[3]);
    S.yaw = me[4];
    return;
  }
  if (m.names) S.names = new Map(m.names.map(([id, n]) => [id, n]));
  for (const e of m.events) onEvent(e);
  applyState(m.state);
  if (m.self) reconcile(m.self);
}

function applyState(pub) {
  S.pub = pub;
  const now = performance.now() / 1000, offset = pub.t - now;
  if (S.offset === null || Math.abs(offset - S.offset) > 0.4) { S.offset = offset; for (const o of S.others.values()) o.buf.length = 0; }
  else S.offset += (offset - S.offset) * 0.08;
  const seen = new Set();
  for (const [id, x, y, z, yaw, pitch, f, w, kills] of pub.players) {
    if (id === S.id) continue;
    seen.add(id);
    let o = S.others.get(id);
    if (!o) {
      const model = G.templates[id % G.templates.length].clone(true);
      model.visible = false;
      G.scene.add(model);
      const part = n => model.getObjectByName(n);
      o = { model, buf: [], weapon: '', phase: 0, step: 0, dead: 0, legL: part('legL'), legR: part('legR'), torso: part('torso'), arms: part('arms'), head: part('head'), gun: part('gun'), chute: part('chute') };
      S.others.set(id, o);
    }
    o.buf.push({ t: pub.t, x, y, z, yaw, pitch, f, w, kills });
    while (o.buf.length > 30) o.buf.shift();
  }
  for (const [id, o] of S.others) if (!seen.has(id)) { G.scene.remove(o.model); S.others.delete(id); }
}

function reconcile(self) {
  const first = !S.self;
  S.self = self;
  const p = S.p, bx = p.x, by = p.y, bz = p.z;
  Object.assign(p, { x: self.x, y: self.y, z: self.z, vx: self.vx, vy: self.vy, vz: self.vz, ground: self.ground, crouch: self.crouch, chute: self.chute });
  S.pending = S.pending.filter(c => c.seq > self.ack);
  S.shots = S.shots.filter(s => s > self.ack);
  if (self.alive) for (const c of S.pending) movePlayer(G.map, p, c, c.dt);
  const dx = bx - p.x, dy = by - p.y, dz = bz - p.z, d = Math.hypot(dx, dy, dz);
  if (first || d > 4) { S.err.set(0, 0, 0); S.prev.set(p.x, p.y, p.z); }
  else { S.err.x += dx; S.err.y += dy; S.err.z += dz; S.prev.x -= dx; S.prev.y -= dy; S.prev.z -= dz; }
  if (S.swap === undefined) S.cur = self.cur;
  else if (S.swap === self.cur) S.swap = undefined;
}

const nameOf = id => (id === S.id ? 'You' : S.names.get(id) || 'Soldier');
function banner(text, sub = '', secs = 3) { S.banner = `${text}<small>${sub}</small>`; S.bannerT = secs; }
function feed(text, mine) {
  const d = document.createElement('div');
  d.textContent = text;
  if (mine) d.className = 'me';
  $('feed').prepend(d);
  while ($('feed').children.length > (touch ? 2 : 6)) $('feed').lastChild.remove();
  setTimeout(() => d.remove(), 7000);
}

const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
function onEvent(e) {
  const fx = G.effects;
  if (e.type === 'lootAdd') { S.loot.set(e.item.id, e.item); G.world.addLoot(e.item); }
  else if (e.type === 'lootRemove') { S.loot.delete(e.id); G.world.removeLoot(e.id); if (e.by === S.id) audio.pickup(); }
  else if (e.type === 'shot') {
    const mine = e.id === S.id;
    const o = S.others.get(e.id);
    const dirTo = h => v2.set(h[0] - e.o[0], h[1] - e.o[1], h[2] - e.o[2]).normalize();
    if (!mine) {
      const [hx, hy, hz] = e.hits[0];
      const dir = dirTo([hx, hy, hz]);
      const from = v1.set(...e.o).addScaledVector(dir, 0.85); from.y -= 0.17;
      fx.muzzle(from, dir, { big: e.w === 'shotgun' || e.w === 'sniper' ? 1.6 : 1 });
      audio.shot(e.w, from);
      if (o) fx.casing(v3.copy(from).addScaledVector(dir, -0.4), new THREE.Vector3(-dir.z, 0, dir.x), 0);
      for (const h of e.hits) fx.tracer(from, v3.set(h[0], h[1], h[2]));
    }
    e.hits.forEach((h, i) => {
      const [x, y, z, mat, nx, ny, nz] = h;
      if (mat === 'none' || (mine && mat !== 'flesh')) return;    // own surface hits were predicted
      fx.impact(x, y, z, mat, nx, ny, nz);
      if (i === 0) audio.impact({ x, y, z }, mat);
    });
  } else if (e.type === 'hit') {
    if (e.by === S.id) { S.marker = 0.22; $('marker').className = e.head ? 'head' : ''; audio.hit(e.head); }
    if (e.target === S.id) { S.damage = Math.min(0.85, S.damage + 0.18 + e.dmg / 130); S.dirT = 1.2; S.dirFrom = e.from; audio.hurt(); }
  } else if (e.type === 'kill') {
    const mine = e.killer === S.id || e.victim === S.id;
    const how = e.w === 'zone' ? 'was caught by the zone' : e.w === 'left' ? 'left the match' : '';
    feed(how ? `${nameOf(e.victim)} ${how}` : `${nameOf(e.killer)} ▸ ${WEAPONS[e.w].name}${e.head ? ' ◎' : ''} ▸ ${nameOf(e.victim)}`, mine);
    if (e.killer === S.id && e.victim !== S.id) { audio.kill(); banner('ELIMINATED ' + e.vname.toUpperCase(), e.head ? 'Headshot' : '', 2); }
    if (e.victim === S.id) { S.spectate = e.killer; banner(`YOU PLACED #${e.place}`, e.killer ? `Taken out by ${e.kname}. Click to switch view.` : 'Click to switch view.', 6); audio.fanfare(false); }
  } else if (e.type === 'start') {
    banner('DEPLOY', 'Steer with WASD. Hold Shift to dive faster.', 4);
    S.oriented = false; G.effects.clear(); $('feed').textContent = '';
  } else if (e.type === 'end') {
    const won = e.winner === S.id;
    banner(won ? 'VICTORY – LAST ONE STANDING' : `${(e.name || 'NOBODY').toUpperCase()} WINS`, 'Next match starts shortly', 10);
    if (won) audio.fanfare(true);
    S.spectate = e.winner;
  } else if (e.type === 'reset') { S.loot.clear(); G.world.clearLoot(); S.pending.length = 0; S.shots.length = 0; S.spectate = 0; }
  else if (e.type === 'zone') { banner('THE ZONE IS CLOSING', '', 2.5); audio.siren(); }
  else if (e.type === 'reload' && S.self) {
    if (e.id === S.id) audio.reload(WEAPONS[S.self.slots[S.cur]?.id || 'pistol'].reload);
    else { const o = S.others.get(e.id); if (o) audio.reload(1.6, o.model.position); }
  } else if (e.type === 'heal' && e.id === S.id) audio.heal();
  else if (e.type === 'dry' && e.id === S.id) audio.dry();
}

// ---------------------------------------------------------------- input
const keys = new Set();
let buttons = 0, locked = false, dragging = false, stick = null, look = null;
const paused = () => !$('menu').classList.contains('hidden');
function lock() {
  try { const r = $('view').requestPointerLock?.(); if (r && r.catch) r.catch(() => {}); } catch { /* sandboxed frame */ }
}
function turn(dx, dy, speed = 0.0022) {
  if (!S) return;
  const k = speed * Number($('sens').value) * (1 - S.ads * (currentWeapon() === 'sniper' ? 0.8 : 0.35));
  S.yaw -= dx * k;
  S.pitch = Math.max(-1.45, Math.min(1.45, S.pitch - dy * k));
}
document.addEventListener('pointerlockchange', () => {
  const was = locked;
  locked = document.pointerLockElement === $('view');
  if (was && !locked && S && !touch) showMenu(true);
});
addEventListener('mousemove', e => { if (S && !paused() && (locked || dragging)) turn(e.movementX, e.movementY); });
$('view').addEventListener('pointerdown', e => {
  if (!S || paused() || e.pointerType === 'touch') return;
  audio.init();
  if (!locked) { lock(); dragging = true; }
  if (e.button === 0) { buttons |= BTN.FIRE; if (S.self && !S.self.alive) cycleSpectator(); }
  if (e.button === 2) buttons |= BTN.ADS;
});
addEventListener('pointerup', e => {
  if (e.pointerType === 'touch') return;
  dragging = false;
  if (e.button === 0) buttons &= ~BTN.FIRE;
  if (e.button === 2) buttons &= ~BTN.ADS;
});
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('wheel', e => { if (S?.self && !paused()) swapWeapon((S.cur + (e.deltaY > 0 ? 1 : -1) + S.self.slots.length) % S.self.slots.length); }, { passive: true });
addEventListener('keydown', e => {
  if (!S || e.target.tagName === 'INPUT') return;
  if (e.code === 'Escape') { if (paused()) resume(); else if (!locked) showMenu(true); return; }
  if (paused()) return;
  if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.repeat) return;
  if (/^Digit[1-3]$/.test(e.code)) swapWeapon(Number(e.code[5]) - 1);
  if (e.code === 'KeyG') {
    const names = Object.keys(GRADES), next = names[(names.indexOf($('grade').value) + 1) % names.length];
    $('grade').value = next; G.pipeline.setGrade(next); banner(next.toUpperCase(), 'Colour grade', 1.4);
  }
  if (e.code === 'KeyM') banner(audio.toggle() ? 'SOUND OFF' : 'SOUND ON', '', 1.2);
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); buttons = 0; });
function swapWeapon(i) { if (S.self?.slots[i] && i !== S.cur) { S.swap = i; S.cur = i; S.cooldown = 0.35; audio.reload(0.4); } }
function cycleSpectator() {
  const alive = S.pub.players.filter(a => a[6] & 1).map(a => a[0]);
  if (alive.length) S.spectate = alive[(alive.indexOf(S.spectate) + 1) % alive.length];
}
function resume() { $('menu').classList.add('hidden'); if (!touch) lock(); }
$('solo').onclick = () => start('solo');
$('online').onclick = () => start('online');
$('resume').onclick = resume;
$('quit').onclick = () => leave();
$('grade').onchange = () => { store.set('grade', $('grade').value); G?.pipeline.setGrade($('grade').value); };

// touch controls
for (const b of document.querySelectorAll('#touch button[data-b]')) {
  const bit = Number(b.dataset.b);
  b.addEventListener('pointerdown', e => { e.preventDefault(); audio.init(); buttons |= bit; if (bit === 1 && S?.self && !S.self.alive) cycleSpectator(); });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => { buttons &= ~bit; });
}
$('tmenu').addEventListener('pointerdown', () => { if (S) showMenu(true); });
$('tswap').addEventListener('pointerdown', () => { if (S?.self) swapWeapon((S.cur + 1) % S.self.slots.length); });
addEventListener('touchstart', e => {
  for (const t of e.changedTouches) {
    if (t.target.tagName === 'BUTTON' || !S || paused()) continue;
    if (t.clientX < innerWidth * 0.4 && !stick) stick = { id: t.identifier, x: t.clientX, y: t.clientY, mx: 0, mz: 0 };
    else if (!look) look = { id: t.identifier, x: t.clientX, y: t.clientY };
  }
}, { passive: true });
addEventListener('touchmove', e => {
  for (const t of e.changedTouches) {
    if (stick && t.identifier === stick.id) { stick.mx = Math.max(-1, Math.min(1, (t.clientX - stick.x) / 45)); stick.mz = Math.max(-1, Math.min(1, (stick.y - t.clientY) / 45)); }
    if (look && t.identifier === look.id) { turn(t.clientX - look.x, t.clientY - look.y, 0.005); look.x = t.clientX; look.y = t.clientY; }
  }
}, { passive: true });
for (const ev of ['touchend', 'touchcancel']) addEventListener(ev, e => {
  for (const t of e.changedTouches) {
    if (stick && t.identifier === stick.id) stick = null;
    if (look && t.identifier === look.id) look = null;
  }
}, { passive: true });

// ---------------------------------------------------------------- simulation step (prediction)
const currentWeapon = () => S?.self?.slots[S.cur]?.id || 'pistol';

function command() {
  const k = c => keys.has(c);
  let mx = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0);
  let mz = (k('KeyW') ? 1 : 0) - (k('KeyS') ? 1 : 0);
  if (stick) { mx = stick.mx; mz = stick.mz; }
  if (k('ArrowLeft')) turn(-14, 0);
  if (k('ArrowRight')) turn(14, 0);
  if (k('ArrowUp')) turn(0, -9);
  if (k('ArrowDown')) turn(0, 9);
  let b = buttons;
  if (k('Space')) b |= BTN.JUMP;
  if (k('ShiftLeft') || k('ShiftRight') || (stick && stick.mz > 0.95)) b |= BTN.SPRINT;
  if (k('KeyC') || k('ControlLeft')) b |= BTN.CROUCH;
  if (k('KeyR')) b |= BTN.RELOAD;
  if (k('KeyE')) b |= BTN.USE;
  if (k('KeyH')) b |= BTN.HEAL;
  if (k('KeyF')) b |= BTN.FIRE;
  if (paused()) { mx = mz = 0; b = 0; }
  const cmd = { seq: ++S.seq, dt: CMD_DT, mx, mz, yaw: S.yaw, pitch: S.pitch, b, vt: performance.now() / 1000 + S.offset - INTERP };
  if (S.swap !== undefined) cmd.sw = S.swap;
  return cmd;
}

function predictFire(cmd) {
  const self = S.self, id = currentWeapon(), W = WEAPONS[id];
  const pressed = cmd.b & ~S.prevB;
  S.prevB = cmd.b;
  S.cooldown = Math.max(0, S.cooldown - cmd.dt);
  if (!(cmd.b & BTN.FIRE) || !(W.auto || pressed & BTN.FIRE) || S.cooldown > 0.001) return;
  if (!self.alive || S.p.chute || S.pub.state !== 'playing' || self.reloading > 0 || self.cur !== S.cur) return;
  if (self.slots[S.cur].mag - S.shots.length <= 0) return;
  S.cooldown = W.interval;
  S.shots.push(cmd.seq);

  const p = S.p, eye = v1.set(p.x, p.y + S.eye, p.z);
  const fwd = v2.set(...aimDir(S.yaw, S.pitch));
  const right = v3.set(Math.cos(S.yaw), 0, -Math.sin(S.yaw));
  const muzzle = eye.clone().addScaledVector(fwd, 0.8).addScaledVector(right, 0.16 * (1 - S.ads));
  muzzle.y -= 0.14 * (1 - S.ads * 0.6);
  G.effects.muzzle(muzzle, fwd, { flash: false, big: id === 'shotgun' || id === 'sniper' ? 1.6 : 1 });
  G.effects.casing(eye.clone().addScaledVector(fwd, 0.4).addScaledVector(right, 0.2).setY(eye.y - 0.16), right, S.yaw);
  let spread = cmd.b & BTN.ADS ? W.ads : W.spread;
  if (!p.ground) spread += 0.04;
  for (let i = 0; i < W.pellets; i++) {
    const d = spreadDir(S.yaw, S.pitch, spread);
    const r = rayWorld(G.map, eye.x, eye.y, eye.z, d[0], d[1], d[2], W.range);
    const end = new THREE.Vector3(eye.x + d[0] * r.t, eye.y + d[1] * r.t, eye.z + d[2] * r.t);
    G.effects.tracer(muzzle, end);
    if (r.mat) { G.effects.impact(end.x, end.y, end.z, r.mat, ...r.n); if (i === 0) audio.impact(end, r.mat); }
  }
  audio.shot(id, null);
  S.kick = Math.min(1.5, S.kick + (W.recoil * 22));
  S.pitch = Math.min(1.45, S.pitch + W.recoil * (cmd.b & BTN.ADS ? 0.6 : 1));
  S.yaw += (Math.random() - 0.5) * W.recoil * 0.6;
  G.vmFlash.visible = true;
  G.vmFlash.rotation.z = Math.random() * 6.28;
  G.vmFlash.scale.setScalar((0.6 + Math.random() * 0.4) * (id === 'shotgun' || id === 'sniper' ? 1.4 : 0.9));
  G.flashLight.intensity = 3;
  S.flashT = 0.04;
}

// ---------------------------------------------------------------- per frame
function updateOthers(dt, rt) {
  for (const o of S.others.values()) {
    const buf = o.buf;
    if (!buf.length) { o.model.visible = false; continue; }
    let i = buf.length - 1;
    while (i > 0 && buf[i - 1].t >= rt) i--;
    const b = buf[i], a = buf[Math.max(0, i - 1)];
    const k = b.t > a.t ? Math.max(0, Math.min(1, (rt - a.t) / (b.t - a.t))) : 1;
    const lerp = (x, y) => x + (y - x) * k;
    const alive = b.f & 1, m = o.model;
    const px = m.position.x, pz = m.position.z;
    m.position.set(lerp(a.x, b.x), lerp(a.y, b.y), lerp(a.z, b.z));
    let dy = b.yaw - a.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    m.rotation.y = a.yaw + dy * k;
    o.alive = !!alive;
    o.pos = m.position;
    if (!alive) {
      o.dead += dt;
      m.visible = o.dead < 6 && m.userData.wasAlive;
      m.rotation.x = Math.min(1, o.dead * 3) * 1.5;         // fall over
      o.chute.visible = false;
      continue;
    }
    m.userData.wasAlive = true;
    o.dead = 0; m.rotation.x = 0; m.visible = true;
    const speed = Math.min(9, Math.hypot(m.position.x - px, m.position.z - pz) / Math.max(dt, 1e-4));
    const ground = b.f & 8, crouch = b.f & 2;
    if (ground && speed > 0.6) {
      o.phase += dt * speed * 2.1;
      const swing = Math.sin(o.phase) * Math.min(0.75, speed * 0.11);
      o.legL.rotation.x = swing; o.legR.rotation.x = -swing;
      const s = Math.floor(o.phase / Math.PI);
      if (s !== o.step) { o.step = s; if (m.position.distanceToSquared(G.camera.position) < 900) audio.step(m.position, crouch); }
    } else { o.legL.rotation.x *= 0.8; o.legR.rotation.x = ground ? o.legR.rotation.x * 0.8 : -0.35; }
    const drop = crouch ? 0.42 : 0;
    o.torso.position.y = 0.92 - drop;
    o.legL.position.y = o.legR.position.y = 0.92 - drop;
    o.legL.scale.y = o.legR.scale.y = crouch ? 0.56 : 1;
    o.arms.rotation.x = b.pitch;
    o.head.rotation.x = b.pitch * 0.5;
    o.chute.visible = !!(b.f & 4);
    if (o.weapon !== b.w) { o.weapon = b.w; o.gun.clear(); o.gun.add(G.worldGuns[b.w].clone(true)); }
  }
}

let last = performance.now(), time = 0;
function frame(nowMs) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.25, (nowMs - last) / 1000);
  last = nowMs;
  time += dt;
  if (!G) return;
  const { camera, pipeline } = G;

  if (!S || !S.pub) {                              // cinematic menu backdrop
    camera.position.set(Math.cos(time * 0.05) * 95, 38, Math.sin(time * 0.05) * 95);
    camera.lookAt(0, 4, 0);
    G.world.update(time, v1.set(0, 0, 0), camera.position, { x: 0, z: 0, r: 0 });
    G.effects.update(dt);
    G.vm.visible = false;
    pipeline.uniforms.damage.value = pipeline.uniforms.zone.value = 0;
    pipeline.composer.render();
    return;
  }

  S.net.update(dt);
  if (!S || !S.self) return;
  const self = S.self, p = S.p;

  S.acc = Math.min(S.acc + dt, 0.25);
  while (S.acc >= CMD_DT) {
    S.acc -= CMD_DT;
    const cmd = command();
    S.prev.set(p.x, p.y, p.z);
    if (self.alive) {
      movePlayer(G.map, p, cmd, CMD_DT);
      predictFire(cmd);
    }
    S.pending.push(cmd);
    if (S.pending.length > 120) S.pending.shift();
    S.net.send(cmd);
  }
  if (!S.oriented && p.chute) { S.yaw = Math.atan2(p.x, p.z); S.pitch = -0.45; S.oriented = true; }

  updateOthers(dt, performance.now() / 1000 + S.offset - INTERP);
  S.err.multiplyScalar(Math.pow(0.001, dt));

  const weapon = currentWeapon();
  const aiming = self.alive && !p.chute && (buttons & BTN.ADS) && !(self.reloading > 0);
  S.ads += ((aiming ? 1 : 0) - S.ads) * Math.min(1, dt * 14);
  S.kick *= Math.pow(0.0005, dt);

  const alpha = S.acc / CMD_DT;
  if (self.alive) {
    S.eye += ((p.crouch ? 1.05 : 1.62) - S.eye) * Math.min(1, dt * 12);
    camera.position.set(
      S.prev.x + (p.x - S.prev.x) * alpha + S.err.x,
      S.prev.y + (p.y - S.prev.y) * alpha + S.err.y + S.eye,
      S.prev.z + (p.z - S.prev.z) * alpha + S.err.z);
    camera.rotation.set(S.pitch, S.yaw, 0);
  } else {                                         // spectate
    let o = S.others.get(S.spectate);
    if (!o || !o.alive) o = [...S.others.values()].find(q => q.alive);
    if (o && o.pos) {
      const back = v1.set(Math.sin(o.model.rotation.y), 0, Math.cos(o.model.rotation.y));
      v2.copy(o.pos).addScaledVector(back, 4.5); v2.y += 2.8;
      v2.y = Math.max(v2.y, heightAt(G.map, v2.x, v2.z) + 0.5);
      camera.position.lerp(v2, Math.min(1, dt * 6));
      camera.lookAt(v3.copy(o.pos).setY(o.pos.y + 1.4));
    }
  }
  const zoom = weapon === 'sniper' ? 16 : weapon === 'rifle' ? 48 : 56;
  const fov = 75 + (zoom - 75) * S.ads + (keys.has('ShiftLeft') && p.ground ? 4 : 0);
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 16); camera.updateProjectionMatrix(); }

  // first person weapon
  const scoped = weapon === 'sniper' && S.ads > 0.8;
  G.vm.visible = self.alive && !p.chute && !scoped;
  $('scope').classList.toggle('hidden', !(scoped && self.alive));
  for (const [id, g] of Object.entries(G.guns)) g.visible = id === weapon;
  const speed = Math.hypot(p.vx, p.vz);
  if (p.ground && speed > 1 && self.alive) {
    S.bob += dt * speed * 1.7;
    const s = Math.floor(S.bob / Math.PI);
    if (s !== S.stepT) { S.stepT = s; audio.step(null, p.crouch); }
  }
  const bobAmp = Math.min(1, speed / 6) * (1 - S.ads * 0.9) * (p.ground ? 1 : 0);
  const gun = G.guns[weapon];
  const sightY = gun.userData.sight;
  const rl = self.reloading > 0 ? Math.sin(Math.PI * Math.min(1, 1 - self.reloading / WEAPONS[weapon].reload)) : 0;
  const lower = Math.max(rl, self.healing > 0 ? 1 : 0, S.cooldown > 0 && S.swap !== undefined ? 0.8 : 0);
  G.vm.position.set(
    0.19 * (1 - S.ads) + Math.cos(S.bob) * 0.012 * bobAmp,
    (-0.18 + (-sightY * 0.82 + 0.18) * S.ads) + Math.abs(Math.sin(S.bob)) * 0.014 * bobAmp - lower * 0.16,
    -0.45 + 0.1 * S.ads + S.kick * 0.045);
  G.vm.rotation.set(S.kick * 0.07 - lower * 0.6, 0, lower * 0.5);
  G.vmFlash.position.copy(gun.userData.muzzle).multiplyScalar(0.82).applyEuler(G.vm.rotation).add(G.vm.position);
  G.flashLight.position.copy(G.vmFlash.position);
  if (S.flashT > 0 && (S.flashT -= dt) <= 0) { G.vmFlash.visible = false; G.flashLight.intensity = 0; }
  // keep the view-model lit from the same direction as the world sun
  G.key.position.copy(SUN_DIR).applyQuaternion(camera.quaternion.clone().invert());

  G.world.update(time, self.alive ? v3.set(p.x, p.y, p.z) : v3.copy(camera.position), camera.position, S.pub.zone);
  G.effects.setScale(G.renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360)));
  G.effects.update(dt);
  audio.listen(camera.position, camera.rotation.y, p.chute && self.alive);

  S.damage *= Math.pow(0.12, dt);
  const z = S.pub.zone;
  const inZone = Math.hypot(camera.position.x - z.x, camera.position.z - z.z) > z.r ? 1 : 0;
  const u = pipeline.uniforms;
  u.time.value = time % 10;
  u.damage.value = Math.max(S.damage, self.alive && self.hp < 30 ? 0.25 : 0);
  u.zone.value += (inZone - u.zone.value) * Math.min(1, dt * 4);
  pipeline.composer.render();
  updateHud(dt, inZone);
}

// ---------------------------------------------------------------- HUD
let hudTick = 0, promptHtml = '';
const mapCtx = $('map').getContext('2d');
function updateHud(dt, inZone) {
  const self = S.self, pub = S.pub, id = currentWeapon(), W = WEAPONS[id];
  const spread = (S.ads > 0.5 ? W.ads : W.spread) + (S.p.ground ? 0 : 0.04);
  const gap = 4 + spread * 420 + S.kick * 9;
  $('cross').classList.toggle('hidden', !self.alive || S.ads > 0.6);
  const bars = $('cross').children;
  bars[0].style.top = `${-gap - 9}px`; bars[1].style.top = `${gap}px`; bars[2].style.left = `${-gap - 9}px`; bars[3].style.left = `${gap}px`;
  S.marker -= dt; $('marker').style.opacity = S.marker > 0 ? 1 : 0;
  S.dirT -= dt;
  $('dir').style.opacity = Math.max(0, Math.min(1, S.dirT));
  if (S.dirT > 0) $('dir').style.transform = `rotate(${S.yaw - Math.atan2(-(S.dirFrom[0] - S.p.x), -(S.dirFrom[1] - S.p.z))}rad)`;
  S.bannerT -= dt;
  let text = S.bannerT > 0 ? S.banner : '';
  if (pub.state === 'lobby') text = `MATCH STARTS IN ${Math.max(0, Math.ceil(pub.timer))}<small>${pub.players.length} / 15 joined · empty places are filled with bots</small>`;
  if ($('banner').dataset.t !== text) { $('banner').dataset.t = text; $('banner').innerHTML = text.replace(/<(?!\/?small>)/g, '&lt;'); }

  if ((hudTick += dt) < 0.08) return;
  hudTick = 0;
  $('alive').textContent = pub.state === 'lobby' ? pub.players.length : pub.alive;
  $('kills').textContent = self.kills;
  const z = pub.zone;
  $('ztime').textContent = pub.state === 'playing' && z.t > 0 ? `${Math.floor(z.t / 60)}:${String(Math.ceil(z.t) % 60).padStart(2, '0')}` : '–';
  $('zlabel').textContent = inZone ? 'GET TO ZONE' : z.stage === 'shrink' ? 'CLOSING' : 'NEXT ZONE';
  $('vtext').textContent = `HP ${self.hp}   ARMOUR ${self.armor}   MEDKITS ${self.medkits} [H]`;
  $('hp').firstChild.style.width = `${self.hp}%`;
  $('hp').firstChild.style.background = self.hp < 35 ? '#ff5a4d' : '#e9eef0';
  $('armor').firstChild.style.width = `${self.armor}%`;
  const slot = self.slots[S.cur] || self.slots[0];
  $('mag').textContent = Math.max(0, slot.mag - S.shots.length);
  $('reserve').textContent = `/ ${self.ammo[W.ammo]}`;
  $('slots').replaceChildren(...self.slots.map((s, i) => {
    const d = document.createElement('div');
    d.textContent = `${i + 1}  ${WEAPONS[s.id].name}`;
    if (i === S.cur) d.className = 'on';
    return d;
  }));
  const busy = self.reloading > 0 ? 1 - self.reloading / W.reload : self.healing > 0 ? 1 - self.healing / 2.5 : 0;
  $('progress').classList.toggle('hidden', !busy);
  $('progress').firstChild.style.width = `${busy * 100}%`;

  let near = null, bd = 6;
  for (const it of S.loot.values()) {
    if (it.kind !== 'weapon' || self.slots.some(s => s.id === it.w)) continue;
    const d = (it.x - S.p.x) ** 2 + (it.z - S.p.z) ** 2;
    if (d < bd && Math.abs(it.y - S.p.y) < 1.8) { bd = d; near = it; }
  }
  const prompt = near && self.alive ? `${touch ? 'TAKE' : '[E]'}  ${WEAPONS[near.w].name}` : '';
  if (prompt !== promptHtml) { promptHtml = prompt; $('prompt').textContent = prompt; }
  $('prompt').classList.toggle('hidden', !prompt);

  const g = mapCtx;
  g.drawImage(G.minimap, 0, 0);
  const mx = x => x + WORLD / 2, circle = (x, z2, r, color, width) => { g.strokeStyle = color; g.lineWidth = width; g.beginPath(); g.arc(mx(x), mx(z2), r, 0, 7); g.stroke(); };
  if (z.r < 215) circle(z.x, z.z, z.r, '#4aa3ff', 3);
  if (z.to && pub.state === 'playing') circle(z.to.x, z.to.z, z.to.r, '#ffffff', 1.5);
  g.save();
  g.translate(mx(self.alive ? S.p.x : G.camera.position.x), mx(self.alive ? S.p.z : G.camera.position.z));
  g.rotate(-S.yaw);
  g.fillStyle = '#ffc14d'; g.strokeStyle = '#000'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, -11); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath(); g.stroke(); g.fill();
  g.restore();
}

window.__game = { get S() { return S; }, get G() { return G; } };
requestAnimationFrame(frame);

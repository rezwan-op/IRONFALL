// Bot brain: produces the same input commands a human client sends.
import { BTN, WEAPONS } from './constants.js';
import { rayWorld, eyeHeight } from './physics.js';

const RANK = { pistol: 0, shotgun: 2, smg: 3, sniper: 3, rifle: 4 };
const wrap = a => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

function sees(match, p, q) {
  const ox = p.x, oy = p.y + eyeHeight(p), oz = p.z;
  const dx = q.x - ox, dy = q.y + eyeHeight(q) - 0.25 - oy, dz = q.z - oz;
  const d = Math.hypot(dx, dy, dz);
  return rayWorld(match.map, ox, oy, oz, dx / d, dy / d, dz / d, d).t >= d - 0.3;
}

export function botThink(match, p, dt) {
  const br = p.brain || (p.brain = {
    skill: 0.35 + Math.random() * 0.65, think: Math.random() * 0.3, target: 0, seen: 0, alert: 0, alertT: 0,
    goal: null, goalT: 0, stuckT: 0, last: [p.x, p.z], unstick: 0, turn: 1, strafe: 1, strafeT: 0, yaw: p.yaw, pitch: 0, burst: 0, seq: 0,
    drop: match.map.lootSpots[(Math.random() * match.map.lootSpots.length) | 0],
  });
  const cmd = { seq: ++br.seq, dt, mx: 0, mz: 0, yaw: br.yaw, pitch: br.pitch, b: 0 };
  if (p.chute) {
    br.yaw = Math.atan2(-(br.drop[0] - p.x), -(br.drop[2] - p.z));
    cmd.yaw = br.yaw;
    if (Math.hypot(br.drop[0] - p.x, br.drop[2] - p.z) > 4) cmd.mz = 0.7;
    return cmd;
  }
  br.alertT -= dt; br.think -= dt; br.goalT -= dt; br.strafeT -= dt;
  const zone = match.zone.to && match.zone.stage === 'shrink' ? match.zone.to : match.zone;
  const outside = Math.hypot(p.x - zone.x, p.z - zone.z) > zone.r * 0.85;

  if (br.think <= 0) {
    br.think = 0.25 + Math.random() * 0.15;
    let best = null, bd = 30 + br.skill * 45;
    for (const q of match.players.values()) {
      if (q === p || !q.alive || q.chute) continue;
      const d = Math.hypot(q.x - p.x, q.z - p.z);
      const alerted = br.alertT > 0 && br.alert === q.id;
      if (d >= (alerted ? 160 : bd)) continue;
      const off = Math.abs(wrap(Math.atan2(-(q.x - p.x), -(q.z - p.z)) - br.yaw));
      if (!alerted && off > 1.4 && d > 12) continue;
      if (!sees(match, p, q)) continue;
      bd = d; best = q;
    }
    if (best) { if (br.target !== best.id) br.seen = 0; br.target = best.id; br.lastSeen = [best.x, best.z]; }
    else br.target = 0;

    // pick the best weapon that still has ammo
    let pick = p.cur, ps = -1;
    p.slots.forEach((s, i) => {
      const has = s.mag > 0 || p.ammo[WEAPONS[s.id].ammo] > 0;
      const score = has ? RANK[s.id] : -1;
      if (score > ps) { ps = score; pick = i; }
    });
    br.want = pick;
  }
  if (br.want !== undefined && br.want !== p.cur) cmd.sw = br.want;

  const target = br.target ? match.players.get(br.target) : null;
  const slot = p.slots[p.cur], W = WEAPONS[slot.id];
  let moveYaw = null;

  if (target && target.alive) {
    br.seen += dt;
    const dx = target.x - p.x, dz = target.z - p.z, d = Math.hypot(dx, dz);
    const wantYaw = Math.atan2(-dx, -dz);
    const wantPitch = Math.atan2(target.y + eyeHeight(target) - 0.45 - (p.y + eyeHeight(p)), d);
    const rate = Math.min(1, dt * (4 + br.skill * 6));
    br.yaw += wrap(wantYaw - br.yaw) * rate;
    br.pitch += (wantPitch - br.pitch) * rate;
    const err = (0.02 + (1 - br.skill) * 0.05) * (1 + 1.5 * Math.max(0, 1 - br.seen));
    cmd.yaw = br.yaw + (Math.random() - 0.5) * err;
    cmd.pitch = br.pitch + (Math.random() - 0.5) * err * 0.6;
    if (br.strafeT <= 0) { br.strafeT = 0.5 + Math.random(); br.strafe = Math.random() < 0.5 ? -1 : 1; }
    cmd.mx = br.strafe * (slot.id === 'sniper' ? 0.2 : 0.7);
    cmd.mz = d > W.range * 0.45 ? 0.9 : d < 6 ? -0.6 : 0;
    br.burst -= dt;
    if (br.burst < -(0.25 + (1 - br.skill) * 0.6)) br.burst = 0.3 + Math.random() * 0.5;
    const ready = br.seen > 0.75 - br.skill * 0.45 && Math.abs(wrap(wantYaw - br.yaw)) < 0.25 && d < W.range;
    if (ready && br.burst > 0) {
      // semi-automatic weapons need the trigger released between shots
      if (W.auto || (p.cooldown <= 0.001 && !(p.prevB & BTN.FIRE))) cmd.b |= BTN.FIRE;
      if (d > 35) cmd.b |= BTN.ADS;
    }
    if (slot.mag === 0) cmd.b |= BTN.RELOAD;
  } else {
    br.pitch *= 0.9;
    if (slot.mag < W.mag * 0.5 && p.ammo[W.ammo] > 0 && !p.reloading && !(p.prevB & BTN.RELOAD)) cmd.b |= BTN.RELOAD;
    if (p.hp < 60 && p.medkits > 0 && !p.healing && !(p.prevB & BTN.HEAL) && !outside) cmd.b |= BTN.HEAL;
    if (br.goalT <= 0 || !br.goal) {
      br.goalT = 4 + Math.random() * 4;
      br.goal = null;
      if (outside) br.goal = [zone.x + (Math.random() - 0.5) * zone.r, zone.z + (Math.random() - 0.5) * zone.r];
      else {
        let bd = 55 * 55;
        for (const it of match.loot.values()) {
          const useful = (it.kind === 'weapon' && p.slots.length < 3 && !p.slots.some(s => s.id === it.w) && RANK[it.w] > 0) ||
            (it.kind === 'armor' && p.armor < 50) || (it.kind === 'medkit' && p.medkits < 2);
          if (!useful || Math.abs(it.y - p.y) > 2.5) continue;
          const d = (it.x - p.x) ** 2 + (it.z - p.z) ** 2;
          if (d < bd) { bd = d; br.goal = [it.x, it.z]; }
        }
        if (!br.goal) {
          const hunt = br.lastSeen && Math.random() < 0.5;
          br.goal = hunt ? br.lastSeen : [zone.x + (Math.random() - 0.5) * Math.min(zone.r, 90), zone.z + (Math.random() - 0.5) * Math.min(zone.r, 90)];
        }
      }
    }
    if (!p.healing && br.goal) {
      const dx = br.goal[0] - p.x, dz = br.goal[1] - p.z;
      if (Math.hypot(dx, dz) < 1.2) br.goalT = 0;
      else moveYaw = Math.atan2(-dx, -dz);
    }
    if (br.alertT > 0) {
      const q = match.players.get(br.alert);
      if (q) br.yaw += wrap(Math.atan2(-(q.x - p.x), -(q.z - p.z)) - br.yaw) * Math.min(1, dt * 6);
      cmd.yaw = br.yaw;
    }
  }

  // obstacle handling: if barely moving, hop and veer
  br.stuckT += dt;
  if (br.stuckT > 0.8) {
    const moved = Math.hypot(p.x - br.last[0], p.z - br.last[1]);
    if (moved < 0.9 && (moveYaw !== null || br.unstick > 0)) { br.unstick = 1.1; br.turn = Math.random() < 0.5 ? -1 : 1; }
    br.stuckT = 0; br.last = [p.x, p.z];
  }
  if (moveYaw !== null) {
    if (br.unstick > 0) { br.unstick -= dt; moveYaw += br.turn * 1.5; if (br.unstick > 0.8) cmd.b |= BTN.JUMP; }
    if (br.alertT <= 0) { br.yaw += wrap(moveYaw - br.yaw) * Math.min(1, dt * 7); cmd.yaw = br.yaw; }
    const rel = wrap(moveYaw - cmd.yaw);
    cmd.mz = Math.cos(rel); cmd.mx = -Math.sin(rel);
    if (outside) cmd.b |= BTN.SPRINT;
  }
  cmd.pitch = target ? cmd.pitch : br.pitch;
  return cmd;
}

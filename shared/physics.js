// Movement and ray casting. The client runs the same code to predict its own movement.
import { heightAt, nearColliders, WORLD, WATER_LEVEL } from './map.js';
import { BTN } from './constants.js';

export const RADIUS = 0.38;
export const STAND = 1.8;
export const CROUCHED = 1.25;
export const eyeHeight = p => (p.crouch ? 1.05 : 1.62);

const overlaps = (c, x, y, z, hgt) =>
  x + RADIUS > c.x0 && x - RADIUS < c.x1 && z + RADIUS > c.z0 && z - RADIUS < c.z1 && y + hgt > c.y0 && y < c.y1;

export function movePlayer(map, p, cmd, dt) {
  const b = cmd.b;
  const near = nearColliders(map, p.x, p.z, 3);
  const wantCrouch = !!(b & BTN.CROUCH) && !p.chute;
  if (wantCrouch) p.crouch = true;
  else if (p.crouch && !near.some(c => overlaps(c, p.x, p.y, p.z, STAND))) p.crouch = false;
  const hgt = p.crouch ? CROUCHED : STAND;

  let mx = cmd.mx, mz = cmd.mz;
  const len = Math.sqrt(mx * mx + mz * mz);
  if (len > 1) { mx /= len; mz /= len; }
  const sin = Math.sin(cmd.yaw), cos = Math.cos(cmd.yaw);
  let speed = 5.2;
  if (b & BTN.SPRINT && mz > 0.3) speed = 8.2;
  if (b & BTN.ADS) speed = 3.2;
  if (p.crouch) speed = 2.7;
  if (p.y < WATER_LEVEL - 0.4) speed *= 0.6;
  if (p.chute) speed = 13;
  const tvx = (cos * mx - sin * mz) * speed;
  const tvz = (-sin * mx - cos * mz) * speed;
  const k = Math.min(1, dt * (p.chute ? 2 : p.ground ? 14 : 3));
  p.vx += (tvx - p.vx) * k;
  p.vz += (tvz - p.vz) * k;

  if (b & BTN.JUMP && p.ground) { p.vy = 7.4; p.ground = false; }
  p.vy -= 21 * dt;
  if (p.chute) p.vy = Math.max(p.vy, b & BTN.SPRINT ? -17 : -10);

  const tryAxis = (nx, nz) => {
    const hit = near.filter(c => overlaps(c, nx, p.y, nz, hgt));
    if (hit.length) {
      const top = Math.max(...hit.map(c => c.y1));
      if (p.ground && top - p.y <= 0.55 && !near.some(c => overlaps(c, nx, top + 0.01, nz, hgt))) {
        p.y = top + 0.01; p.x = nx; p.z = nz; return true;
      }
      return false;
    }
    if (heightAt(map, nx, nz) < -1.5 && heightAt(map, nx, nz) < heightAt(map, p.x, p.z) && !p.chute) return false;
    p.x = nx; p.z = nz; return true;
  };
  if (!tryAxis(p.x + p.vx * dt, p.z)) p.vx = 0;
  if (!tryAxis(p.x, p.z + p.vz * dt)) p.vz = 0;
  const lim = WORLD / 2 - 6;
  p.x = Math.max(-lim, Math.min(lim, p.x));
  p.z = Math.max(-lim, Math.min(lim, p.z));

  let ny = p.y + p.vy * dt;
  let ground = false;
  if (p.vy <= 0) {
    let floor = heightAt(map, p.x, p.z);
    for (const c of near) {
      if (p.x + RADIUS > c.x0 && p.x - RADIUS < c.x1 && p.z + RADIUS > c.z0 && p.z - RADIUS < c.z1 && c.y1 <= p.y + 0.05 && c.y1 > floor) floor = c.y1;
    }
    // stick to downhill slopes and stairs
    if (ny <= floor || (p.ground && ny - floor < 0.35)) { ny = floor; p.vy = 0; ground = true; }
  } else {
    for (const c of near) if (overlaps(c, p.x, ny, p.z, hgt) && c.y0 >= p.y + hgt - 0.05) { ny = c.y0 - hgt; p.vy = 0; }
  }
  const terrain = heightAt(map, p.x, p.z);
  if (ny < terrain) { ny = terrain; p.vy = 0; ground = true; }
  p.y = ny;
  p.ground = ground;
  if (ground) p.chute = false;
}

export function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
  let tmin = 0, tmax = Infinity, axis = 0;
  const o = [ox, oy, oz], d = [dx, dy, dz], lo = [x0, y0, z0], hi = [x1, y1, z1];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) { if (o[i] < lo[i] || o[i] > hi[i]) return null; continue; }
    let a = (lo[i] - o[i]) / d[i], b = (hi[i] - o[i]) / d[i];
    if (a > b) { const t = a; a = b; b = t; }
    if (a > tmin) { tmin = a; axis = i; }
    if (b < tmax) tmax = b;
    if (tmin > tmax) return null;
  }
  return { t: tmin, axis };
}

export function rayWorld(map, ox, oy, oz, dx, dy, dz, max) {
  let best = { t: max, n: [0, 1, 0], mat: null };
  for (const c of map.colliders) {
    // quick reject by distance along the ray
    const cx = (c.x0 + c.x1) / 2 - ox, cz = (c.z0 + c.z1) / 2 - oz;
    const along = cx * dx + cz * dz;
    if (along < -8 || along > best.t + 8) continue;
    const r = rayBox(ox, oy, oz, dx, dy, dz, c.x0, c.y0, c.z0, c.x1, c.y1, c.z1);
    if (r && r.t < best.t && r.t > 0) {
      const n = [0, 0, 0];
      n[r.axis] = [dx, dy, dz][r.axis] > 0 ? -1 : 1;
      best = { t: r.t, n, mat: c.mat };
    }
  }
  let prev = 0;
  for (let t = 1; prev < best.t; t += 1.2) {
    const tt = Math.min(t, best.t);
    const y = oy + dy * tt;
    if (y < heightAt(map, ox + dx * tt, oz + dz * tt)) {
      let a = prev, b = tt;
      for (let i = 0; i < 6; i++) {
        const m = (a + b) / 2;
        if (oy + dy * m < heightAt(map, ox + dx * m, oz + dz * m)) b = m; else a = m;
      }
      best = { t: b, n: [0, 1, 0], mat: 'dirt' };
      break;
    }
    if (dy < 0 && y < WATER_LEVEL && oy + dy * prev >= WATER_LEVEL) {
      best = { t: (WATER_LEVEL - oy) / dy, n: [0, 1, 0], mat: 'water' };
      break;
    }
    if (y > 80 && dy > 0) break;
    prev = tt;
    if (tt >= best.t) break;
  }
  return best;
}

export function aimDir(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}
export function spreadDir(yaw, pitch, spread) {
  const d = aimDir(yaw, pitch);
  const r = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const u = [r[1] * d[2] - r[2] * d[1], r[2] * d[0] - r[0] * d[2], r[0] * d[1] - r[1] * d[0]];
  const a = Math.random() * Math.PI * 2, m = Math.sqrt(Math.random()) * spread;
  const x = Math.cos(a) * m, y = Math.sin(a) * m;
  const v = [d[0] + r[0] * x + u[0] * y, d[1] + r[1] * x + u[1] * y, d[2] + r[2] * x + u[2] * y];
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}

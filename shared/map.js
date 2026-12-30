// Deterministic island map. Only + - * / sqrt floor and integer hashing are used in
// generation, so server and every browser build exactly the same world from a seed.
export const WORLD = 360;          // metres, centred on 0,0
export const GRID = 240;           // terrain cells per side
export const CELL = WORLD / GRID;
export const WATER_LEVEL = 0;

export function rng(seed) {        // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, y, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s), b = hash2(xi + 1, yi, s), c = hash2(xi, yi + 1, s), d = hash2(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x, y, s, oct = 5) {
  let amp = 0.5, f = 1, sum = 0;
  for (let i = 0; i < oct; i++) { sum += amp * vnoise(x * f, y * f, s + i * 17); amp *= 0.5; f *= 2.03; }
  return sum;
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Droplet-based hydraulic erosion. Also records where material was removed / laid down
// so the renderer can colour gullies and sediment fans.
function erode(h, N, seed, droplets, wear) {
  const rand = rng(seed ^ 0x51ed);
  const at = (x, y) => y * N + x;
  for (let d = 0; d < droplets; d++) {
    let px = 1 + rand() * (N - 3), py = 1 + rand() * (N - 3);
    let dx = 0, dy = 0, speed = 1, water = 1, sediment = 0;
    for (let life = 0; life < 36; life++) {
      const ix = px | 0, iy = py | 0, fx = px - ix, fy = py - iy, i = at(ix, iy);
      const h00 = h[i], h10 = h[i + 1], h01 = h[i + N], h11 = h[i + N + 1];
      const gx = (h10 - h00) * (1 - fy) + (h11 - h01) * fy;
      const gy = (h01 - h00) * (1 - fx) + (h11 - h10) * fx;
      const height = h00 * (1 - fx) * (1 - fy) + h10 * fx * (1 - fy) + h01 * (1 - fx) * fy + h11 * fx * fy;
      dx = dx * 0.08 - gx * 0.92; dy = dy * 0.08 - gy * 0.92;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-6) break;
      dx /= len; dy /= len;
      const nx = px + dx, ny = py + dy;
      if (nx < 1 || ny < 1 || nx >= N - 2 || ny >= N - 2) break;
      const jx = nx | 0, jy = ny | 0, gxn = nx - jx, gyn = ny - jy, j = at(jx, jy);
      const nh = h[j] * (1 - gxn) * (1 - gyn) + h[j + 1] * gxn * (1 - gyn) + h[j + N] * (1 - gxn) * gyn + h[j + N + 1] * gxn * gyn;
      const diff = nh - height;
      const capacity = Math.max(-diff, 0.02) * speed * water * 5;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      let change;
      if (sediment > capacity || diff > 0) {
        change = diff > 0 ? Math.min(diff, sediment) : (sediment - capacity) * 0.25;
        sediment -= change;
      } else {
        change = -Math.min((capacity - sediment) * 0.3, -diff);
        sediment -= change;
      }
      h[i] += change * w00; h[i + 1] += change * w10; h[i + N] += change * w01; h[i + N + 1] += change * w11;
      wear[i] += change;
      speed = Math.sqrt(Math.max(0, speed * speed - diff * 4));
      water *= 0.975;
      px = nx; py = ny;
    }
  }
}

export const POIS = [
  { name: 'OUTPOST',   x: 0,    z: 0,    r: 30 },
  { name: 'DEPOT',     x: -80,  z: -60,  r: 28 },
  { name: 'VILLAGE',   x: 75,   z: -65,  r: 32 },
  { name: 'DOCKYARD',  x: -75,  z: 75,   r: 26 },
  { name: 'RIDGE CAMP',x: 80,   z: 80,   r: 24 },
];

export function createMap(seed = 1337) {
  const N = GRID + 1;
  const h = new Float32Array(N * N);
  const wear = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i * CELL - WORLD / 2, z = j * CELL - WORLD / 2;
    const base = fbm(x / 85 + 11.3, z / 85 + 4.7, seed, 5);
    let ridge = 1 - Math.abs(fbm(x / 60 + 40, z / 60 + 9, seed + 5, 4) * 2 - 0.95);
    ridge = ridge * ridge * ridge;
    const mountains = smooth(0.45, 0.72, fbm(x / 140 + 3, z / 140 + 71, seed + 9, 3));
    let v = 2.2 + (base - 0.45) * 16 + ridge * mountains * 17;
    const d = Math.sqrt(x * x + z * z) / (WORLD / 2);
    v = v * (1 - smooth(0.82, 1.02, d)) - 5 * smooth(0.82, 1.02, d);   // island falloff
    const lx = x - 34, lz = z - 46;                                      // central lake
    const ld = Math.sqrt(lx * lx + lz * lz);
    v = v + (-2.4 - v) * (1 - smooth(14, 30, ld));
    h[j * N + i] = v;
  }
  erode(h, N, seed, 42000, wear);

  // flatten building sites
  for (const p of POIS) {
    let sum = 0, n = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const dx = i * CELL - WORLD / 2 - p.x, dz = j * CELL - WORLD / 2 - p.z;
      if (dx * dx + dz * dz < p.r * p.r) { sum += h[j * N + i]; n++; }
    }
    p.y = Math.max(1.2, sum / n);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const dx = i * CELL - WORLD / 2 - p.x, dz = j * CELL - WORLD / 2 - p.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      const k = 1 - smooth(p.r * 0.85, p.r * 1.5, d);
      if (k > 0) h[j * N + i] += (p.y - h[j * N + i]) * k;
    }
  }

  const map = { seed, h, wear, N, props: [], colliders: [], lootSpots: [], grid: new Map(), pois: POIS.map(p => ({ ...p })) };
  populate(map, rng(seed ^ 0xbeef));
  return map;
}

export function heightAt(map, x, z) {
  const N = map.N;
  let gx = (x + WORLD / 2) / CELL, gz = (z + WORLD / 2) / CELL;
  gx = Math.min(N - 1.001, Math.max(0, gx)); gz = Math.min(N - 1.001, Math.max(0, gz));
  const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, h = map.h, k = j * N + i;
  // same triangle split as the render mesh
  if (fx + fz <= 1) return h[k] + (h[k + 1] - h[k]) * fx + (h[k + N] - h[k]) * fz;
  return h[k + N + 1] + (h[k + N] - h[k + N + 1]) * (1 - fx) + (h[k + 1] - h[k + N + 1]) * (1 - fz);
}

const BUCKET = 10;
function addCollider(map, x0, y0, z0, x1, y1, z1, mat = 'concrete') {
  const c = { x0, y0, z0, x1, y1, z1, mat };
  map.colliders.push(c);
  for (let i = Math.floor(x0 / BUCKET); i <= Math.floor(x1 / BUCKET); i++)
    for (let j = Math.floor(z0 / BUCKET); j <= Math.floor(z1 / BUCKET); j++) {
      const key = i * 1000 + j;
      let list = map.grid.get(key);
      if (!list) map.grid.set(key, list = []);
      list.push(c);
    }
  return c;
}
export function nearColliders(map, x, z, r = 1) {
  const out = [];
  for (let i = Math.floor((x - r) / BUCKET); i <= Math.floor((x + r) / BUCKET); i++)
    for (let j = Math.floor((z - r) / BUCKET); j <= Math.floor((z + r) / BUCKET); j++) {
      const list = map.grid.get(i * 1000 + j);
      if (list) for (const c of list) if (!out.includes(c)) out.push(c);
    }
  return out;
}

// A box prop: rendered as a bevelled solid and used for collision.
function solid(map, type, cx, y0, cz, sx, sy, sz, extra = {}) {
  map.props.push({ type, x: cx, y: y0, z: cz, sx, sy, sz, ...extra });
  addCollider(map, cx - sx / 2, y0, cz - sz / 2, cx + sx / 2, y0 + sy, cz + sz / 2,
    type === 'container' || type === 'apc' ? 'metal' : type === 'crate' ? 'wood' : 'concrete');
}

function house(map, rand, cx, cz, y, w, d, tone) {
  const H = 3.2, T = 0.3;
  map.props.push({ type: 'floor', x: cx, y: y - 0.2, z: cz, sx: w, sy: 0.26, sz: d });
  const doorSide = (rand() * 2) | 0;                 // doors on a pair of opposite walls
  const wall = (axis, fixed, from, to, hasDoor) => {
    const len = to - from, mid = (from + to) / 2;
    const piece = (a, b, y0, sy) => {
      if (b - a < 0.05) return;
      const c = (a + b) / 2;
      if (axis === 'x') solid(map, 'wall', c, y0, fixed, b - a, sy, T, { tone });
      else solid(map, 'wall', fixed, y0, c, T, sy, b - a, { tone });
    };
    const gap = hasDoor ? 1.8 : len > 5 ? 1.6 : 0;
    if (!gap) { piece(from, to, y, H); return; }
    const g0 = mid - gap / 2, g1 = mid + gap / 2;
    piece(from, g0, y, H); piece(g1, to, y, H);
    if (hasDoor) piece(g0, g1, y + 2.4, H - 2.4);
    else { piece(g0, g1, y, 1.0); piece(g0, g1, y + 2.2, H - 2.2); }
  };
  wall('x', cz - d / 2 + T / 2, cx - w / 2, cx + w / 2, doorSide === 0);
  wall('x', cz + d / 2 - T / 2, cx - w / 2, cx + w / 2, doorSide === 0);
  wall('z', cx - w / 2 + T / 2, cz - d / 2 + T, cz + d / 2 - T, doorSide === 1);
  wall('z', cx + w / 2 - T / 2, cz - d / 2 + T, cz + d / 2 - T, doorSide === 1);
  solid(map, 'roof', cx, y + H, cz, w + 0.6, 0.28, d + 0.6, { tone });
  map.lootSpots.push([cx - w / 4, y + 0.1, cz - d / 4], [cx + w / 4, y + 0.1, cz + d / 4]);
}

function container(map, rand, x, z, y, along, stack = 1) {
  const color = (rand() * 5) | 0;
  for (let s = 0; s < stack; s++)
    solid(map, 'container', x, y + s * 2.6, z, along === 'x' ? 6.1 : 2.45, 2.6, along === 'x' ? 2.45 : 6.1, { color: (color + s * 2) % 5, along });
}

function populate(map, rand) {
  const [outpost, depot, village, dock, ridge] = map.pois;

  // OUTPOST: compound, watch tower, cover
  house(map, rand, outpost.x - 11, outpost.z - 8, outpost.y, 9, 7, 0);
  house(map, rand, outpost.x + 11, outpost.z + 8, outpost.y, 8, 8, 1);
  solid(map, 'apc', outpost.x + 9, outpost.y, outpost.z - 10, 6.4, 2.3, 3.0);
  for (let i = -1; i <= 1; i++) {
    solid(map, 'barrier', outpost.x + i * 3.4, outpost.y, outpost.z + 17, 2.6, 1.05, 0.6);
    solid(map, 'barrier', outpost.x - 20, outpost.y, outpost.z + i * 3.4, 0.6, 1.05, 2.6);
  }
  // tower with stairs
  const tx = outpost.x - 6, tz = outpost.z + 9;
  for (const [ox, oz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) solid(map, 'post', tx + ox, outpost.y, tz + oz, 0.3, 4.5, 0.3);
  solid(map, 'platform', tx, outpost.y + 4.1, tz, 4.6, 0.3, 4.6);
  for (let s = 0; s < 10; s++) solid(map, 'step', tx + 2.9 + (9 - s) * 0.62, outpost.y + s * 0.44, tz, 0.64, 0.44, 1.4);
  map.lootSpots.push([tx, outpost.y + 4.5, tz], [outpost.x, outpost.y, outpost.z]);

  // DEPOT: container maze
  for (let gx = -2; gx <= 2; gx++) for (let gz = -1; gz <= 1; gz++) {
    if (rand() < 0.25) continue;
    container(map, rand, depot.x + gx * 9, depot.z + gz * 10, depot.y, rand() < 0.5 ? 'x' : 'z', rand() < 0.28 ? 2 : 1);
    map.lootSpots.push([depot.x + gx * 9 + 4, depot.y, depot.z + gz * 10 + 4.5]);
  }

  // VILLAGE
  const spots = [[-16, -12], [2, -16], [18, -6], [-14, 10], [6, 12], [20, 17]];
  spots.forEach(([ox, oz], i) => house(map, rand, village.x + ox, village.z + oz, village.y, 7 + ((rand() * 3) | 0), 6 + ((rand() * 2) | 0), i % 3));

  // DOCKYARD
  for (let i = 0; i < 4; i++) container(map, rand, dock.x - 12 + i * 3.4, dock.z - 6, dock.y, 'z', i === 1 ? 2 : 1);
  house(map, rand, dock.x + 8, dock.z + 6, dock.y, 11, 8, 2);
  solid(map, 'apc', dock.x - 8, dock.y, dock.z + 10, 3.0, 2.3, 6.4);

  // RIDGE CAMP
  house(map, rand, ridge.x - 8, ridge.z, ridge.y, 7, 7, 1);
  house(map, rand, ridge.x + 9, ridge.z - 6, ridge.y, 8, 6, 0);
  container(map, rand, ridge.x + 6, ridge.z + 11, ridge.y, 'x');

  // crates around every POI
  for (const p of map.pois) for (let i = 0; i < 12; i++) {
    const x = p.x + (rand() - 0.5) * p.r * 1.8, z = p.z + (rand() - 0.5) * p.r * 1.8;
    const s = 0.9 + rand() * 0.5;
    if (nearColliders(map, x, z, 2.5).some(c => x + 1.5 > c.x0 && x - 1.5 < c.x1 && z + 1.5 > c.z0 && z - 1.5 < c.z1)) continue;
    solid(map, 'crate', x, p.y, z, s, s, s);
    map.lootSpots.push([x + s + 0.4, p.y, z]);
  }

  // wilderness: rocks, trees, scattered loot
  const inPoi = (x, z) => map.pois.some(p => (x - p.x) * (x - p.x) + (z - p.z) * (z - p.z) < (p.r + 4) * (p.r + 4));
  const scatter = (count, fn) => {
    let placed = 0;
    for (let tries = 0; tries < count * 8 && placed < count; tries++) {
      const x = (rand() - 0.5) * WORLD * 0.86, z = (rand() - 0.5) * WORLD * 0.86;
      const y = heightAt(map, x, z);
      if (y < 0.5 || inPoi(x, z)) continue;
      fn(x, y, z); placed++;
    }
  };
  scatter(150, (x, y, z) => {
    const s = 0.8 + rand() * rand() * 3.2;
    map.props.push({ type: 'rock', x, y, z, s, r: rand() * 6.28, v: (rand() * 4) | 0 });
    addCollider(map, x - s * 0.75, y - 1, z - s * 0.75, x + s * 0.75, y + s * 0.8, z + s * 0.75, 'rock');
  });
  scatter(420, (x, y, z) => {
    if (y > 15) return;
    const s = 0.8 + rand() * 0.8;
    map.props.push({ type: 'tree', x, y, z, s, r: rand() * 6.28 });
    addCollider(map, x - 0.25 * s, y - 0.5, z - 0.25 * s, x + 0.25 * s, y + 4 * s, z + 0.25 * s, 'wood');
  });
  scatter(45, (x, y, z) => map.lootSpots.push([x, y, z]));
}

// Gunfire effects: GPU point particles, muzzle flashes with light, tracers, shell casings, decals.
import * as THREE from 'three';
import { heightAt } from '../../shared/map.js';
import { cyl } from './models.js';

class Particles {
  constructor(scene, max, additive) {
    this.max = max; this.next = 0;
    this.items = Array.from({ length: max }, () => ({ life: 0 }));
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.size = new Float32Array(max);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('tint', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { scale: { value: 500 } },
      vertexShader: `attribute vec4 tint; attribute float size; uniform float scale; varying vec4 vC; varying float vS;
        void main(){ vC=tint; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv;
          gl_PointSize=min(size*scale/max(.2,-mv.z), 500.); vS=fract(size*91.7+position.x); }`,
      fragmentShader: `varying vec4 vC; varying float vS;
        float h(vec2 p){return fract(sin(dot(p,vec2(12.9,78.2)))*43758.5);}
        float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
        void main(){ vec2 p=gl_PointCoord-.5; float r=length(p)*2.;
          ${additive ? 'float a = pow(max(0.,1.-r),1.6);' : 'float a = smoothstep(1.,.15,r + (n(p*5.+vS*20.)-.5)*.8);'}
          gl_FragColor=vec4(vC.rgb, vC.a*a); if(gl_FragColor.a<.01) discard; }`,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  spawn(o) {
    const p = this.items[this.next];
    this.next = (this.next + 1) % this.max;
    Object.assign(p, { vx: 0, vy: 0, vz: 0, grav: 0, drag: 0, grow: 0, alpha: 1 }, o);
    p.max = p.life;
  }
  update(dt) {
    for (let i = 0; i < this.max; i++) {
      const p = this.items[i];
      if (p.life <= 0) { this.size[i] = 0; this.col[i * 4 + 3] = 0; continue; }
      p.life -= dt;
      const k = Math.max(0, 1 - p.drag * dt);
      p.vx *= k; p.vz *= k; p.vy = p.vy * k - p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.s += p.grow * dt;
      const f = Math.max(0, p.life / p.max);
      this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
      this.col[i * 4] = p.r; this.col[i * 4 + 1] = p.g; this.col[i * 4 + 2] = p.b; this.col[i * 4 + 3] = p.alpha * Math.min(1, f * 1.8);
      this.size[i] = p.s;
    }
    for (const a of Object.values(this.points.geometry.attributes)) a.needsUpdate = true;
  }
}

function flashTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.translate(64, 64);
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, 62);
  glow.addColorStop(0, 'rgba(255,250,220,1)'); glow.addColorStop(0.25, 'rgba(255,180,60,.8)'); glow.addColorStop(1, 'rgba(255,80,0,0)');
  g.fillStyle = glow;
  g.beginPath();
  for (let i = 0; i < 16; i++) { const r = i % 2 ? 14 : 36 + Math.random() * 28, a = i / 16 * Math.PI * 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createFlash() {
  const mat = new THREE.MeshBasicMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, color: new THREE.Color(5, 3.6, 2) });
  const g = new THREE.Group();
  const face = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), mat);
  const sideGeo = new THREE.PlaneGeometry(0.36, 0.13).rotateY(Math.PI / 2).translate(0, 0, -0.14);
  g.add(face, new THREE.Mesh(sideGeo, mat), new THREE.Mesh(sideGeo.clone().rotateZ(Math.PI / 2), mat));
  g.visible = false;
  return g;
}

export function createEffects(scene, map) {
  const glow = new Particles(scene, 900, true), dust = new Particles(scene, 700, false);
  const flashes = Array.from({ length: 10 }, () => { const f = createFlash(); scene.add(f); return { f, t: 0 }; });
  const lights = Array.from({ length: 3 }, () => { const l = new THREE.PointLight(0xffa040, 0, 16, 2); scene.add(l); return l; });
  const tracerGeo = new THREE.BoxGeometry(0.028, 0.028, 1).translate(0, 0, -0.5);
  const tracerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3, 1.1), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
  const tracers = Array.from({ length: 48 }, () => { const m = new THREE.Mesh(tracerGeo, tracerMat); m.visible = false; m.frustumCulled = false; scene.add(m); return { m, from: new THREE.Vector3(), dir: new THREE.Vector3(), d: 0, len: 0 }; });
  const brass = new THREE.MeshStandardMaterial({ color: 0xd0a648, metalness: 0.95, roughness: 0.28 });
  const casings = Array.from({ length: 48 }, () => { const m = new THREE.Mesh(cyl(0.008, 0.038, 8), brass); m.visible = false; scene.add(m); return { m, v: new THREE.Vector3(), t: 0 }; });
  const decalGeo = new THREE.CircleGeometry(0.06, 8);
  const decalMat = new THREE.MeshBasicMaterial({ color: 0x0c0b0a, transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  const decals = Array.from({ length: 180 }, () => { const m = new THREE.Mesh(decalGeo, decalMat); m.visible = false; scene.add(m); return m; });
  let fi = 0, li = 0, ti = 0, ci = 0, di = 0;
  const R = (a = 1) => (Math.random() - 0.5) * 2 * a;

  return {
    setScale(v) { glow.material.uniforms.scale.value = dust.material.uniforms.scale.value = v; },
    muzzle(pos, dir, { flash = true, big = 1 } = {}) {
      if (flash) {
        const s = flashes[fi++ % flashes.length];
        s.f.position.copy(pos); s.f.lookAt(pos.x - dir.x, pos.y - dir.y, pos.z - dir.z); s.f.rotateZ(Math.random() * 6.28);
        s.f.scale.setScalar(big * (0.8 + Math.random() * 0.5)); s.f.visible = true; s.t = 0.045;
      }
      const l = lights[li++ % lights.length];
      l.position.copy(pos).addScaledVector(dir, 0.2); l.intensity = 28 * big;
      for (let i = 0; i < 3 * big; i++) dust.spawn({ x: pos.x, y: pos.y, z: pos.z, vx: dir.x * 1.5 + R(0.3), vy: dir.y * 1.5 + 0.35 + R(0.2), vz: dir.z * 1.5 + R(0.3), drag: 2.2, s: 0.06, grow: 0.5, life: 0.5 + Math.random() * 0.5, r: 0.6, g: 0.58, b: 0.55, alpha: 0.26 });
      for (let i = 0; i < 5 * big; i++) glow.spawn({ x: pos.x, y: pos.y, z: pos.z, vx: dir.x * (5 + Math.random() * 9) + R(2), vy: dir.y * 9 + R(2), vz: dir.z * (5 + Math.random() * 9) + R(2), drag: 5, grav: 4, s: 0.035, life: 0.08 + Math.random() * 0.12, r: 4, g: 2, b: 0.6 });
    },
    tracer(from, to) {
      const t = tracers[ti++ % tracers.length];
      t.from.copy(from); t.dir.subVectors(to, from); t.len = t.dir.length();
      if (t.len < 3) return;
      t.dir.divideScalar(t.len); t.d = 0; t.m.visible = true; t.m.position.copy(from); t.m.lookAt(from.x - t.dir.x, from.y - t.dir.y, from.z - t.dir.z);
    },
    casing(pos, right, yaw) {
      const c = casings[ci++ % casings.length];
      c.m.position.copy(pos); c.v.copy(right).multiplyScalar(1.6 + Math.random()); c.v.y += 1.6 + Math.random(); c.t = 3; c.m.visible = true; c.m.rotation.set(Math.PI / 2, yaw, 0);
    },
    impact(x, y, z, mat, nx = 0, ny = 1, nz = 0) {
      const burst = (sys, n, o, speed) => {
        for (let i = 0; i < n; i++) sys.spawn({ x, y, z, vx: nx * speed * Math.random() + R(speed * 0.5), vy: ny * speed * Math.random() + R(speed * 0.5), vz: nz * speed * Math.random() + R(speed * 0.5), ...o, life: o.life * (0.6 + Math.random() * 0.8) });
      };
      if (mat === 'flesh') { burst(dust, 7, { s: 0.09, grow: 0.3, grav: 5, drag: 3, life: 0.3, r: 0.32, g: 0.015, b: 0.01, alpha: 0.85 }, 2.4); return; }
      if (mat === 'water') { burst(dust, 12, { s: 0.09, grow: 0.25, grav: 9, drag: 1, life: 0.6, r: 0.75, g: 0.83, b: 0.88, alpha: 0.7 }, 4); return; }
      const col = mat === 'dirt' ? [0.36, 0.27, 0.17] : mat === 'wood' ? [0.45, 0.32, 0.18] : [0.55, 0.53, 0.5];
      burst(dust, 6, { s: 0.11, grow: 0.7, drag: 3.5, grav: -0.2, life: 0.75, r: col[0], g: col[1], b: col[2], alpha: 0.6 }, 2.2);
      burst(dust, 5, { s: 0.035, grav: 12, drag: 0.5, life: 0.55, r: col[0] * 0.5, g: col[1] * 0.5, b: col[2] * 0.5 }, 5);
      if (mat === 'metal' || mat === 'concrete' || mat === 'rock') burst(glow, mat === 'metal' ? 16 : 6, { s: 0.04, grav: 14, drag: 1.5, life: 0.3, r: 5, g: 2.6, b: 0.8 }, 8);
      if (mat !== 'dirt') {
        const d = decals[di++ % decals.length];
        d.position.set(x + nx * 0.012, y + ny * 0.012, z + nz * 0.012);
        d.lookAt(x + nx, y + ny, z + nz); d.visible = true;
      }
    },
    update(dt) {
      glow.update(dt); dust.update(dt);
      for (const s of flashes) if (s.t > 0 && (s.t -= dt) <= 0) s.f.visible = false;
      for (const l of lights) l.intensity *= Math.pow(0.0001, dt * 3.5);
      for (const t of tracers) {
        if (!t.m.visible) continue;
        t.d += 320 * dt;
        const head = Math.min(t.d, t.len), tail = Math.max(0, t.d - 9);
        if (tail >= t.len) { t.m.visible = false; continue; }
        t.m.position.copy(t.from).addScaledVector(t.dir, tail);
        t.m.scale.z = Math.max(0.01, head - tail);
      }
      for (const c of casings) {
        if (!c.m.visible) continue;
        if ((c.t -= dt) <= 0) { c.m.visible = false; continue; }
        c.v.y -= 9.8 * dt;
        c.m.position.addScaledVector(c.v, dt);
        c.m.rotation.x += dt * c.v.length() * 6;
        const floor = heightAt(map, c.m.position.x, c.m.position.z) + 0.01;
        if (c.m.position.y < floor) { c.m.position.y = floor; c.v.multiplyScalar(0.45); c.v.y = Math.abs(c.v.y); }
      }
    },
    clear() { decals.forEach(d => { d.visible = false; }); },
  };
}

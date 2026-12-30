// Island rendering: sky/environment, eroded terrain, planar-reflection water, static props, loot.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { WORLD, GRID, CELL, WATER_LEVEL, heightAt, fbm, rng } from '../../shared/map.js';
import { Builder, chamfer, cyl, profile, buildWeapon } from './models.js';

export const SUN_DIR = new THREE.Vector3(-0.5, 0.52, 0.34).normalize();
const FOG = new THREE.Color(0x9fb4c4);

function skyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: SUN_DIR }, time: { value: 0 } },
    vertexShader: `varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 sun; uniform float time; varying vec3 vD;
      float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
      float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*n(p);p*=2.03;a*=.5;}return s;}
      void main(){ vec3 d = normalize(vD); float y = max(d.y,0.);
        vec3 c = mix(vec3(.62,.70,.77), vec3(.13,.28,.55), pow(y,.55));
        float s = max(dot(d,sun),0.);
        c += vec3(1.,.66,.36)*pow(s,8.)*.35 + vec3(1.,.86,.62)*pow(s,900.)*14.;
        float cl = smoothstep(.46,.78,fb(d.xz/(y+.12)*1.6 + time*.006));
        c = mix(c, vec3(.92,.89,.86)+vec3(.35,.2,.08)*pow(s,4.), cl*smoothstep(.02,.22,d.y)*.8);
        c = mix(vec3(.34,.33,.30), c, smoothstep(-.12,.02,d.y));
        gl_FragColor = vec4(c,1.); }`,
  });
}

export function createEnvironment(renderer) {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMaterial()));
  // soft boxes give clear-coated surfaces crisp highlights
  for (const [x, y, z, w, h, i] of [[-18, 20, 12, 14, 5, 4], [22, 9, -10, 4, 14, 2], [0, 26, -20, 20, 3, 2.5]]) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(i, i * 0.96, i * 0.9), side: THREE.DoubleSide }));
    p.position.set(x, y, z); p.lookAt(0, 0, 0); scene.add(p);
  }
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(scene, 0.02).texture;
  pm.dispose();
  return tex;
}

function buildTerrain(map) {
  const N = map.N, pos = new Float32Array(N * N * 3), col = new Float32Array(N * N * 3), idx = [];
  const C = hex => new THREE.Color(hex);
  const sand = C(0xb09a6c), grassA = C(0x55692f), grassB = C(0x7a7a3c), rock = C(0x716b62), soil = C(0x6b5039), silt = C(0x9c8a63), deep = C(0x3b4538), pave = C(0x77705f);
  const c = new THREE.Color();
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, x = i * CELL - WORLD / 2, z = j * CELL - WORLD / 2, y = map.h[k];
    pos.set([x, y, z], k * 3);
    const hx = map.h[j * N + Math.min(i + 1, N - 1)] - map.h[j * N + Math.max(i - 1, 0)];
    const hz = map.h[Math.min(j + 1, N - 1) * N + i] - map.h[Math.max(j - 1, 0) * N + i];
    const slope = Math.hypot(hx, hz) / (2 * CELL);
    c.copy(grassA).lerp(grassB, THREE.MathUtils.smoothstep(fbm(x / 18, z / 18, 99, 4), 0.35, 0.65));
    const w = map.wear[k];
    if (w < 0) c.lerp(soil, Math.min(0.85, -w * 1.6));           // gullies cut by erosion
    else c.lerp(silt, Math.min(0.7, w * 1.4));                   // deposited sediment
    c.lerp(rock, THREE.MathUtils.smoothstep(slope, 0.55, 0.95));
    c.lerp(rock, THREE.MathUtils.smoothstep(y, 16, 24));
    for (const p of map.pois) {
      const d = Math.hypot(x - p.x, z - p.z) + (fbm(x / 6, z / 6, 5, 3) - 0.45) * 14;
      c.lerp(pave, (1 - THREE.MathUtils.smoothstep(d, p.r * 0.55, p.r)) * 0.85);
    }
    c.lerp(sand, 1 - THREE.MathUtils.smoothstep(y, 0.35, 1.3));
    c.lerp(deep, 1 - THREE.MathUtils.smoothstep(y, -2.5, -0.3));
    col.set([c.r, c.g, c.b], k * 3);
  }
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    const a = j * N + i, b = a + 1, d = a + N, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96 });
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vP;
      float th(vec2 p){return fract(sin(dot(p,vec2(12.99,78.23)))*43758.55);}
      float tn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(th(i),th(i+vec2(1,0)),f.x),mix(th(i+vec2(0,1)),th(i+1.),f.x),f.y);}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float d1 = tn(vP.xz*.55), d2 = tn(vP.xz*3.7), d3 = tn(vP.xz*17.);
      float rill = 1.-abs(tn(vec2(vP.x*1.3+d1*3., vP.z*1.3))*2.-1.);
      diffuseColor.rgb *= .72 + .28*d1 + .2*d2 + .14*d3 - .1*pow(rill,6.);`);
  };
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  return mesh;
}

function buildWater(map, size) {
  const N = map.N, data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) data[i * 4] = Math.round(THREE.MathUtils.clamp((map.h[i] + 6) / 8, 0, 1) * 255);
  const depthTex = new THREE.DataTexture(data, N, N);
  depthTex.magFilter = depthTex.minFilter = THREE.LinearFilter;
  depthTex.needsUpdate = true;
  const shader = {
    uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, tDepth: { value: null }, time: { value: 0 }, fogColor: { value: FOG }, sun: { value: SUN_DIR } },
    vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vW;
      void main(){ vUv = textureMatrix*vec4(position,1.); vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform sampler2D tDiffuse, tDepth; uniform float time; uniform vec3 fogColor, sun; varying vec4 vUv; varying vec3 vW;
      float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
      float wave(vec2 p){ return n(p*.45+time*.35) + .5*n(p*1.3-time*.6) + .25*n(p*3.1+time*.9); }
      void main(){
        vec2 p = vW.xz; float e = .35;
        vec2 g = vec2(wave(p+vec2(e,0))-wave(p-vec2(e,0)), wave(p+vec2(0,e))-wave(p-vec2(0,e)));
        vec3 nrm = normalize(vec3(-g.x*.35, 1., -g.y*.35));
        vec3 V = normalize(cameraPosition - vW);
        vec4 uv = vUv; uv.xy += nrm.xz*uv.w*.06;
        vec3 refl = texture2DProj(tDiffuse, uv).rgb;
        vec2 duv = p/${WORLD.toFixed(1)} + .5;
        float inside = step(abs(duv.x-.5),.5)*step(abs(duv.y-.5),.5);
        float ground = mix(-6., texture2D(tDepth, duv*${(GRID / N).toFixed(6)} + ${(0.5 / N).toFixed(6)}).r*8.-6., inside);
        float depth = max(0., -ground);
        float fres = .12 + .88*pow(1.-max(dot(nrm,V),0.),3.);
        vec3 body = mix(vec3(.14,.25,.2), vec3(.012,.055,.085), smoothstep(0.,3.,depth));
        vec3 c = mix(body, refl*vec3(.78,.86,.9), clamp(fres+.14,0.,.92));
        c += vec3(1.,.8,.55)*pow(max(dot(reflect(-V,nrm),sun),0.),180.)*3.;
        float foam = (1.-smoothstep(0.,.45,depth))*smoothstep(.62,.95,n(p*2.2+time*.5)+.25*sin(time*1.6-depth*22.));
        c = mix(c, vec3(.85), clamp(foam,0.,1.)*.4);
        float dist = length(cameraPosition - vW);
        c = mix(c, fogColor, 1.-exp(-pow(dist*.0028,2.)));
        gl_FragColor = vec4(c, 1.);
      }`,
  };
  const water = new Reflector(new THREE.PlaneGeometry(1500, 1500), { shader, textureWidth: size, textureHeight: size, clipBias: 0.003, multisample: 0 });
  water.material.uniforms.tDepth.value = depthTex;
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_LEVEL;
  return water;
}

function buildStatics(map, M) {
  const chunks = new Map();
  const chunk = (x, z) => {
    const key = `${Math.floor(x / 90)},${Math.floor(z / 90)}`;
    let b = chunks.get(key);
    if (!b) chunks.set(key, b = new Builder());
    return b;
  };
  for (const p of map.props) {
    if (p.type === 'rock' || p.type === 'tree') continue;
    const b = chunk(p.x, p.z).at(p.x, p.y, p.z);
    const { sx, sy, sz } = p;
    if (p.type === 'wall') {
      const m = M.concrete[p.tone], alongX = sx > sz;
      b.add(chamfer(sx, sy, sz, 0.035), m, 0, sy / 2, 0);
      if (sy > 2) b.add(chamfer(alongX ? sx + 0.02 : sx + 0.08, 0.34, alongX ? sz + 0.08 : sz + 0.02, 0.025), M.trim, 0, 0.17, 0);
      else b.add(chamfer(sx + 0.07, 0.07, sz + 0.07, 0.015), M.trim, 0, sy > 0.9 ? sy - 0.02 : 0.02, 0);
    } else if (p.type === 'roof') {
      b.add(chamfer(sx, sy, sz, 0.07), M.roof, 0, sy / 2, 0);
      for (const s of [-1, 1]) {
        b.add(chamfer(sx, 0.16, 0.16, 0.04), M.trim, 0, sy + 0.05, s * (sz / 2 - 0.1));
        b.add(chamfer(0.16, 0.16, sz - 0.32, 0.04), M.trim, s * (sx / 2 - 0.1), sy + 0.05, 0);
      }
      for (let x = -sx / 2 + 0.8; x < sx / 2 - 0.5; x += 0.75) b.add(chamfer(0.09, 0.07, sz - 0.5, 0.02), M.roof, x, sy + 0.02, 0);
      b.add(chamfer(1.1, 0.45, 0.9, 0.08), M.trim, sx * 0.18, sy + 0.22, -sz * 0.14);
      for (let i = 0; i < 5; i++) b.add(chamfer(0.85, 0.02, 0.07, 0.006), M.steel, sx * 0.18, sy + 0.46, -sz * 0.14 - 0.3 + i * 0.15);
    } else if (p.type === 'floor') b.add(chamfer(sx, sy, sz, 0.02), M.concrete[1], 0, sy / 2, 0);
    else if (p.type === 'container') {
      const m = M.container[p.color], along = p.along === 'x';
      const L = 6.1, W = 2.45;
      b.at(p.x, p.y, p.z, along ? 0 : Math.PI / 2);
      b.add(chamfer(L - 0.14, sy - 0.16, W - 0.14, 0.02), m, 0, sy / 2, 0);
      for (let x = -L / 2 + 0.34; x < L / 2 - 0.25; x += 0.3) {
        for (const s of [-1, 1]) b.add(chamfer(0.15, sy - 0.34, 0.07, 0.03), m, x, sy / 2, s * (W / 2 - 0.05));
        b.add(chamfer(0.14, 0.05, W - 0.28, 0.02), m, x, sy - 0.07, 0);
      }
      for (const y of [0.09, sy - 0.09]) {
        for (const s of [-1, 1]) b.add(chamfer(L, 0.17, 0.13, 0.025), M.trim, 0, y, s * (W / 2 - 0.065));
        for (const s of [-1, 1]) b.add(chamfer(0.13, 0.17, W, 0.025), M.trim, s * (L / 2 - 0.065), y, 0);
      }
      for (const ex of [-1, 1]) for (const ez of [-1, 1]) {
        b.add(chamfer(0.13, sy, 0.13, 0.025), M.trim, ex * (L / 2 - 0.065), sy / 2, ez * (W / 2 - 0.065));
        for (const y of [0.08, sy - 0.08]) b.add(chamfer(0.19, 0.16, 0.19, 0.04), M.steel, ex * (L / 2 - 0.095), y, ez * (W / 2 - 0.095));
      }
      for (const z of [-0.75, -0.3, 0.3, 0.75]) {
        b.add(cyl(0.025, sy - 0.2, 8), M.steel, L / 2 - 0.03, sy / 2, z);
        b.add(chamfer(0.04, 0.05, 0.22, 0.01), M.steel, L / 2 - 0.02, 1.05, z + 0.08);
      }
    } else if (p.type === 'apc') {
      const along = sx > sz;
      b.at(p.x, p.y, p.z, along ? Math.PI / 2 : 0);   // hull profile runs along local Z
      b.add(profile([[-3.0, 0.55], [2.5, 0.55], [3.18, 1.05], [2.2, 1.65], [-2.8, 1.75], [-3.15, 1.2]], 2.3, 0.1), M.military);
      b.add(profile([[-1.2, 1.7], [0.9, 1.7], [0.5, 2.28], [-0.9, 2.28]], 1.6, 0.08), M.military);
      b.add(cyl(0.09, 1.7), M.gunmetal, 0, 2.0, -1.3, Math.PI / 2);
      b.add(cyl(0.3, 0.09, 16), M.trim, 0.35, 2.33, 0.3);
      for (const s of [-1, 1]) {
        for (const z of [-2.15, -0.72, 0.72, 2.15]) {
          b.add(cyl(0.55, 0.42, 18), M.rubber, s * 1.22, 0.55, z, 0, 0, Math.PI / 2);
          b.add(cyl(0.27, 0.46, 10), M.trim, s * 1.22, 0.55, z, 0, 0, Math.PI / 2);
          for (let a = 0; a < 6; a++) b.add(cyl(0.035, 0.5, 6), M.steel, s * 1.22, 0.55 + Math.sin(a) * 0.16, z + Math.cos(a) * 0.16, 0, 0, Math.PI / 2);
        }
        b.add(chamfer(0.22, 0.1, 5.4, 0.03), M.military, s * 1.24, 1.2, 0);
        b.add(chamfer(0.3, 0.18, 0.08, 0.03), M.lamp, s * 0.75, 1.02, -3.17);
        b.add(chamfer(0.04, 0.22, 0.55, 0.01), M.glass, s * 1.16, 1.45, -1.55);
      }
    } else if (p.type === 'crate') {
      b.add(chamfer(sx - 0.08, sy - 0.08, sz - 0.08, 0.02), M.wood, 0, sy / 2, 0);
      const t = sx * 0.11, h = sx / 2 - t / 2;
      for (const u of [-1, 1]) for (const v of [-1, 1]) {
        b.add(chamfer(sx, t, t, 0.015), M.wood, 0, sy / 2 + u * h, v * h);
        b.add(chamfer(t, sy, t, 0.015), M.wood, u * h, sy / 2, v * h);
        b.add(chamfer(t, t, sz, 0.015), M.wood, u * h, sy / 2 + v * h, 0);
        for (const w of [-1, 1]) b.add(chamfer(t * 1.15, t * 1.15, t * 1.15, 0.02), M.trim, u * h, sy / 2 + v * h, w * h);
      }
      for (const s of [-1, 1]) {
        b.add(chamfer(sx * 1.05, t * 0.8, 0.04, 0.008), M.wood, 0, sy / 2, s * (sz / 2 - 0.02), 0, 0, Math.PI / 4);
        b.add(chamfer(0.04, t * 0.8, sz * 1.05, 0.008), M.wood, s * (sx / 2 - 0.02), sy / 2, 0, Math.PI / 4);
      }
    } else if (p.type === 'barrier') {
      const alongX = sx > sz;
      b.at(p.x, p.y, p.z, alongX ? 0 : Math.PI / 2);
      b.add(profile([[-0.3, 0], [0.3, 0], [0.3, 0.18], [0.14, 0.34], [0.1, 1.05], [-0.1, 1.05], [-0.14, 0.34], [-0.3, 0.18]], 2.55, 0.025), M.concrete[0]);
      for (const x of [-0.8, 0, 0.8]) b.add(chamfer(0.36, 0.09, 0.23, 0.015), M.container[3], x, 0.88, 0);
    } else {                                   // tower post / platform / step
      b.add(chamfer(sx, sy, sz, 0.035), p.type === 'post' ? M.steel : M.trim, 0, sy / 2, 0);
      if (p.type === 'platform') for (const s of [-1, 1]) {
        for (const o of [-2.2, -1.1, 0, 1.1, 2.2]) b.add(chamfer(0.07, 1, 0.07, 0.015), M.steel, o, sy + 0.5, s * 2.25);
        b.add(chamfer(4.6, 0.07, 0.07, 0.015), M.steel, 0, sy + 1, s * 2.25);
        if (s < 0) { b.add(chamfer(0.07, 0.07, 4.6, 0.015), M.steel, -2.25, sy + 1, 0); for (const o of [-1.1, 0, 1.1]) b.add(chamfer(0.07, 1, 0.07, 0.015), M.steel, -2.25, sy + 0.5, o); }
      }
    }
  }
  const group = new THREE.Group();
  for (const b of chunks.values()) group.add(b.build());
  return group;
}

function eroded(seed) {
  const g = new THREE.IcosahedronGeometry(1, 3);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const big = fbm(v.x * 1.7 + v.y, v.z * 1.7 - v.y, seed, 4);
    const gully = 1 - Math.abs(fbm(Math.atan2(v.z, v.x) * 3.2, v.y * 0.8, seed + 3, 3) * 2 - 0.9);
    v.multiplyScalar(0.62 + big * 0.85 - Math.pow(Math.max(0, gully), 6) * 0.14);
    v.y *= 0.82;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function buildNature(map) {
  const group = new THREE.Group(), d = new THREE.Object3D(), c = new THREE.Color();
  const rocks = map.props.filter(p => p.type === 'rock');
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x77726a, roughness: 0.93, flatShading: true });
  for (let v = 0; v < 4; v++) {
    const list = rocks.filter(r => r.v === v);
    const mesh = new THREE.InstancedMesh(eroded(31 + v * 11), rockMat, list.length);
    list.forEach((r, i) => { d.position.set(r.x, r.y + r.s * 0.12, r.z); d.rotation.set(0, r.r, 0); d.scale.setScalar(r.s); d.updateMatrix(); mesh.setMatrixAt(i, d.matrix); });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  const trees = map.props.filter(p => p.type === 'tree');
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.26, 2.4, 7).translate(0, 1.1, 0), new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 }), trees.length);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, flatShading: true });
  const tiers = [[1.7, 2.2, 2.3], [1.35, 2.0, 3.5], [0.95, 1.8, 4.6]].map(([r, h, y]) => new THREE.InstancedMesh(new THREE.ConeGeometry(r, h, 9).translate(0, y, 0), leafMat, trees.length));
  trees.forEach((t, i) => {
    d.position.set(t.x, t.y - 0.1, t.z); d.rotation.set(0, t.r, 0); d.scale.setScalar(t.s); d.updateMatrix();
    trunk.setMatrixAt(i, d.matrix);
    c.setHSL(0.24 + Math.sin(t.r * 7) * 0.035, 0.38, 0.17 + Math.sin(t.r * 13) * 0.035);
    tiers.forEach(m => { m.setMatrixAt(i, d.matrix); m.setColorAt(i, c); });
  });
  [trunk, ...tiers].forEach(m => { m.castShadow = true; group.add(m); });

  // grass tufts
  const blade = new THREE.BufferGeometry(), verts = [];
  for (let i = 0; i < 7; i++) {
    const a = i * 0.9, x = Math.cos(a) * 0.14 * (i % 3), z = Math.sin(a) * 0.14 * (i % 3), h = 0.22 + (i % 4) * 0.07;
    verts.push(x - 0.022, 0, z, x + 0.022, 0, z, x + Math.cos(a) * 0.09, h, z + Math.sin(a) * 0.09);
  }
  blade.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  blade.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: verts.length }, (_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  const rand = rng(77), COUNT = 16000;
  const grass = new THREE.InstancedMesh(blade, new THREE.MeshStandardMaterial({ color: 0xffffff, side: THREE.DoubleSide, roughness: 1 }), COUNT);
  let n = 0;
  for (let tries = 0; tries < COUNT * 4 && n < COUNT; tries++) {
    const x = (rand() - 0.5) * WORLD * 0.85, z = (rand() - 0.5) * WORLD * 0.85, y = heightAt(map, x, z);
    if (y < 0.9 || y > 13 || map.pois.some(p => Math.hypot(x - p.x, z - p.z) < p.r * 0.85)) continue;
    d.position.set(x, y - 0.02, z); d.rotation.set(0, rand() * 6.28, 0); d.scale.setScalar(0.7 + rand() * 0.9); d.updateMatrix();
    grass.setMatrixAt(n, d.matrix);
    grass.setColorAt(n, c.setHSL(0.17 + rand() * 0.08, 0.42, 0.22 + rand() * 0.1));
    n++;
  }
  grass.count = n;
  grass.receiveShadow = true;
  grass.name = 'grass';
  group.add(grass);
  return group;
}

function lootModel(item, M) {
  const g = new THREE.Group();
  let color = 0xffffff;
  if (item.kind === 'weapon') {
    const w = buildWeapon(item.w, M); w.rotation.z = Math.PI / 2; w.scale.setScalar(1.35); g.add(w);
    color = item.w === 'sniper' ? 0xc56bff : item.w === 'rifle' ? 0xffb13b : 0x4ec9ff;
  } else {
    const b = new Builder();
    if (item.kind === 'medkit') {
      b.add(chamfer(0.4, 0.22, 0.3, 0.05), M.container[0]);
      b.add(chamfer(0.17, 0.02, 0.05, 0.005), M.lamp, 0, 0.115, 0); b.add(chamfer(0.05, 0.02, 0.17, 0.005), M.lamp, 0, 0.116, 0);
      color = 0xff5a5a;
    } else if (item.kind === 'armor') {
      b.add(profile([[-0.18, -0.2], [0.18, -0.2], [0.2, 0.08], [0.1, 0.2], [-0.1, 0.2], [-0.2, 0.08]], 0.09, 0.02), M.container[1], 0, 0, 0, 0, Math.PI / 2);
      color = 0x5a8cff;
    } else {
      b.add(chamfer(0.3, 0.19, 0.2, 0.03), M.military);
      for (let i = 0; i < 4; i++) b.add(cyl(0.022, 0.09, 8), M.brass, -0.09 + i * 0.06, 0.13, 0);
      color = 0xd8d26a;
    }
    g.add(b.build());
  }
  g.children[0].position.y = 0.45;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.42, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.6), transparent: true, opacity: 0.75, depthWrite: false }));
  ring.position.y = 0.06;
  g.add(ring);
  g.position.set(item.x, item.y, item.z);
  return g;
}

export function createWorld(scene, renderer, map, M, quality) {
  const env = createEnvironment(renderer);
  scene.environment = env;
  scene.environmentIntensity = 0.75;
  scene.fog = new THREE.FogExp2(FOG, 0.0028);
  const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), skyMaterial());
  scene.add(sky);
  scene.add(new THREE.HemisphereLight(0xbcd4ee, 0x5a4a35, 0.75));
  const sun = new THREE.DirectionalLight(0xffdfb4, 3.0);
  sun.castShadow = quality.shadows > 0;
  sun.shadow.mapSize.setScalar(quality.shadows || 512);
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 10, far: 200 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  const water = buildWater(map, quality.reflection);
  const nature = buildNature(map);
  if (!quality.grass) nature.getObjectByName('grass').visible = false;
  scene.add(buildTerrain(map), water, buildStatics(map, M), nature);

  // zone wall
  const zoneMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { time: { value: 0 } },
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform float time; varying vec2 vUv; varying vec3 vW;
      void main(){ float a = atan(vW.z, vW.x)*90.;
        float band = smoothstep(.85,1.,sin(vW.y*1.4 - time*2. + sin(a*.21+time)*2.));
        float f = (1.-vUv.y)*.34 + band*.22*(1.-vUv.y);
        gl_FragColor = vec4(vec3(.25,.6,1.6), f); }`,
  });
  const zone = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 96, 1, true), zoneMat);
  scene.add(zone);

  const loot = new Map();
  return {
    water, sun,
    addLoot(item) { if (loot.has(item.id)) return; const m = lootModel(item, M); loot.set(item.id, m); scene.add(m); },
    removeLoot(id) { const m = loot.get(id); if (m) { scene.remove(m); m.children[m.children.length - 1].geometry.dispose(); loot.delete(id); } },
    clearLoot() { for (const id of [...loot.keys()]) this.removeLoot(id); },
    update(time, focus, camPos, z) {
      water.material.uniforms.time.value = time;
      sky.material.uniforms.time.value = time;
      sky.position.copy(camPos);
      zoneMat.uniforms.time.value = time;
      zone.visible = z.r < 215 && z.r > 0.5;
      zone.position.set(z.x, 25, z.z);
      zone.scale.set(z.r, 60, z.r);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(SUN_DIR, 100);
      for (const [id, m] of loot) {
        const dx = m.position.x - camPos.x, dz = m.position.z - camPos.z;
        m.visible = dx * dx + dz * dz < 90 * 90;
        if (m.visible) m.children[0].rotation.y = time * 1.2 + id;
      }
    },
  };
}

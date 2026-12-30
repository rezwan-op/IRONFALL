// Procedural hard-surface models: chamfered solids, bevelled side profiles, merged per material.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---- surface erosion shader: paint chips, run-off streaks, grime -------------------------
const NOISE = `
float h31(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),
 mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm3(vec3 p){return .55*n3(p)+.3*n3(p*2.7)+.15*n3(p*7.3);}
`;
export function weather(mat, { scale = 1, chip = 0.3, streak = 0.4, grime = 0.3, chipColor = [0.16, 0.09, 0.05] } = {}) {
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWp = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWp;' + NOISE)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 wp = vWp * ${scale.toFixed(3)};
        float eN = fbm3(wp*1.7);
        float eStreak = smoothstep(.52,.8,fbm3(vec3(wp.x*5.,wp.y*.55,wp.z*5.)));
        float eChip = smoothstep(${(0.8 - chip * 0.22).toFixed(3)}, ${(0.83 - chip * 0.22).toFixed(3)}, fbm3(wp*3.1+7.));
        diffuseColor.rgb *= 1. - ${grime.toFixed(2)}*smoothstep(.35,.75,eN);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(.55,.42,.32), eStreak*${streak.toFixed(2)});
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${chipColor.join(',')}), eChip*${Math.min(1, chip * 2).toFixed(2)});`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + eChip*.3 + (eN-.5)*.35, .05, 1.);`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
        material.clearcoat *= 1. - eChip*.9;
        #endif`);
  };
  mat.customProgramCacheKey = () => `w${scale}|${chip}|${streak}|${grime}|${chipColor}`;
  return mat;
}

// ---- materials ------------------------------------------------------------------------
const std = (color, roughness = 0.8, metalness = 0, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
const coat = (color, roughness, metalness, clearcoat = 1, ccr = 0.08, extra = {}) =>
  new THREE.MeshPhysicalMaterial({ color, roughness, metalness, clearcoat, clearcoatRoughness: ccr, ...extra });

export function createMaterials() {
  const paint = c => weather(coat(c, 0.55, 0.35), { chip: 0.35, streak: 0.55, grime: 0.28 });
  return {
    concrete: [0x9a958a, 0x8d8f8a, 0xa5967e].map(c => weather(std(c, 0.9), { scale: 0.9, chip: 0.12, streak: 0.5, grime: 0.35, chipColor: [0.2, 0.19, 0.17] })),
    trim: weather(std(0x3e4245, 0.6, 0.5), { chip: 0.3 }),
    roof: weather(coat(0x4c5a5e, 0.5, 0.6, 0.6, 0.2), { streak: 0.5 }),
    container: [0xa23a2a, 0x1f5f8b, 0x2e7d55, 0xc58a1a, 0x6b7076].map(paint),
    military: weather(coat(0x49543a, 0.6, 0.3, 0.7, 0.15), { chip: 0.3, grime: 0.35 }),
    wood: weather(std(0x8a6a41, 0.85), { scale: 1.4, chip: 0.1, streak: 0.7, chipColor: [0.3, 0.2, 0.1] }),
    rubber: std(0x151515, 0.95),
    steel: coat(0x8f969c, 0.32, 0.95, 0.5, 0.15),
    gunmetal: coat(0x2b2f34, 0.38, 0.85, 0.8, 0.18),
    polymer: coat(0x17191b, 0.62, 0.15, 0.35, 0.35),
    tan: coat(0x8c7a55, 0.5, 0.3, 0.9, 0.12),
    brass: std(0xc9a24a, 0.3, 0.95),
    glass: coat(0x0b1c24, 0.04, 0.9, 1, 0.02),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.25, 0.1) }),
    lamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.1, 1.5) }),
    skin: std(0xa87659, 0.75),
    cloth: std(0x4d5245, 0.95),
  };
}

// ---- geometry -------------------------------------------------------------------------
const cache = new Map();
const cached = (key, make) => { let g = cache.get(key); if (!g) cache.set(key, g = make()); return g; };
const clean = g => { const n = g.index ? g.toNonIndexed() : g.clone(); n.deleteAttribute('uv'); return n; };

export function chamfer(w, h, d, c = 0.03) {
  c = Math.min(c, w / 3, h / 3, d / 3);
  return cached(`b${w},${h},${d},${c}`, () => {
    const pts = [];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const x = sx * w / 2, y = sy * h / 2, z = sz * d / 2;
      pts.push(new THREE.Vector3(x - sx * c, y - sy * c, z), new THREE.Vector3(x - sx * c, y, z - sz * c), new THREE.Vector3(x, y - sy * c, z - sz * c));
    }
    return clean(new ConvexGeometry(pts));
  });
}
export const cyl = (r, len, seg = 14, r2 = r) => cached(`c${r},${r2},${len},${seg}`, () => clean(new THREE.CylinderGeometry(r, r2, len, seg)));
/** Side profile in (forward, up) coordinates, extruded across X with a bevelled edge. */
export function profile(points, width, bevel = 0.008) {
  return cached(`p${points}|${width}|${bevel}`, () => {
    const s = new THREE.Shape(points.map(([f, u]) => new THREE.Vector2(f, u)));
    const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1 });
    g.translate(0, 0, -(width - bevel * 2) / 2);
    g.rotateY(Math.PI / 2);          // forward becomes -Z
    return clean(g);
  });
}

export class Builder {
  constructor() { this.parts = new Map(); this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.e = new THREE.Euler(); this.base = new THREE.Matrix4(); }
  at(x = 0, y = 0, z = 0, ry = 0) { this.base.makeRotationY(ry).setPosition(x, y, z); return this; }
  add(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    this.m.compose(new THREE.Vector3(x, y, z), this.q.setFromEuler(this.e.set(rx, ry, rz)), new THREE.Vector3(1, 1, 1)).premultiply(this.base);
    let list = this.parts.get(mat);
    if (!list) this.parts.set(mat, list = []);
    list.push(geo.clone().applyMatrix4(this.m));
    return this;
  }
  build(shadows = true) {
    const group = new THREE.Group();
    for (const [mat, list] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(list), mat);
      mesh.castShadow = mesh.receiveShadow = shadows;
      group.add(mesh);
      list.forEach(g => g.dispose());
    }
    return group;
  }
}

// ---- weapons (origin at the grip, muzzle towards -Z) ----------------------------------
export function buildWeapon(id, M) {
  const b = new Builder();
  const barrel = (r, from, to, y, mat = M.gunmetal, x = 0) => b.add(cyl(r, to - from), mat, x, y, -(from + to) / 2, Math.PI / 2);
  const bolt = (x, y, z) => b.add(cyl(0.007, 0.006, 6), M.steel, x, y, z, 0, 0, Math.PI / 2);
  const rail = (from, to, y) => { for (let f = from; f < to; f += 0.028) b.add(chamfer(0.028, 0.012, 0.016, 0.003), M.gunmetal, 0, y, -f); };
  const grip = () => b.add(profile([[-0.05, 0.01], [0.015, 0.01], [-0.012, -0.11], [-0.072, -0.105]], 0.034, 0.008), M.polymer);
  const guard = () => b.add(profile([[0.015, 0.012], [0.085, 0.012], [0.075, -0.025], [0.02, -0.025], [0.022, -0.018], [0.07, -0.018], [0.076, 0.006], [0.015, 0.006]], 0.01, 0.002), M.gunmetal);
  let muzzle = 0.6, sight = 0.12;

  if (id === 'pistol') {
    grip(); guard();
    b.add(profile([[-0.065, 0.01], [0.14, 0.01], [0.14, 0.035], [-0.065, 0.035]], 0.032), M.polymer);
    b.add(profile([[-0.07, 0.037], [0.155, 0.037], [0.155, 0.072], [0.13, 0.082], [-0.06, 0.082], [-0.07, 0.07]], 0.036), M.tan);
    for (let i = 0; i < 6; i++) b.add(chamfer(0.038, 0.032, 0.005, 0.001), M.gunmetal, 0, 0.059, 0.05 - i * 0.01);
    barrel(0.01, 0.15, 0.17, 0.062, M.steel);
    b.add(chamfer(0.008, 0.012, 0.01), M.gunmetal, 0, 0.087, -0.135);
    b.add(chamfer(0.022, 0.012, 0.012), M.gunmetal, 0, 0.087, 0.05);
    muzzle = 0.18; sight = 0.094;
  } else if (id === 'rifle' || id === 'smg') {
    const smg = id === 'smg';
    const body = smg ? M.polymer : M.tan;
    grip(); guard();
    b.add(profile([[-0.11, 0.012], [0.2, 0.012], [0.22, 0.03], [0.22, 0.095], [-0.09, 0.095], [-0.11, 0.075]], 0.052), body);
    const hg = smg ? 0.33 : 0.46;
    b.add(profile([[0.22, 0.028], [hg - 0.02, 0.028], [hg, 0.045], [hg, 0.085], [hg - 0.02, 0.095], [0.22, 0.095]], 0.056), M.gunmetal);
    for (let f = 0.25; f < hg - 0.04; f += 0.05) b.add(chamfer(0.06, 0.014, 0.028, 0.004), M.polymer, 0, 0.06, -f);
    barrel(0.012, hg, smg ? 0.4 : 0.62, 0.062);
    barrel(0.019, smg ? 0.39 : 0.6, smg ? 0.46 : 0.68, 0.062, M.steel);
    if (smg) b.add(profile([[0.07, 0.01], [0.115, 0.01], [0.135, -0.17], [0.092, -0.175]], 0.03), M.gunmetal);
    else b.add(profile([[0.08, 0.01], [0.155, 0.01], [0.175, -0.07], [0.215, -0.14], [0.145, -0.165], [0.105, -0.085]], 0.032), M.polymer);
    if (smg) { barrel(0.008, -0.3, -0.11, 0.08); b.add(profile([[-0.33, -0.03], [-0.3, -0.03], [-0.29, 0.095], [-0.33, 0.095]], 0.042), M.polymer); }
    else b.add(profile([[-0.11, 0.03], [-0.11, 0.085], [-0.34, 0.08], [-0.36, 0.06], [-0.36, -0.045], [-0.32, -0.05], [-0.22, 0.02]], 0.044), M.polymer);
    rail(-0.08, hg - 0.01, 0.103);
    // red-dot sight
    b.add(chamfer(0.05, 0.016, 0.075, 0.004), M.gunmetal, 0, 0.116, -0.05);
    for (const s of [-1, 1]) b.add(chamfer(0.008, 0.048, 0.05, 0.002), M.gunmetal, s * 0.026, 0.146, -0.05);
    b.add(chamfer(0.06, 0.008, 0.05, 0.002), M.gunmetal, 0, 0.172, -0.05);
    b.add(cyl(0.0022, 0.002, 8), M.glow, 0, 0.145, -0.065, Math.PI / 2);
    for (const s of [-1, 1]) { bolt(s * 0.028, 0.035, -0.02); bolt(s * 0.028, 0.035, -0.17); bolt(s * 0.028, 0.075, 0.07); }
    b.add(chamfer(0.006, 0.026, 0.07, 0.002), M.steel, 0.027, 0.064, -0.1);
    muzzle = smg ? 0.47 : 0.69; sight = 0.145;
  } else if (id === 'shotgun') {
    grip(); guard();
    b.add(profile([[-0.1, 0.012], [0.17, 0.012], [0.17, 0.09], [-0.07, 0.09], [-0.1, 0.07]], 0.05), M.gunmetal);
    barrel(0.017, 0.17, 0.7, 0.072, M.gunmetal);
    barrel(0.016, 0.17, 0.62, 0.032, M.steel);
    b.add(chamfer(0.052, 0.046, 0.17, 0.012), M.wood, 0, 0.032, -0.37);
    for (let i = 0; i < 6; i++) b.add(chamfer(0.056, 0.05, 0.01, 0.003), M.wood, 0, 0.032, -0.31 - i * 0.024);
    b.add(profile([[-0.1, 0.02], [-0.1, 0.075], [-0.39, 0.035], [-0.4, -0.08], [-0.35, -0.085], [-0.2, -0.005]], 0.042), M.wood);
    b.add(chamfer(0.01, 0.014, 0.01), M.brass, 0, 0.096, -0.68);
    muzzle = 0.71; sight = 0.102;
  } else {                                   // sniper
    grip(); guard();
    b.add(profile([[-0.12, 0.012], [0.34, 0.012], [0.36, 0.04], [0.22, 0.085], [-0.12, 0.085]], 0.054), M.military);
    b.add(profile([[-0.12, 0.085], [-0.4, 0.08], [-0.41, -0.07], [-0.35, -0.075], [-0.22, 0.012], [-0.12, 0.012]], 0.048), M.military);
    barrel(0.016, 0.22, 0.86, 0.072);
    barrel(0.025, 0.86, 0.95, 0.072, M.steel);
    b.add(profile([[0.06, 0.012], [0.14, 0.012], [0.135, -0.075], [0.07, -0.075]], 0.034), M.gunmetal);
    barrel(0.026, -0.08, 0.2, 0.14, M.gunmetal);
    barrel(0.038, 0.2, 0.27, 0.14, M.gunmetal);
    barrel(0.033, -0.13, -0.08, 0.14, M.gunmetal);
    b.add(cyl(0.03, 0.004), M.glass, 0, 0.14, -0.272, Math.PI / 2);
    b.add(cyl(0.016, 0.03), M.gunmetal, 0, 0.172, -0.06);
    for (const f of [-0.02, 0.14]) b.add(chamfer(0.022, 0.05, 0.028, 0.004), M.gunmetal, 0, 0.1, -f);
    for (const s of [-1, 1]) b.add(cyl(0.007, 0.2, 8), M.steel, s * 0.035, 0.03, -0.42, Math.PI / 2 - 0.08, 0, 0);
    b.add(cyl(0.008, 0.06, 8), M.steel, 0.05, 0.06, 0.04, 0, 0, Math.PI / 2);
    muzzle = 0.96; sight = 0.14;
  }
  const group = b.build();
  group.userData = { muzzle: new THREE.Vector3(0, id === 'pistol' ? 0.062 : 0.068, -muzzle), sight };
  return group;
}

// ---- soldier --------------------------------------------------------------------------
export function buildSoldier(M, accent) {
  const root = new THREE.Group();
  const acc = coat(accent, 0.45, 0.35, 1, 0.1);
  const part = (name, parent, x, y, z, fill) => {
    const b = new Builder(); fill(b);
    const g = b.build(); g.name = name; g.position.set(x, y, z); parent.add(g); return g;
  };
  for (const s of [-1, 1]) part(s < 0 ? 'legL' : 'legR', root, s * 0.13, 0.92, 0, b => {
    b.add(chamfer(0.19, 0.44, 0.21, 0.05), M.cloth, 0, -0.22, 0);
    b.add(chamfer(0.16, 0.4, 0.17, 0.04), M.cloth, 0, -0.62, 0.01);
    b.add(chamfer(0.15, 0.13, 0.09, 0.03), acc, 0, -0.46, -0.1);
    b.add(chamfer(0.18, 0.13, 0.3, 0.035), M.polymer, 0, -0.855, -0.04);
  });
  const torso = part('torso', root, 0, 0.92, 0, b => {
    b.add(chamfer(0.38, 0.16, 0.24, 0.05), M.polymer, 0, 0.05, 0);
    b.add(chamfer(0.42, 0.5, 0.24, 0.07), M.cloth, 0, 0.34, 0);
    b.add(profile([[-0.17, 0.2], [0.17, 0.2], [0.17, 0.42], [-0.17, 0.42]], 0.3, 0.02), M.military, 0, 0.04, -0.02);
    b.add(chamfer(0.3, 0.26, 0.07, 0.03), acc, 0, 0.42, -0.16);
    for (let i = -1; i <= 1; i++) b.add(chamfer(0.09, 0.13, 0.07, 0.015), M.military, i * 0.105, 0.21, -0.16);
    b.add(chamfer(0.34, 0.4, 0.16, 0.05), M.military, 0, 0.36, 0.19);
    b.add(chamfer(0.28, 0.12, 0.06, 0.02), acc, 0, 0.45, 0.28);
    b.add(cyl(0.012, 0.28, 6), M.steel, 0.13, 0.68, 0.2);
  });
  part('head', torso, 0, 0.64, 0, b => {
    b.add(cyl(0.07, 0.1), M.skin, 0, 0, 0);
    b.add(chamfer(0.19, 0.2, 0.2, 0.06), M.skin, 0, 0.11, 0);
    b.add(new THREE.SphereGeometry(0.155, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.56).toNonIndexed().deleteAttribute('uv'), acc, 0, 0.14, 0);
    b.add(chamfer(0.22, 0.07, 0.07, 0.02), M.glass, 0, 0.14, -0.11);
    b.add(chamfer(0.14, 0.07, 0.06, 0.02), M.polymer, 0, 0.055, -0.095);
    for (const s of [-1, 1]) b.add(chamfer(0.05, 0.1, 0.09, 0.02), M.polymer, s * 0.15, 0.11, 0);
  });
  const arms = new THREE.Group(); arms.name = 'arms'; arms.position.set(0, 0.5, 0); torso.add(arms);
  const limb = (b, from, to, r, mat) => {
    const a = new THREE.Vector3(...from), c = new THREE.Vector3(...to), d = c.clone().sub(a);
    const g = chamfer(r, d.length() + 0.04, r, r * 0.25).clone();
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    b.add(g, mat, (a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2);
  };
  part('armMesh', arms, 0, 0, 0, b => {
    for (const s of [-1, 1]) b.add(chamfer(0.14, 0.12, 0.18, 0.045), acc, s * 0.27, 0.04, 0);
    limb(b, [0.27, 0, 0], [0.24, -0.24, -0.04], 0.12, M.cloth);
    limb(b, [0.24, -0.24, -0.04], [0.1, -0.16, -0.24], 0.1, M.cloth);
    limb(b, [-0.27, 0, 0], [-0.19, -0.2, -0.24], 0.12, M.cloth);
    limb(b, [-0.19, -0.2, -0.24], [0.04, -0.12, -0.46], 0.1, M.cloth);
    b.add(chamfer(0.09, 0.09, 0.1, 0.025), M.polymer, 0.09, -0.15, -0.26);
    b.add(chamfer(0.09, 0.09, 0.1, 0.025), M.polymer, 0.05, -0.11, -0.47);
  });
  const gun = new THREE.Group(); gun.name = 'gun'; gun.position.set(0.08, -0.11, -0.28); arms.add(gun);
  part('chute', root, 0, 0, 0, b => {
    const dome = new THREE.SphereGeometry(2.1, 14, 6, 0, Math.PI * 2, 0, 1.0).toNonIndexed().deleteAttribute('uv');
    b.add(dome, acc, 0, 2.3, 0);
    for (const [x, z] of [[1.55, 0], [-1.55, 0], [0, 1.55], [0, -1.55]]) {
      const top = new THREE.Vector3(x, 3.45, z), bottom = new THREE.Vector3(0, 1.4, 0), d = top.clone().sub(bottom);
      const line = cyl(0.008, d.length(), 4).clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
      b.add(line, M.polymer, x / 2, 2.425, z / 2);
    }
  });
  root.getObjectByName('chute').children.forEach(m => { m.material = m.material.clone(); m.material.side = THREE.DoubleSide; });
  return root;
}

// Post-processing: bloom, filmic tone mapping, then a lift/gamma/gain colour grade.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export const GRADES = {
  'Tactical':    { lift: [-0.012, 0.004, 0.022], gamma: [1.0, 1.0, 0.98], gain: [1.07, 1.0, 0.93], sat: 0.98, contrast: 1.1 },
  'Golden hour': { lift: [0.012, 0.0, -0.008], gamma: [1.06, 1.0, 0.92], gain: [1.12, 1.01, 0.85], sat: 1.12, contrast: 1.06 },
  'Cold front':  { lift: [0.0, 0.012, 0.03], gamma: [0.95, 1.0, 1.07], gain: [0.92, 0.99, 1.08], sat: 0.78, contrast: 1.14 },
  'Bleach':      { lift: [0.0, 0.0, 0.0], gamma: [1.0, 1.0, 1.0], gain: [1.03, 1.02, 1.0], sat: 0.5, contrast: 1.26 },
  'Neutral':     { lift: [0, 0, 0], gamma: [1, 1, 1], gain: [1, 1, 1], sat: 1, contrast: 1 },
};

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, lift: { value: new THREE.Vector3() }, gamma: { value: new THREE.Vector3(1, 1, 1) }, gain: { value: new THREE.Vector3(1, 1, 1) },
    sat: { value: 1 }, contrast: { value: 1 }, time: { value: 0 }, damage: { value: 0 }, zone: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 lift,gamma,gain; uniform float sat,contrast,time,damage,zone; varying vec2 vUv;
    void main(){
      vec2 d = vUv-.5; float r2 = dot(d,d);
      vec2 ca = d*r2*(.006 + damage*.03);
      vec3 c = vec3(texture2D(tDiffuse,vUv+ca).r, texture2D(tDiffuse,vUv).g, texture2D(tDiffuse,vUv-ca).b);
      c = pow(max(c*gain + lift*(1.-c), 0.), 1./gamma);
      float l = dot(c, vec3(.2126,.7152,.0722));
      c = mix(vec3(l), c, sat);
      c = (c-.5)*contrast + .5;
      c *= 1. - smoothstep(.16,.62,r2)*.55;
      c = mix(c, vec3(.55,.02,.0), smoothstep(.06,.45,r2)*damage);
      c = mix(c, c*vec3(.6,.75,1.35)+vec3(0.,.01,.06), zone*.75);
      c += (fract(sin(dot(vUv*vec2(1387.1,911.3)+time, vec2(12.9898,78.233)))*43758.5453)-.5)*.026;
      gl_FragColor = vec4(c,1.);
    }`,
};

export function createPipeline(renderer, scene, camera, viewScene, viewCamera, quality) {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: quality.msaa });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const view = new RenderPass(viewScene, viewCamera);
  view.clear = false; view.clearDepth = true;
  composer.addPass(view);
  if (quality.bloom) composer.addPass(new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.32, 0.45, 1.25));
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
  return {
    composer, uniforms: grade.uniforms,
    setGrade(name) {
      const g = GRADES[name] || GRADES.Tactical, u = grade.uniforms;
      u.lift.value.fromArray(g.lift); u.gamma.value.fromArray(g.gamma); u.gain.value.fromArray(g.gain);
      u.sat.value = g.sat; u.contrast.value = g.contrast;
    },
    resize(w, h) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); },
  };
}

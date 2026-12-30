// All sound is synthesised with WebAudio: layered gunshots, distance filtering, speed-of-sound delay, reverb.
const SHOTS = {
  //        body cutoff, body length, thump Hz, crack, loudness, tail
  pistol:  { f: 3200, len: 0.13, thump: 180, crack: 0.5, vol: 0.55, tail: 0.18 },
  smg:     { f: 3800, len: 0.09, thump: 160, crack: 0.45, vol: 0.45, tail: 0.14 },
  rifle:   { f: 2600, len: 0.18, thump: 130, crack: 0.75, vol: 0.7, tail: 0.3 },
  shotgun: { f: 1500, len: 0.34, thump: 90, crack: 0.55, vol: 0.95, tail: 0.45 },
  sniper:  { f: 2100, len: 0.45, thump: 75, crack: 1.0, vol: 1.0, tail: 0.75 },
};

export function createAudio() {
  let ctx, master, reverb, noise, windGain;
  let muted = false;
  const ear = { x: 0, y: 0, z: 0, yaw: 0 };

  function init() {
    if (ctx) { ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6;
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.8;
    master.connect(comp); comp.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const ir = ctx.createBuffer(2, ctx.sampleRate * 1.6, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const a = ir.getChannelData(ch);
      for (let i = 0; i < a.length; i++) a[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / a.length, 3.2);
    }
    reverb = ctx.createConvolver(); reverb.buffer = ir;
    const wet = ctx.createGain(); wet.gain.value = 0.5;
    reverb.connect(wet); wet.connect(master);
    const wind = ctx.createBufferSource(); wind.buffer = noise; wind.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
    windGain = ctx.createGain(); windGain.gain.value = 0.05;
    const lfo = ctx.createOscillator(), depth = ctx.createGain();
    lfo.frequency.value = 0.11; depth.gain.value = 160; lfo.connect(depth); depth.connect(lp.frequency); lfo.start();
    wind.connect(lp); lp.connect(windGain); windGain.connect(master); wind.start();
  }

  // returns an input node placed in the world (or centred when pos is null)
  function place(pos, send = 0) {
    const input = ctx.createGain();
    let delay = 0, node = input;
    if (pos) {
      const dx = pos.x - ear.x, dz = pos.z - ear.z, d = Math.hypot(dx, pos.y - ear.y, dz);
      input.gain.value = 1 / (1 + d / 16);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 17000 / (1 + d / 28);
      node.connect(lp); node = lp;
      if (ctx.createStereoPanner) {
        const pan = ctx.createStereoPanner();
        pan.pan.value = d < 0.5 ? 0 : Math.max(-0.9, Math.min(0.9, (dx * Math.cos(ear.yaw) - dz * Math.sin(ear.yaw)) / Math.hypot(dx, dz || 1e-3)));
        node.connect(pan); node = pan;
      }
      delay = Math.min(1, d / 343);
      send *= 1 + Math.min(2, d / 60);
    }
    node.connect(master);
    if (send) { const s = ctx.createGain(); s.gain.value = send; node.connect(s); s.connect(reverb); }
    return { input, t: ctx.currentTime + delay };
  }

  function burst(out, t, { type = 'lowpass', f = 2000, f2 = f, q = 0.7, vol = 0.5, len = 0.1, attack = 0.002 }) {
    const src = ctx.createBufferSource(); src.buffer = noise;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.Q.value = q;
    fl.frequency.setValueAtTime(f, t); fl.frequency.exponentialRampToValueAtTime(Math.max(40, f2), t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    src.connect(fl); fl.connect(g); g.connect(out);
    src.start(t, Math.random()); src.stop(t + len + 0.02);
  }
  function tone(out, t, { f = 440, f2 = f, vol = 0.3, len = 0.1, type = 'sine' }) {
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + len + 0.02);
  }
  const play = (pos, send, fn) => { if (ctx && !muted) { const p = place(pos, send); fn(p.input, p.t); } };
  const click = (o, t, f, vol = 0.25) => { burst(o, t, { type: 'bandpass', f, q: 6, vol, len: 0.035 }); tone(o, t, { f: f * 0.4, f2: f * 0.2, vol: vol * 0.25, len: 0.03, type: 'square' }); };

  return {
    init,
    get muted() { return muted; },
    toggle() { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.8; return muted; },
    listen(pos, yaw, falling) {
      ear.x = pos.x; ear.y = pos.y; ear.z = pos.z; ear.yaw = yaw;
      if (windGain) windGain.gain.value += ((falling ? 0.35 : 0.05) - windGain.gain.value) * 0.05;
    },
    shot(weapon, pos) {
      const s = SHOTS[weapon] || SHOTS.rifle;
      play(pos, s.tail, (o, t) => {
        const v = s.vol * (0.9 + Math.random() * 0.2);
        burst(o, t, { type: 'highpass', f: 2500, vol: v * s.crack, len: 0.025, attack: 0.0005 });
        burst(o, t, { f: s.f * 2, f2: 180, vol: v, len: s.len });
        burst(o, t + 0.008, { type: 'bandpass', f: s.f * 0.35, f2: 120, q: 0.9, vol: v * 0.7, len: s.len * 1.5 });
        tone(o, t, { f: s.thump, f2: s.thump * 0.3, vol: v * 0.9, len: s.len * 0.9 });
        if (!pos) click(o, t + 0.05, 3200, 0.1);
        if (weapon === 'shotgun') { click(o, t + 0.34, 1200); click(o, t + 0.47, 1600); }
        if (weapon === 'sniper') { click(o, t + 0.55, 1800); click(o, t + 0.8, 1300); }
      });
    },
    reload(dur = 1.6, pos) {
      play(pos, 0.05, (o, t) => {
        click(o, t + 0.08, 1500); burst(o, t + 0.12, { type: 'bandpass', f: 800, q: 2, vol: 0.15, len: 0.12 });
        click(o, t + dur * 0.55, 1100, 0.35); click(o, t + dur * 0.82, 2200, 0.3); click(o, t + dur * 0.9, 1700, 0.3);
      });
    },
    dry() { play(null, 0, (o, t) => click(o, t, 2600, 0.3)); },
    impact(pos, mat) {
      play(pos, 0.1, (o, t) => {
        if (mat === 'metal') { tone(o, t, { f: 2100 + Math.random() * 900, f2: 1700, vol: 0.2, len: 0.22, type: 'triangle' }); burst(o, t, { type: 'highpass', f: 3000, vol: 0.3, len: 0.04 }); }
        else if (mat === 'flesh') burst(o, t, { f: 700, f2: 200, vol: 0.5, len: 0.08 });
        else if (mat === 'water') burst(o, t, { type: 'bandpass', f: 1400, f2: 500, vol: 0.4, len: 0.25, attack: 0.02 });
        else burst(o, t, { type: 'bandpass', f: mat === 'dirt' ? 600 : 1800, q: 1.2, vol: 0.45, len: 0.09 });
      });
    },
    step(pos, soft) { play(pos, 0, (o, t) => burst(o, t, { f: 500 + Math.random() * 400, f2: 180, vol: soft ? 0.09 : 0.2, len: 0.075 })); },
    hit(head) { play(null, 0, (o, t) => { click(o, t, 3800, 0.3); if (head) tone(o, t, { f: 1900, vol: 0.2, len: 0.18, type: 'triangle' }); }); },
    hurt() { play(null, 0, (o, t) => { burst(o, t, { f: 900, f2: 150, vol: 0.45, len: 0.14 }); tone(o, t, { f: 120, f2: 60, vol: 0.4, len: 0.16 }); }); },
    pickup() { play(null, 0, (o, t) => { tone(o, t, { f: 620, f2: 700, vol: 0.14, len: 0.07 }); tone(o, t + 0.07, { f: 930, vol: 0.14, len: 0.09 }); }); },
    heal() { play(null, 0, (o, t) => { for (let i = 0; i < 3; i++) tone(o, t + i * 0.16, { f: 360 + i * 110, vol: 0.1, len: 0.15 }); }); },
    kill() { play(null, 0.2, (o, t) => { tone(o, t, { f: 300, f2: 150, vol: 0.3, len: 0.25, type: 'triangle' }); click(o, t, 900, 0.35); }); },
    siren() { play(null, 0.4, (o, t) => { for (let i = 0; i < 3; i++) tone(o, t + i * 0.45, { f: 420, f2: 620, vol: 0.14, len: 0.36, type: 'sawtooth' }); }); },
    fanfare(win) { play(null, 0.5, (o, t) => (win ? [392, 523, 659, 784] : [330, 262, 196]).forEach((f, i) => tone(o, t + i * 0.18, { f, vol: 0.2, len: 0.5, type: 'triangle' }))); },
  };
}

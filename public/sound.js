// Game music and sound effects, synthesized live with the Web Audio API: no audio files to host or license.
// On/off and volume are per device (localStorage) and apply instantly.

let ctx = null, master, verb, noise;
const pref = { on: false, volume: Number(localStorage.getItem('volume') ?? 70) };
let wanted = null, playing = null;

export function setupSound({ defaultOn }) {
  const saved = localStorage.getItem('sound');
  pref.on = saved ? saved === 'on' : defaultOn;
  // Browsers only start audio after a tap or key press on the page.
  for (const ev of ['pointerdown', 'keydown', 'touchend']) addEventListener(ev, () => pref.on && wake(), { capture: true });
  document.addEventListener('visibilitychange', () => { if (ctx) document.hidden ? ctx.suspend() : pref.on && ctx.resume(); });
}
export const soundOn = () => pref.on;
export const soundVolume = () => pref.volume;
export function setSoundOn(on) {
  pref.on = on;
  localStorage.setItem('sound', on ? 'on' : 'off');
  if (on) wake();
  level();
  sync();
}
export function setVolume(v) { pref.volume = v; localStorage.setItem('volume', v); level(); }
// The background loop for this screen (null = silence). Repeated calls with the same name keep it playing.
export function bgm(name) { wanted = TRACKS[name] ? name : null; sync(); }
export function sfx(name, ...args) { if (pref.on && ctx?.state === 'running') SFX[name](ctx.currentTime + 0.03, ...args); }

function wake() {
  if (!ctx) {
    ctx = new AudioContext();
    build(ctx);
    ctx.onstatechange = sync;
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iPhone: play even with the silent switch on
  }
  if (ctx.state !== 'running' && !document.hidden) ctx.resume();
}
function build(c) {
  ctx = c;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -12; comp.ratio.value = 4;
  comp.connect(c.destination);
  master = c.createGain(); master.connect(comp);
  level();
  verb = c.createConvolver();
  const len = c.sampleRate * 2.4, ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
  verb.buffer = ir;
  const wet = c.createGain(); wet.gain.value = 0.35; verb.connect(wet); wet.connect(master);
  noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate);
  const nd = noise.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
}
function level() { if (master) master.gain.setTargetAtTime(pref.on ? (pref.volume / 100) ** 2 : 0, ctx.currentTime, 0.03); }
function sync() {
  const name = pref.on && ctx?.state === 'running' ? wanted : null;
  if (playing?.name === name) return;
  playing?.stop();
  playing = name ? loop(name) : null;
}

// Step sequencer: calls the track once per 16th note, scheduling ~0.3 s ahead so timer jitter never gaps.
function loop(name) {
  const tr = TRACKS[name], bus = ctx.createGain(), t0 = ctx.currentTime, d = 15 / tr.bpm;
  let input = bus;
  if (tr.lowpass) { input = filter('lowpass', tr.lowpass); input.connect(bus); }
  bus.connect(master);
  bus.gain.setValueAtTime(0, t0); bus.gain.linearRampToValueAtTime(tr.gain, t0 + 1);
  let step = 0, next = t0 + 0.05;
  const tick = () => {
    if (next < ctx.currentTime) next = ctx.currentTime + 0.02; // the tab stalled: skip ahead instead of bunching notes
    while (next < ctx.currentTime + 0.3) {
      const s = step % (tr.bars * 16);
      tr.step(input, s, next + (tr.swing && s % 4 === 2 ? tr.swing * d : 0), d);
      step++; next += d;
    }
  };
  tick();
  const id = setInterval(tick, 60);
  return {
    name,
    stop() {
      clearInterval(id);
      const t = ctx.currentTime;
      bus.gain.cancelScheduledValues(t); bus.gain.setValueAtTime(bus.gain.value, t); bus.gain.linearRampToValueAtTime(0, t + 0.6);
      setTimeout(() => bus.disconnect(), 1500);
    },
  };
}

// ---------- building blocks ----------
const hz = (n) => 440 * 2 ** ((n - 69) / 12);
const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const m = (s) => { const [, l, acc, o] = /^([A-G])([#b]?)(\d)$/.exec(s); return 12 * (+o + 1) + NOTE[l] + (acc === '#') - (acc === 'b'); };
// Melody bars as [step, note, length in 16ths] -> Map(absolute step -> [[midi, steps]])
function seq(bars) {
  const map = new Map();
  bars.forEach((bar, b) => bar.forEach(([i, n, len]) => { const k = b * 16 + i; if (!map.has(k)) map.set(k, []); map.get(k).push([m(n), len]); }));
  return map;
}
const chords = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.split(' ').map(m)])); // first note = bass

function filter(type, f, q = 0.7) { const x = ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; x.Q.value = q; return x; }
// Gain stage into `out`, plus an optional send to the shared reverb.
function amp(out, send = 0) {
  const g = ctx.createGain(); g.gain.value = 0; g.connect(out);
  if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s); s.connect(verb); }
  return g;
}
// attack -> decay toward sustain -> release after dur. Returns the time the sound is silent.
function env(p, t, dur, { vel, a = 0.005, dec = 0.3, sus = 0, rel = 0.1 }) {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(vel, t + a);
  p.setTargetAtTime(vel * sus, t + a, dec / 3);
  p.setTargetAtTime(0, t + Math.max(dur, a), rel / 4);
  return t + Math.max(dur, a) + rel;
}
function osc(type, f, t, end, dest, detune = 0) {
  const o = ctx.createOscillator();
  if (type instanceof PeriodicWave) o.setPeriodicWave(type); else o.type = type;
  o.frequency.setValueAtTime(f, t); o.detune.value = detune;
  o.connect(dest); o.start(t); o.stop(end + 0.05);
  return o;
}
function hiss(t, end, dest) { const s = ctx.createBufferSource(); s.buffer = noise; s.connect(dest); s.start(t, Math.random() * 1.5, end - t + 0.05); return s; }
let pulse25;
const pulse = () => pulse25 ??= (() => { // 25 % pulse wave, the classic 8-bit lead
  const re = new Float32Array(48), im = new Float32Array(48);
  for (let k = 1; k < 48; k++) re[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * 0.25);
  return ctx.createPeriodicWave(re, im);
})();

// ---------- instruments: (out, time, midi, length s, velocity) ----------
function marimba(o, t, n, vel) {
  const g = amp(o, 0.18), end = env(g.gain, t, 0.01, { vel, dec: 0.45 });
  osc('sine', hz(n), t, end, g);
  const g2 = amp(o), e2 = env(g2.gain, t, 0.01, { vel: vel * 0.35, dec: 0.06 });
  osc('sine', hz(n) * 4, t, e2, g2);
}
function pluck(o, t, n, dur, vel, bright = 2500) {
  const f = filter('lowpass', bright), g = amp(o, 0.12); f.connect(g);
  const end = env(g.gain, t, dur, { vel, dec: 0.25, sus: 0.15, rel: 0.08 });
  osc('triangle', hz(n), t, end, f); osc('sawtooth', hz(n), t, end, f, 6);
}
function epiano(o, t, n, dur, vel) { // two-operator FM: a Rhodes-like bell that mellows as it rings
  const g = amp(o, 0.2), end = env(g.gain, t, dur, { vel, a: 0.004, dec: 1.4, sus: 0.25, rel: 0.35 });
  const c = osc('sine', hz(n), t, end, g);
  const idx = ctx.createGain(); idx.gain.setValueAtTime(hz(n) * 1.6, t); idx.gain.setTargetAtTime(hz(n) * 0.25, t, 0.25);
  osc('sine', hz(n), t, end, idx); idx.connect(c.frequency);
}
function bass(o, t, n, dur, vel, cut = 500) {
  const f = filter('lowpass', cut * 3, 4), g = amp(o); f.connect(g);
  f.frequency.setValueAtTime(cut * 4, t); f.frequency.setTargetAtTime(cut, t, 0.06);
  const end = env(g.gain, t, dur, { vel, dec: 0.3, sus: 0.6, rel: 0.06 });
  osc('sawtooth', hz(n), t, end, f); osc('sine', hz(n), t, end, g);
}
function sub(o, t, n, dur, vel) { const g = amp(o), end = env(g.gain, t, dur, { vel, a: 0.01, dec: 0.5, sus: 0.7, rel: 0.12 }); osc('triangle', hz(n), t, end, g); }
function pad(o, t, n, dur, vel, cut = 1400) {
  const f = filter('lowpass', cut), g = amp(o, 0.3); f.connect(g);
  const end = env(g.gain, t, dur, { vel, a: 0.35, dec: 1, sus: 0.85, rel: 0.7 });
  osc('sawtooth', hz(n), t, end, f, -9); osc('sawtooth', hz(n), t, end, f, 9);
}
function lead(o, t, n, dur, vel, wave = 'square', vib = 14) {
  const f = filter('lowpass', 4200), g = amp(o, 0.15); f.connect(g);
  const end = env(g.gain, t, dur, { vel, a: 0.008, dec: 0.2, sus: 0.7, rel: 0.05 });
  const v = osc(wave, hz(n), t, end, f);
  if (dur > 0.2 && vib) { // vibrato only on held notes
    const lfo = ctx.createOscillator(), dep = ctx.createGain(); lfo.frequency.value = 5.5;
    dep.gain.setValueAtTime(0, t); dep.gain.linearRampToValueAtTime(vib, t + 0.25);
    lfo.connect(dep); dep.connect(v.detune); lfo.start(t); lfo.stop(end);
  }
}
function flute(o, t, n, dur, vel, from) { // breathy wooden flute (daegeum / shakuhachi colour), optional slide up into the note
  const g = amp(o, 0.3), end = env(g.gain, t, dur, { vel, a: 0.07, dec: 0.4, sus: 0.85, rel: 0.18 });
  const v = osc('sine', hz(from ?? n), t, end, g);
  if (from) v.frequency.exponentialRampToValueAtTime(hz(n), t + 0.14);
  const h2 = amp(o), e2 = env(h2.gain, t, dur, { vel: vel * 0.18, a: 0.07, dec: 0.4, sus: 0.8, rel: 0.15 });
  osc('triangle', hz(n) * 2, t, e2, h2);
  const bp = filter('bandpass', hz(n) * 2, 1.2), bg = amp(o); bp.connect(bg);
  env(bg.gain, t, dur, { vel: vel * 0.5, a: 0.03, dec: 0.15, sus: 0.25, rel: 0.1 }); hiss(t, end, bp);
  const lfo = ctx.createOscillator(), dep = ctx.createGain(); lfo.frequency.value = 5;
  dep.gain.setValueAtTime(0, t); dep.gain.linearRampToValueAtTime(18, t + 0.4); lfo.connect(dep); dep.connect(v.detune); lfo.start(t); lfo.stop(end);
}
function brass(o, t, n, dur, vel) {
  const f = filter('lowpass', 600, 1.5), g = amp(o, 0.25); f.connect(g);
  f.frequency.setValueAtTime(500, t); f.frequency.linearRampToValueAtTime(3600, t + 0.05); f.frequency.setTargetAtTime(1700, t + 0.05, 0.15);
  const end = env(g.gain, t, dur, { vel, a: 0.025, dec: 0.25, sus: 0.75, rel: 0.12 });
  for (const dt of [-7, 0, 7]) { const v = osc('sawtooth', hz(n), t, end, f, dt); v.detune.setValueAtTime(dt - 25, t); v.detune.linearRampToValueAtTime(dt, t + 0.05); }
}
function bell(o, t, n, vel) {
  for (const [r, a, dec] of [[1, 1, 1.4], [2.76, 0.4, 0.5], [5.4, 0.2, 0.2]]) {
    const g = amp(o, 0.25), end = env(g.gain, t, 0.01, { vel: vel * a, dec });
    osc('sine', hz(n) * r, t, end, g);
  }
}
const ks = new Map();
function koto(o, t, n, vel) { // Karplus-Strong plucked string (koto / gayageum)
  if (!ks.has(n)) {
    const sr = ctx.sampleRate, len = Math.floor(sr * 1.8), N = Math.max(2, Math.round(sr / hz(n) - 0.5));
    const buf = ctx.createBuffer(1, len, sr), y = buf.getChannelData(0);
    for (let i = 0; i < N; i++) y[i] = Math.random() * 2 - 1;
    for (let i = 1; i < N; i++) y[i] = 0.5 * (y[i] + y[i - 1]);
    for (let i = N + 1; i < len; i++) y[i] = 0.498 * (y[i - N] + y[i - N - 1]);
    ks.set(n, buf);
  }
  const s = ctx.createBufferSource(), f = filter('lowpass', 3200), g = amp(o, 0.25);
  s.buffer = ks.get(n); s.connect(f); f.connect(g); g.gain.value = vel; s.start(t);
}

// drums
function kick(o, t, vel, low = 45) {
  const g = amp(o), end = env(g.gain, t, 0.01, { vel, dec: 0.3 });
  const v = osc('sine', 150, t, end, g); v.frequency.exponentialRampToValueAtTime(low, t + 0.12);
}
function snare(o, t, vel, bright = 1800) {
  const bp = filter('bandpass', bright, 0.8), g = amp(o, 0.15); bp.connect(g);
  hiss(t, env(g.gain, t, 0.01, { vel, dec: 0.16 }), bp);
  const g2 = amp(o), e2 = env(g2.gain, t, 0.01, { vel: vel * 0.5, dec: 0.07 });
  osc('triangle', 190, t, e2, g2);
}
function clap(o, t, vel) {
  const bp = filter('bandpass', 1300, 1.2), g = amp(o, 0.25); bp.connect(g);
  for (const dt of [0, 0.011, 0.022]) { g.gain.setValueAtTime(vel, t + dt); g.gain.setTargetAtTime(0.0001, t + dt, 0.004); }
  g.gain.setValueAtTime(vel * 0.8, t + 0.033); g.gain.setTargetAtTime(0, t + 0.033, 0.05);
  hiss(t, t + 0.3, bp);
}
function hat(o, t, vel, open) {
  const hp = filter('highpass', 7500), g = amp(o); hp.connect(g);
  hiss(t, env(g.gain, t, 0.01, { vel, dec: open ? 0.25 : 0.04 }), hp);
}
function shaker(o, t, vel) { const bp = filter('bandpass', 6500, 1.5), g = amp(o); bp.connect(g); hiss(t, env(g.gain, t, 0.01, { vel, a: 0.012, dec: 0.05 }), bp); }
function wood(o, t, f, vel) { // clock tick / woodblock
  const bp = filter('bandpass', f, 6), g = amp(o, 0.1); bp.connect(g);
  const end = env(g.gain, t, 0.01, { vel, a: 0.001, dec: 0.05 }); osc('square', f, t, end, bp);
}
function taiko(o, t, vel, f = 85) {
  const g = amp(o, 0.3), end = env(g.gain, t, 0.01, { vel, dec: 0.55 });
  const v = osc('sine', f * 1.6, t, end, g); v.frequency.exponentialRampToValueAtTime(f, t + 0.08);
  const lp = filter('lowpass', 700), g2 = amp(o); lp.connect(g2); hiss(t, env(g2.gain, t, 0.01, { vel: vel * 0.6, dec: 0.05 }), lp);
}
function crash(o, t, vel, dec = 1.6) {
  const hp = filter('highpass', 3500), g = amp(o, 0.3); hp.connect(g);
  hiss(t, env(g.gain, t, 0.01, { vel, a: 0.002, dec }), hp);
}
function crackle(o, t, vel) { const hp = filter('highpass', 2500), g = amp(o); hp.connect(g); hiss(t, env(g.gain, t, 0.002, { vel, a: 0.001, dec: 0.006 }), hp); }

// ---------- background music: six moods to choose from ----------
const TRACKS = {
  // Bright, bouncy pop (lobby): four-on-the-floor, offbeat stabs, marimba hook. C G Am F.
  pop: (() => {
    const C = chords({ C: 'C2 C4 E4 G4', G: 'G1 B3 D4 G4', Am: 'A1 C4 E4 A4', F: 'F1 C4 F4 A4' });
    const prog = ['C', 'G', 'Am', 'F', 'C', 'G', 'F', 'G'];
    const mel = seq([
      [[0, 'E5', 2], [2, 'G5', 2], [4, 'C6', 3], [8, 'B5', 2], [10, 'G5', 2], [12, 'E5', 4]],
      [[0, 'D5', 2], [2, 'G5', 2], [4, 'B5', 3], [8, 'A5', 2], [10, 'G5', 2], [12, 'D5', 4]],
      [[0, 'C5', 2], [2, 'E5', 2], [4, 'A5', 3], [8, 'G5', 2], [10, 'E5', 2], [12, 'C5', 2], [14, 'D5', 2]],
      [[0, 'E5', 3], [4, 'F5', 2], [6, 'A5', 2], [8, 'C6', 6], [14, 'A5', 2]],
      [[0, 'E5', 2], [2, 'G5', 2], [4, 'C6', 3], [8, 'B5', 2], [10, 'G5', 2], [12, 'E5', 4]],
      [[0, 'D5', 2], [2, 'G5', 2], [4, 'B5', 3], [8, 'A5', 2], [10, 'G5', 2], [12, 'D5', 4]],
      [[0, 'A5', 2], [2, 'G5', 2], [4, 'F5', 2], [6, 'E5', 2], [8, 'F5', 2], [10, 'G5', 2], [12, 'A5', 4]],
      [[0, 'B5', 2], [2, 'A5', 2], [4, 'G5', 2], [6, 'F5', 2], [8, 'D5', 4], [12, 'G4', 2], [14, 'B4', 2]],
    ]);
    return {
      bpm: 120, bars: 8, gain: 0.65,
      step(o, s, t, d) {
        const b = s >> 4, i = s % 16, [root, ...ch] = C[prog[b]];
        if (i % 4 === 0) kick(o, t, 0.8);
        if (i === 4 || i === 12) clap(o, t, 0.35);
        if (i % 4 === 2) hat(o, t, 0.16, i === 14 && b % 2 === 1); else if (i % 2) hat(o, t, 0.05);
        if ([0, 3, 6, 8, 11, 14].includes(i)) bass(o, t, root + (i === 3 || i === 11 ? 12 : 0), d * 1.6, 0.32, 380);
        if (i % 4 === 2) for (const n of ch) pluck(o, t, n, d * 1.2, 0.045);
        for (const [n] of mel.get(s) || []) marimba(o, t, n, 0.3);
      },
    };
  })(),

  // Lo-fi café: swung, mellow electric piano 7th chords, soft drums, vinyl crackle.
  lofi: (() => {
    const C = chords({ F: 'F2 A3 C4 E4 G4', Em: 'E2 G3 B3 D4 F#4', Dm: 'D2 F3 A3 C4 E4', C: 'C2 E3 G3 B3 D4', G: 'G1 F3 B3 E4 A4' });
    const prog = ['F', 'Em', 'Dm', 'C', 'F', 'Em', 'Dm', 'G'];
    const mel = seq([
      [[4, 'E5', 2], [6, 'G5', 2], [8, 'A5', 6]],
      [[4, 'D5', 2], [6, 'E5', 2], [8, 'B4', 6]],
      [[4, 'C5', 2], [6, 'D5', 2], [8, 'F5', 4], [12, 'E5', 2]],
      [[0, 'D5', 4], [4, 'E5', 8]],
      [[6, 'A5', 2], [8, 'G5', 2], [10, 'E5', 4]],
      [], [[4, 'F5', 2], [6, 'E5', 2], [8, 'C5', 6]], [[2, 'B4', 2], [4, 'D5', 8]],
    ]);
    return {
      bpm: 78, bars: 8, gain: 1.1, swing: 0.45, lowpass: 3800,
      step(o, s, t, d) {
        const b = s >> 4, i = s % 16, [root, ...ch] = C[prog[b]];
        if (i === 0 || i === 10) kick(o, t, 0.55, 50);
        if (i === 4 || i === 12) snare(o, t, 0.22, 1400);
        if (i % 2 === 0) hat(o, t, i % 4 ? 0.05 : 0.08);
        if (i === 0) ch.forEach((n, k) => epiano(o, t + k * 0.012, n, d * 9, 0.09));
        if (i === 10) ch.forEach((n, k) => epiano(o, t + k * 0.012, n, d * 5, 0.06));
        if (i === 0) sub(o, t, root, d * 8, 0.3);
        if (i === 10) sub(o, t, root, d * 4, 0.24);
        if (i === 14) sub(o, t, root + 7, d * 2, 0.2);
        for (const [n, len] of mel.get(s) || []) epiano(o, t, n, d * len, 0.11);
        if (Math.random() < 0.35) crackle(o, t + Math.random() * d, 0.02 + Math.random() * 0.04);
      },
    };
  })(),

  // Tick-tock thinking: clock ticks, pulsing bass and pizzicato arpeggios. Am F Dm E.
  tick: (() => {
    const C = chords({ Am: 'A1 A3 C4 E4', F: 'F1 F3 A3 C4', Dm: 'D2 D3 F3 A3', E: 'E1 E3 G#3 B3' });
    const prog = ['Am', 'F', 'Dm', 'E'];
    const arp = [0, 1, 2, 1, 0, 1, 2, 3];
    return {
      bpm: 104, bars: 4, gain: 0.95,
      step(o, s, t, d) {
        const b = s >> 4, i = s % 16, [root, ...ch] = C[prog[b]];
        if (i % 4 === 0) wood(o, t, 1900, 0.13); else if (i % 4 === 2) wood(o, t, 1250, 0.1);
        if (i === 0 || i === 8) kick(o, t, 0.45);
        shaker(o, t, i % 2 ? 0.03 : 0.05);
        bass(o, t, root + (i % 4 === 2 ? 12 : 0), d * 0.6, 0.2, 320);
        if (i % 2 === 0) { const k = arp[(i / 2) % 8]; pluck(o, t, (ch[k] ?? ch[0] + 12) + 12, d * 0.8, 0.07, 1800); }
        if (i === 0) for (const n of ch) pad(o, t, n, d * 15, 0.025, 900);
      },
    };
  })(),

  // 8-bit arcade: pulse-wave lead, triangle bass, noise drums. C Am F G.
  chip: (() => {
    const C = chords({ C: 'C3 C5 E5 G5', Am: 'A2 A4 C5 E5', F: 'F2 F4 A4 C5', G: 'G2 G4 B4 D5' });
    const prog = ['C', 'Am', 'F', 'G', 'C', 'Am', 'F', 'G'];
    const mel = seq([
      [[0, 'G5', 2], [2, 'C6', 2], [4, 'E6', 3], [8, 'D6', 2], [10, 'C6', 2], [12, 'G5', 4]],
      [[0, 'A5', 2], [2, 'C6', 2], [4, 'E6', 3], [8, 'D6', 2], [10, 'C6', 2], [12, 'A5', 4]],
      [[0, 'F5', 2], [2, 'A5', 2], [4, 'C6', 2], [6, 'F6', 2], [8, 'E6', 2], [10, 'D6', 2], [12, 'C6', 4]],
      [[0, 'B5', 2], [2, 'D6', 2], [4, 'G6', 4], [8, 'F6', 2], [10, 'E6', 2], [12, 'D6', 4]],
      [[0, 'G5', 2], [2, 'C6', 2], [4, 'E6', 3], [8, 'D6', 2], [10, 'C6', 2], [12, 'G5', 4]],
      [[0, 'A5', 2], [2, 'C6', 2], [4, 'E6', 3], [8, 'D6', 2], [10, 'C6', 2], [12, 'A5', 4]],
      [[0, 'A5', 2], [2, 'C6', 2], [4, 'F6', 4], [8, 'E6', 2], [10, 'F6', 2], [12, 'G6', 4]],
      [[0, 'G6', 2], [2, 'F6', 2], [4, 'E6', 2], [6, 'D6', 2], [8, 'B5', 4], [12, 'G5', 4]],
    ]);
    return {
      bpm: 150, bars: 8, gain: 1,
      step(o, s, t, d) {
        const b = s >> 4, i = s % 16, [root, ...ch] = C[prog[b]];
        if (i === 0 || i === 8 || i === 10) kick(o, t, 0.6, 60);
        if (i === 4 || i === 12) { const hp = filter('highpass', 1200), g = amp(o); hp.connect(g); hiss(t, env(g.gain, t, 0.01, { vel: 0.25, dec: 0.1 }), hp); }
        if (i % 2) hat(o, t, 0.06);
        if (i % 2 === 0) sub(o, t, root + (i % 4 === 2 ? 12 : 0), d * 0.9, 0.35);
        lead(o, t, ch[i % 3] - 12, d * 0.5, 0.03, 'square', 0); // fast chord arpeggio underneath
        for (const [n, len] of mel.get(s) || []) lead(o, t, n, d * len * 0.9, 0.09, pulse(), 18);
      },
    };
  })(),

  // Funky quiz show (results): syncopated bass, brass hits, clav, ghost-noted drums. Em7 Am7 B7.
  funk: (() => {
    const C = chords({ Em: 'E2 G4 B4 D5', Am: 'A1 G4 C5 E5', B: 'B1 A4 D#5 F#5' });
    const prog = ['Em', 'Em', 'Am', 'B'];
    const bassLine = { 0: 0, 3: 12, 6: 0, 7: 10, 10: 7, 12: 0, 14: 12 };
    return {
      bpm: 106, bars: 4, gain: 0.65,
      step(o, s, t, d) {
        const b = s >> 4, i = s % 16, [root, ...ch] = C[prog[b]];
        if (i === 0 || i === 10 || (i === 3 && b % 2)) kick(o, t, 0.8);
        if (i === 4 || i === 12) snare(o, t, 0.4); else if (i === 7 || i === 15) snare(o, t, 0.07);
        hat(o, t, i % 4 === 0 ? 0.12 : i % 2 ? 0.04 : 0.08, i === 14);
        if (i in bassLine) bass(o, t, root + bassLine[i], d * (i % 4 === 3 ? 0.7 : 1.4), 0.36, 600);
        if ([2, 5, 9, 13].includes(i)) for (const n of ch) pluck(o, t, n - 12, d * 0.5, 0.03, 3500);
        if ((i === 6 || i === 14) && b % 2 === 0) for (const n of ch) brass(o, t, n, d * 0.9, 0.05);
        if (b === 3 && (i === 0 || i === 2)) for (const n of ch) brass(o, t, n, d * 1.2, 0.05);
      },
    };
  })(),

  // Korea–Japan festival: koto / gayageum arpeggios, taiko, wooden flute in D minor pentatonic.
  festival: (() => {
    const C = chords({ Dm: 'D2 D4 A4 D5 F5', C: 'C2 C4 G4 C5 D5', Bb: 'Bb1 Bb3 F4 Bb4 D5', Am: 'A1 A3 E4 A4 C5' });
    const prog = ['Dm', 'C', 'Bb', 'Am', 'Dm', 'C', 'Bb', 'Am'];
    const pat = [0, 1, 2, 3, 2, 1, 2, 1];
    const mel = seq([
      [[0, 'D5', 4], [4, 'F5', 2], [6, 'G5', 2], [8, 'A5', 6], [14, 'C6', 2]],
      [[0, 'A5', 4], [4, 'G5', 2], [6, 'F5', 2], [8, 'G5', 8]],
      [[0, 'D5', 2], [2, 'F5', 2], [4, 'G5', 2], [6, 'A5', 2], [8, 'C6', 4], [12, 'D6', 4]],
      [[0, 'C6', 2], [2, 'A5', 2], [4, 'G5', 4], [8, 'A5', 8]],
      [], [], [[8, 'D6', 4], [12, 'C6', 2], [14, 'A5', 2]], [[0, 'G5', 4], [4, 'A5', 12]],
    ]);
    return {
      bpm: 96, bars: 8, gain: 1.3,
      step(o, s, t, d) {
        const b = s >> 4, i = s % 16, [root, ...ch] = C[prog[b]];
        if (i === 0) taiko(o, t, 0.9); else if (i === 6) taiko(o, t, 0.5); else if (i === 8) taiko(o, t, 0.75);
        if (i === 4 || i === 12) wood(o, t, 900, 0.12); else if (b === 7 && i >= 12) wood(o, t, 900, 0.08);
        if (i % 2 === 0) shaker(o, t, 0.035);
        if (i % 2 === 0) koto(o, t, ch[pat[(i / 2) % 8]], 0.22);
        if (i === 0) koto(o, t, root + 12, 0.3);
        for (const [n, len] of mel.get(s) || []) flute(o, t, n, d * len * 0.95, 0.13, len >= 6 ? n - 2 : null);
      },
    };
  })(),
};

// ---------- sound effects for the end-of-game show ----------
function gong(o, t, vel, f = 118) { // jing: deep Korean gong with a slow beating hum and a falling pitch
  for (const [r, a, dec] of [[1, 1, 5], [1.012, 0.7, 5], [1.49, 0.45, 3.5], [2.02, 0.4, 3], [2.62, 0.25, 2.2], [3.3, 0.15, 1.5]]) {
    const g = amp(o, 0.35), end = env(g.gain, t, 0.01, { vel: vel * a * 0.5, a: 0.02, dec });
    const v = osc('sine', f * r * 1.02, t, end, g); v.frequency.exponentialRampToValueAtTime(f * r * 0.985, t + 2.5);
  }
  const lp = filter('lowpass', 500), g = amp(o); lp.connect(g); hiss(t, env(g.gain, t, 0.01, { vel: vel * 0.4, dec: 0.08 }), lp);
}
function buk(o, t, vel) { // buk: barrel drum
  const g = amp(o, 0.3), end = env(g.gain, t, 0.01, { vel, dec: 0.45 });
  osc('sine', 120, t, end, g).frequency.exponentialRampToValueAtTime(62, t + 0.12);
  const g2 = amp(o), e2 = env(g2.gain, t, 0.01, { vel: vel * 0.3, dec: 0.2 }); osc('sine', 190, t, e2, g2);
  const lp = filter('lowpass', 900), g3 = amp(o); lp.connect(g3); hiss(t, env(g3.gain, t, 0.01, { vel: vel * 0.5, dec: 0.04 }), lp);
}
function nabal(o, t, n, dur, vel) { // nabal: long brass horn, rising into pitch
  const f = filter('lowpass', 1100, 1.2), g = amp(o, 0.3); f.connect(g);
  const end = env(g.gain, t, dur, { vel, a: 0.25, dec: 1, sus: 0.9, rel: 0.4 });
  for (const dt of [-6, 0, 6]) { const v = osc('sawtooth', hz(n), t, end, f, dt); v.detune.setValueAtTime(dt - 45, t); v.detune.linearRampToValueAtTime(dt, t + 0.35); }
}
// Taepyeongso (the shawm of daechwita): one reedy, nasal voice for the whole phrase so slides stay continuous.
// notes: [start s, note, length s, slide-from note?]
function taepyeongso(o, t0, notes, vel) {
  const end = t0 + Math.max(...notes.map(([s, , l]) => s + l)) + 0.3;
  const shaper = ctx.createWaveShaper(), curve = new Float32Array(256);
  for (let i = 0; i < 256; i++) curve[i] = Math.tanh(((i / 255) * 2 - 1) * 2.5);
  shaper.curve = curve;
  const hp = filter('highpass', 550), p1 = filter('peaking', 1350, 2.5), p2 = filter('peaking', 2900, 3), lp = filter('lowpass', 6500);
  p1.gain.value = 9; p2.gain.value = 7;
  const g = amp(o, 0.3);
  shaper.connect(hp); hp.connect(p1); p1.connect(p2); p2.connect(lp); lp.connect(g);
  const first = m(notes[0][1]);
  const a = osc('sawtooth', hz(first), t0, end, shaper), b = osc('square', hz(first), t0, end, shaper, 6);
  const lfo = ctx.createOscillator(), dep = ctx.createGain(); lfo.frequency.value = 6.3; dep.gain.value = 28;
  lfo.connect(dep); dep.connect(a.detune); dep.connect(b.detune); lfo.start(t0); lfo.stop(end);
  g.gain.setValueAtTime(0, t0);
  for (const [s, note, l, fromNote] of notes) {
    const t = t0 + s, n = m(note), from = fromNote && m(fromNote);
    for (const v of [a, b]) {
      v.frequency.setValueAtTime(hz(from || n), t);
      v.frequency.exponentialRampToValueAtTime(hz(n), t + (from ? (from > n ? 0.25 : 0.16) : 0.02));
    }
    g.gain.setTargetAtTime(vel * 0.55, t, 0.004); // tongued attack
    g.gain.setTargetAtTime(vel, t + 0.02, 0.02);
    g.gain.setTargetAtTime(vel * 0.75, t + l - 0.05, 0.02);
  }
  g.gain.setTargetAtTime(0, end - 0.3, 0.08);
}

const SFX = {
  // A podium column pops up: whoosh rising into a bright two-note "ta-da". high: 2nd place sits higher than 3rd.
  rise(t, high) {
    const bp = filter('bandpass', 300, 1.8), g = amp(master, 0.2); bp.connect(g);
    bp.frequency.setValueAtTime(300, t); bp.frequency.exponentialRampToValueAtTime(3200, t + 0.5);
    hiss(t, env(g.gain, t, 0.35, { vel: 0.35, a: 0.3, dec: 0.2, sus: 0.6, rel: 0.12 }), bp);
    const base = high ? m('C5') : m('G4');
    const sg = amp(master), se = env(sg.gain, t, 0.4, { vel: 0.08, a: 0.25, dec: 0.2, sus: 0.8, rel: 0.1 });
    osc('triangle', hz(base - 12), t, se, sg).frequency.exponentialRampToValueAtTime(hz(base), t + 0.45);
    marimba(master, t + 0.45, base, 0.32); marimba(master, t + 0.45, base + 7, 0.22);
    marimba(master, t + 0.58, base + 12, 0.36); marimba(master, t + 0.58, base + 16, 0.22);
  },
  // Snare roll that swells for `dur` seconds (the dimmed screen before 1st place), over a timpani rumble.
  drumroll(t, dur = 2.4) {
    for (let x = 0; x < dur - 0.02; x += 0.048) snare(master, t + x, (0.08 + 0.32 * (x / dur) ** 1.6) * (0.85 + Math.random() * 0.3), 2400);
    const hp = filter('highpass', 5000), g = amp(master, 0.2); hp.connect(g); // cymbal swell into the hit
    g.gain.setValueAtTime(0, t + dur - 1.2); g.gain.linearRampToValueAtTime(0.12, t + dur); g.gain.setValueAtTime(0, t + dur + 0.01);
    hiss(t + dur - 1.2, t + dur, hp);
    const tg = amp(master), te = env(tg.gain, t, dur, { vel: 0.18, a: dur, dec: 1, sus: 1, rel: 0.05 });
    osc('sine', 65, t, te, tg);
    const trem = ctx.createOscillator(), td = ctx.createGain();
    trem.frequency.value = 18; td.gain.value = 0.06; trem.connect(td); td.connect(tg.gain); trem.start(t); trem.stop(te);
  },
  // 1st place rises: cymbal crash, timpani and a brass "ta-ta-ta-taa ta-TAAA" in C major with a glockenspiel sparkle.
  fanfare(t) {
    crash(master, t, 0.5, 2); kick(master, t, 0.9, 40);
    const line = [[0, 'G4', 0.1], [0.13, 'G4', 0.1], [0.26, 'G4', 0.1], [0.39, 'C5', 0.5], [0.97, 'G4', 0.16]];
    for (const [s, n, l] of line) { brass(master, t + s, m(n), l, 0.09); brass(master, t + s, m(n) - 12, l, 0.06); }
    for (const n of ['E4', 'G4']) brass(master, t + 0.39, m(n), 0.5, 0.05);
    for (const n of ['C4', 'E4', 'G4', 'C5', 'E5', 'G5']) brass(master, t + 1.18, m(n), 1.5, 0.07);
    for (const [s, f] of [[0.39, 65.4], [0.97, 49], [1.18, 65.4]]) { const g = amp(master, 0.2), e = env(g.gain, t + s, 0.01, { vel: 0.5, dec: 0.9 }); osc('sine', f, t + s, e, g); }
    crash(master, t + 1.18, 0.45, 2.2); snare(master, t + 1.18, 0.4);
    ['C6', 'E6', 'G6', 'C7', 'E7'].forEach((n, k) => bell(master, t + 1.2 + k * 0.07, m(n), 0.12));
  },
  // MVP herald (daechwita style): jing gong and buk drum, a nabal horn call, then the taepyeongso melody.
  // Lines up with mvpShow(): herald up at 0, speech bubble at 0.9 s, scroll opens at 2.0 s, confetti at 2.8 s.
  daechwita(t) {
    gong(master, t, 0.9); buk(master, t, 0.9);
    nabal(master, t + 0.1, m('Bb3'), 1.6, 0.11);
    for (const [s, v] of [[0.45, 0.5], [0.9, 0.7], [1.35, 0.5], [1.6, 0.35], [2.0, 0.95], [2.4, 0.5], [2.8, 0.8], [3.2, 0.5], [3.6, 0.6], [4.0, 0.5], [4.4, 0.6]]) buk(master, t + s, v);
    crash(master, t + 2.0, 0.35, 2.4); gong(master, t + 2.8, 0.7);
    nabal(master, t + 2.0, m('Bb3'), 2.6, 0.09);
    taepyeongso(master, t + 0.9, [
      [0, 'Bb5', 0.95, 'Ab5'], [0.95, 'C6', 0.17], [1.12, 'Bb5', 0.17], [1.29, 'Ab5', 0.22],
      [1.51, 'Bb5', 0.75], [2.26, 'Ab5', 0.2], [2.46, 'F5', 0.3], [2.76, 'Eb5', 1.2, 'F5'],
    ], 0.1);
    gong(master, t + 4.7, 0.8); crash(master, t + 4.7, 0.3, 2);
  },
};


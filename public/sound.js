// Big-screen music and sound effects, synthesized live with the Web Audio API: no audio files to host or license.
// On/off and volume are kept in the browser (localStorage) and apply instantly.

let ctx = null, master, music, verb, noise;
const pref = { on: false, volume: Number(localStorage.getItem('volume') ?? 70) };
let wanted = null, playing = null;

export function setupSound({ defaultOn }) {
  const saved = localStorage.getItem('sound');
  pref.on = saved ? saved === 'on' : defaultOn;
  // Browsers only start audio after a tap or key press on the page.
  for (const ev of ['pointerdown', 'keydown', 'touchend', 'focus']) addEventListener(ev, () => pref.on && wake(), { capture: true });
  document.addEventListener('visibilitychange', () => { if (ctx) document.hidden ? ctx.suspend() : pref.on && wake(); });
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
// The background loop for this screen (null = silence). Repeated calls with the same name keep it playing;
// a new name fades the old loop out and the new one in.
export function bgm(name) { wanted = TRACKS[name] ? name : null; sync(); }
// Sound effects play over the music, which drops out while they sound (the results-screen sounds only dip it).
const DIP = new Set(['count', 'dings', 'gauge', 'chime', 'chime1']);
export function sfx(name, ...args) {
  if (!pref.on || ctx?.state !== 'running') return;
  const t = ctx.currentTime + 0.03;
  duckUntil(t + SFX[name](t, ...args), DIP.has(name) ? 0.35 : 0);
}
// Keep the music down for a whole sequence of effects (the podium), not just each one.
export function duck(seconds) { if (pref.on && ctx?.state === 'running') duckUntil(ctx.currentTime + seconds, 0); }

function wake() {
  if (!ctx) {
    ctx = new AudioContext();
    build(ctx);
    // Some browsers pause audio on their own (a dialog, another app taking the speakers): resume without waiting for a click.
    ctx.onstatechange = () => { if (ctx.state !== 'running' && pref.on && !document.hidden) ctx.resume().catch(() => {}); sync(); };
    if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iPhone: play even with the silent switch on
  }
  if (ctx.state !== 'running' && !document.hidden) ctx.resume().catch(() => {});
}
function build(c) {
  ctx = c;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -10; comp.knee.value = 4; comp.ratio.value = 12; comp.attack.value = 0.001; comp.release.value = 0.2; // a limiter: nothing clips at full volume
  comp.connect(c.destination);
  master = c.createGain(); master.connect(comp);
  music = c.createGain(); music.connect(master); // background loops go through here so effects can duck them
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
let duckEnd = 0;
function duckUntil(end, level) {
  const g = music.gain, now = ctx.currentTime;
  duckEnd = Math.max(duckEnd, end);
  g.cancelScheduledValues(now); g.setValueAtTime(g.value, now);
  g.linearRampToValueAtTime(level, now + 0.25);
  g.setValueAtTime(level, duckEnd);
  g.linearRampToValueAtTime(1, duckEnd + 1.5);
}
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
  bus.connect(music);
  bus.gain.setValueAtTime(0, t0); bus.gain.linearRampToValueAtTime(tr.gain, t0 + 1.5); // fade in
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
      bus.gain.cancelScheduledValues(t); bus.gain.setValueAtTime(bus.gain.value, t); bus.gain.linearRampToValueAtTime(0, t + 1.2); // fade out
      setTimeout(() => bus.disconnect(), 2000);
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
// ring: a struck instrument (gong, drum, cymbal) rings out over its whole decay instead of being released at
// `dur`. Without it a hit is cut about 0.1 s in, which the music and fanfare were tuned with, so they keep it.
function env(p, t, dur, { vel, a = 0.005, dec = 0.3, sus = 0, rel = 0.1, ring = false }) {
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(vel, t + a);
  p.setTargetAtTime(vel * sus, t + a, dec / 3);
  if (ring) return t + a + dec * 2;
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
function hiss(t, end, dest) { // white noise from t to end (loops, so long cymbal tails never run out)
  const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; s.connect(dest); s.start(t, Math.random() * 1.5, end - t + 0.05); return s;
}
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
function crash(o, t, vel, dec = 1.6) {
  const hp = filter('highpass', 3500), g = amp(o, 0.3); hp.connect(g);
  hiss(t, env(g.gain, t, 0.01, { vel, a: 0.002, dec }), hp);
}
function crackle(o, t, vel) { const hp = filter('highpass', 2500), g = amp(o); hp.connect(g); hiss(t, env(g.gain, t, 0.002, { vel, a: 0.001, dec: 0.006 }), hp); }

// ---------- background music ----------
const TRACKS = {
  // ① Bright, bouncy pop (lobby): four-on-the-floor, offbeat stabs, marimba hook. C G Am F.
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

  // ② Lo-fi café (thinking alone, team talk): swung, mellow electric piano 7th chords, soft drums, vinyl crackle.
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

  // ③ Tick-tock thinking (last minute of team talk): clock ticks, pulsing bass and pizzicato arpeggios. Am F Dm E.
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

  // ⑤ Funky quiz show (from "all submitted" to the end): syncopated bass, brass hits, clav, ghost-noted drums. Em7 Am7 B7.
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

};

// ---------- sound effects (big screen) ----------
// Each effect returns how long it sounds in seconds, so sfx() keeps the music down for exactly that long.
function timpani(o, t, f, vel) { const g = amp(o, 0.2), e = env(g.gain, t, 0.01, { vel, dec: 0.9 }); osc('sine', f, t, e, g); }
function blip(o, t, n, vel) { // short bright plink (score counter)
  const g = amp(o, 0.15), end = env(g.gain, t, 0.01, { vel, dec: 0.07 });
  osc('triangle', hz(n), t, end, g); osc('sine', hz(n) * 2, t, end, g);
}
function chimeNote(o, t, n, vel, dec = 0.7) { // a small struck bell that rings out ("ding")
  for (const [r, a, d] of [[1, 1, dec], [2.76, 0.35, dec * 0.4], [5.4, 0.15, dec * 0.2]]) {
    const g = amp(o, 0.3), end = env(g.gain, t, 0.01, { vel: vel * a, dec: d, ring: true });
    osc('sine', hz(n) * r, t, end, g);
  }
}
function applause(o, t, dur, vel) { // many hands: short band-passed noise bursts at random moments, swelling then fading
  for (let x = 0; x < dur; x += 0.012 + Math.random() * 0.02) {
    const p = x / dur, a = vel * Math.min(1, p * 4) * (1 - p) ** 0.7;
    const bp = filter('bandpass', 900 + Math.random() * 1800, 1.4), g = amp(o, 0.1); bp.connect(g);
    hiss(t + x, env(g.gain, t + x, 0.005, { vel: a * (0.4 + Math.random() * 0.6), a: 0.002, dec: 0.03 }), bp);
  }
}
function whistle(o, t, vel) { // a cheering whistle sliding up, then down
  const g = amp(o, 0.2), end = env(g.gain, t, 0.55, { vel, a: 0.05, dec: 0.3, sus: 0.9, rel: 0.12 });
  const v = osc('sine', 1700, t, end, g);
  v.frequency.exponentialRampToValueAtTime(2900, t + 0.25); v.frequency.exponentialRampToValueAtTime(2300, t + 0.6);
}
// Daechwita instruments, built heavy at the bottom: the ensemble plays outdoors, so everything gets a long room.
// Jing: big Korean gong. A soft padded mallet, then a long "jiiing" in the range any speaker can play: the
// upper partials swell in after the hit (the bloom), close pairs beat against each other (the "woong-woong" hum)
// and the whole sound sinks a little in pitch as it rings for many seconds.
function gong(o, t, vel, f = 150) {
  const partials = [ // [ratio, level, decay s, swell-in s]
    [0.5, 0.45, 7, 0.03], [1, 1, 9, 0.02], [1.006, 0.8, 9, 0.02],
    [1.49, 0.75, 7, 0.25], [1.496, 0.55, 7, 0.32], [2.03, 0.65, 6, 0.35], [2.042, 0.45, 6, 0.42],
    [2.76, 0.35, 4, 0.2], [3.4, 0.25, 3, 0.12], [4.3, 0.12, 1.6, 0.05],
  ];
  for (const [r, a, dec, att] of partials) {
    const g = amp(o, 0.55), end = env(g.gain, t, 0.01, { vel: vel * a * 0.4, a: att, dec, ring: true });
    const v = osc('sine', f * r * 1.025, t, end, g); v.frequency.exponentialRampToValueAtTime(f * r * 0.985, t + 4);
  }
  const g = amp(o), e = env(g.gain, t, 0.01, { vel: vel * 0.35, dec: 0.2, ring: true }); // padded mallet: a low thud, no click
  osc('sine', 80, t, e, g);
  const lp = filter('lowpass', 350), gn = amp(o); lp.connect(gn); hiss(t, env(gn.gain, t, 0.01, { vel: vel * 0.2, dec: 0.05 }), lp);
}
function buk(o, t, vel) { // yonggo: big barrel drum. Deep boom, a ringing sub, the shell, and the stick's slap
  const g = amp(o, 0.4), end = env(g.gain, t, 0.01, { vel, dec: 0.9, ring: true });
  osc('sine', 110, t, end, g).frequency.exponentialRampToValueAtTime(52, t + 0.18);
  const s = amp(o), se = env(s.gain, t, 0.01, { vel: vel * 0.6, a: 0.008, dec: 1.2, ring: true });
  osc('sine', 47, t, se, s);
  const g2 = amp(o, 0.2), e2 = env(g2.gain, t, 0.01, { vel: vel * 0.35, dec: 0.25, ring: true });
  osc('triangle', 165, t, e2, g2).frequency.exponentialRampToValueAtTime(120, t + 0.2);
  const lp = filter('lowpass', 1800), g3 = amp(o, 0.2); lp.connect(g3); hiss(t, env(g3.gain, t, 0.01, { vel: vel * 0.55, dec: 0.035 }), lp);
}
function bara(o, t, vel) { // jabara: big hand cymbals. A long noise wash with a metallic ring
  const hp = filter('highpass', 3000), g = amp(o, 0.3); hp.connect(g);
  hiss(t, env(g.gain, t, 0.01, { vel, a: 0.002, dec: 2.4, ring: true }), hp);
  for (const f of [3150, 4180, 5330, 6870]) {
    const bp = filter('bandpass', f, 12), gm = amp(o, 0.3); bp.connect(gm);
    const e = env(gm.gain, t, 0.01, { vel: vel * 0.5, dec: 1.8, ring: true }); osc('square', f, t, e, bp);
  }
}
function nabal(o, t, n, dur, vel) { // nabal: long straight horn on one note. Scoops up into pitch, brightens as it swells
  const lp = filter('lowpass', 600, 0.8), pk = filter('peaking', 1150, 1.4), g = amp(o, 0.4);
  pk.gain.value = 6; lp.connect(pk); pk.connect(g);
  lp.frequency.setValueAtTime(500, t); lp.frequency.linearRampToValueAtTime(2300, t + 0.35); lp.frequency.setTargetAtTime(1600, t + 0.35, 0.4);
  const end = env(g.gain, t, dur, { vel, a: 0.3, dec: 1, sus: 0.9, rel: 0.5 });
  for (const [k, dt] of [[1, -8], [1, 0], [1, 8], [0.5, 0]]) { // three players plus the octave below for weight
    const v = osc(k === 1 ? 'sawtooth' : 'square', hz(n) * k, t, end, lp, dt);
    v.detune.setValueAtTime(dt - 60, t); v.detune.linearRampToValueAtTime(dt, t + 0.4);
  }
}
function nagak(o, t, n, dur, vel) { // nagak: conch shell trumpet. Hollow, breathy and low
  const g = amp(o, 0.35), end = env(g.gain, t, dur, { vel, a: 0.35, dec: 1, sus: 0.85, rel: 0.5 });
  const v = osc('triangle', hz(n), t, end, g); v.detune.setValueAtTime(-40, t); v.detune.linearRampToValueAtTime(0, t + 0.45);
  osc('sine', hz(n) * 2, t, end, g, 3);
  const bp = filter('bandpass', hz(n) * 3, 2), bg = amp(o); bp.connect(bg);
  env(bg.gain, t, dur, { vel: vel * 0.6, a: 0.2, dec: 0.5, sus: 0.5, rel: 0.4 }); hiss(t, end, bp);
}
// Taepyeongso (the shawm that carries daechwita's melody): two players a hair apart, nasal formants,
// one continuous voice per player so the slides and bends stay smooth. notes: [start s, note, length s, slide-from note?]
function taepyeongso(o, t0, notes, vel) {
  const end = t0 + Math.max(...notes.map(([s, , l]) => s + l)) + 0.3;
  const shaper = ctx.createWaveShaper(), curve = new Float32Array(256);
  for (let i = 0; i < 256; i++) curve[i] = Math.tanh(((i / 255) * 2 - 1) * 1.8);
  shaper.curve = curve;
  const hp = filter('highpass', 300), f1 = filter('peaking', 1100, 1.5), f2 = filter('peaking', 2400, 2), f3 = filter('peaking', 3600, 3), lp = filter('lowpass', 7000);
  f1.gain.value = 8; f2.gain.value = 6; f3.gain.value = 4;
  const g = amp(o, 0.4);
  shaper.connect(hp); hp.connect(f1); f1.connect(f2); f2.connect(f3); f3.connect(lp); lp.connect(g);
  const first = m(notes[0][1]), voices = [];
  for (const [dt, lag] of [[-9, 0], [10, 0.014]]) voices.push([osc('sawtooth', hz(first), t0, end, shaper, dt), lag], [osc('square', hz(first), t0, end, shaper, dt + 4), lag]);
  const lfo = ctx.createOscillator(), dep = ctx.createGain(); lfo.frequency.value = 6; dep.gain.value = 24;
  lfo.connect(dep); for (const [v] of voices) dep.connect(v.detune); lfo.start(t0); lfo.stop(end);
  g.gain.setValueAtTime(0, t0);
  for (const [s, note, l, fromNote] of notes) {
    const t = t0 + s, n = m(note), from = fromNote && m(fromNote);
    for (const [v, lag] of voices) {
      v.frequency.setValueAtTime(hz(from || n), t + lag);
      v.frequency.exponentialRampToValueAtTime(hz(n), t + lag + (from ? (from > n ? 0.25 : 0.16) : 0.02));
    }
    g.gain.setTargetAtTime(vel * 0.55, t, 0.004); // tongued attack
    g.gain.setTargetAtTime(vel, t + 0.02, 0.02);
    g.gain.setTargetAtTime(vel * 0.75, t + l - 0.05, 0.02);
  }
  g.gain.setTargetAtTime(0, end - 0.3, 0.08);
}

const stage = (level) => { const g = ctx.createGain(); g.gain.value = level; g.connect(master); return g; };
const OPEN = 2.2; // the MVP scroll unrolls 2.2 s into the MVP screen (mvpShow in host.js): the horns start there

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
    return 1;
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
    return dur + 0.1;
  },
  // Standings: totals counting up. A fast rising "ti-ri-ri-ri" trill that lands on a bright "ring".
  count(t, dur = 1.2) {
    const scale = [0, 2, 4, 7, 9], deg = (d) => 79 + 12 * Math.floor(d / 5) + scale[d % 5];
    const steps = Math.round(dur / 0.05);
    for (let k = 0; k < steps; k++) { const p = k / steps; blip(master, t + k * 0.05, deg(Math.floor(p * 10) + (k % 2)), 0.05 + 0.05 * p); }
    for (const n of ['C7', 'E7', 'G7']) bell(master, t + dur, m(n), 0.09);
    blip(master, t + dur, m('C7'), 0.12);
    return dur + 0.8;
  },

  // Answer reveal: one "ding" per item as it appears (gap s apart), climbing the major pentatonic so the last
  // card, 1st place, always lands on the top note.
  dings(t, n, gap) {
    const scale = [0, 2, 4, 7, 9], deg = (d) => m('C5') + 12 * Math.floor(d / 5) + scale[((d % 5) + 5) % 5]; // d < 0 goes below C5
    for (let k = 0; k < n; k++) chimeNote(master, t + k * gap, deg(11 - n + k), 0.13, k === n - 1 ? 1.4 : 0.6);
    return n * gap + 0.8;
  },
  // This round's ranking: a "charging gauge" sweeping low to high while the lower teams fly in,
  // with a tick for each row as it lands.
  gauge(t, dur, rows) {
    const lp = filter('lowpass', 500, 4), g = amp(master, 0.15); lp.connect(g);
    lp.frequency.setValueAtTime(500, t); lp.frequency.exponentialRampToValueAtTime(5000, t + dur);
    const end = env(g.gain, t, dur, { vel: 0.06, a: 0.08, dec: 1, sus: 1, rel: 0.1 });
    for (const dt of [-9, 9]) osc('sawtooth', hz(m('C3')), t, end, lp, dt).frequency.exponentialRampToValueAtTime(hz(m('C6')), t + dur);
    for (let k = 0; k < rows; k++) blip(master, t + (k * dur) / rows, m('C5') + Math.round((k / Math.max(1, rows - 1)) * 19), 0.04);
    return dur + 0.2;
  },
  // 3rd and 2nd place: "ti-ri-ring", 2nd pitched higher than 3rd.
  chime(t, second) {
    const base = second ? m('C6') : m('G5');
    [0, 4, 7].forEach((iv, k) => chimeNote(master, t + k * 0.07, base + iv, 0.13, k === 2 ? 1.3 : 0.35));
    return 1.5;
  },
  // 1st place: a longer "ti-ri-ri-ri-ring" run up to a bright, shimmering chord.
  chime1(t) {
    const scale = [0, 2, 4, 7, 9];
    for (let k = 0; k < 10; k++) chimeNote(master, t + k * 0.045, m('C6') + 12 * Math.floor(k / 5) + scale[k % 5], 0.1, 0.3);
    for (const n of ['C7', 'E7', 'G7']) chimeNote(master, t + 0.5, m(n), 0.11, 1.8);
    const hp = filter('highpass', 6000), g = amp(master, 0.3); hp.connect(g); // soft shimmer under the chord
    hiss(t + 0.5, env(g.gain, t + 0.5, 0.01, { vel: 0.08, a: 0.05, dec: 1.6, ring: true }), hp);
    return 2.6;
  },

  // 1st place: a royal fanfare (brass climbs C-E-G-C into a held chord, the trumpet rises to a long high C)
  // and the crowd cheers with whistles as it lands.
  fanfare(t) {
    const out = stage(1.4);
    crash(out, t, 0.45, 1.8); timpani(out, t, 65.4, 0.6);
    ['C4', 'E4', 'G4', 'C5'].forEach((n, k) => brass(out, t + k * 0.08, m(n), 0.42 - k * 0.08, 0.07));
    for (const n of ['C3', 'G3', 'C4', 'E4', 'G4']) brass(out, t + 0.5, m(n), 2.3, 0.05);
    for (const [s, n, l] of [[0.5, 'C5', 0.22], [0.74, 'E5', 0.22], [0.98, 'G5', 0.3], [1.3, 'E5', 0.16], [1.48, 'G5', 0.16], [1.66, 'C6', 1.2]]) brass(out, t + s, m(n), l, 0.09);
    timpani(out, t + 0.5, 49, 0.5); timpani(out, t + 0.98, 65.4, 0.5); timpani(out, t + 1.66, 65.4, 0.7);
    crash(out, t + 1.66, 0.45, 2.2);
    ['G6', 'C7', 'E7', 'G7'].forEach((n, k) => bell(out, t + 1.7 + k * 0.08, m(n), 0.1));
    applause(out, t + 1.5, 3.6, 0.45);
    whistle(out, t + 1.9, 0.06); whistle(out, t + 2.8, 0.05);
    return 5.2;
  },

  // MVP herald, daechwita style: the yonggo drum alone ("dung... dung... dung dung"), then as the scroll opens
  // the nabal and nagak horns, a jing stroke and jabara cymbals, and the taepyeongso melody over a steady drum.
  daechwita(t) {
    const out = stage(0.6);
    for (const [s, v] of [[0.2, 0.85], [0.8, 0.65], [1.4, 0.75], [1.75, 0.65], [2.0, 0.8]]) buk(out, t + s, v);
    const at = t + OPEN;
    gong(out, at, 0.9); bara(out, at, 0.35); buk(out, at, 1);
    nabal(out, at, m('Bb3'), 2.4, 0.1); nagak(out, at + 0.05, m('Bb2'), 2.6, 0.16);
    for (let x = 0.6; x < 3.6; x += 0.6) buk(out, at + x, 0.6);
    taepyeongso(out, at + 0.35, [
      [0, 'Bb4', 0.9, 'Ab4'], [0.9, 'C5', 0.15], [1.05, 'Bb4', 0.15], [1.2, 'Ab4', 0.2],
      [1.4, 'Bb4', 0.7], [2.1, 'Ab4', 0.18], [2.28, 'F4', 0.25], [2.53, 'Eb4', 1.0, 'F4'],
    ], 0.11);
    return OPEN + 5; // music comes back once the melody is done (the jing is still ringing softly)
  },
};

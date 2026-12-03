/**
 * Every sound is synthesised on the spot with WebAudio: nothing to download,
 * nothing to license. Browsers need a gesture before audio starts, so unlock()
 * runs on the first click.
 */
let ctx = null;
let enabled = true;

function ac() {
  if (!enabled) return null;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ctx) ctx = new AC();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  } catch {
    return null;
  }
}
export const unlock = () => ac();
export const setEnabled = (on) => (enabled = !!on);

function tone(c, { f, t0 = 0, dur = 0.12, gain = 0.12, type = "triangle", to = null }) {
  const o = c.createOscillator();
  const g = c.createGain();
  const t = c.currentTime + t0;
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(c, { t0 = 0, dur = 0.3, gain = 0.08, hp = 800 }) {
  const n = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, n, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = c.createBufferSource();
  s.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = "highpass";
  f.frequency.value = hp;
  const g = c.createGain();
  g.gain.value = gain;
  s.connect(f).connect(g).connect(c.destination);
  s.start(c.currentTime + t0);
}

export const sfx = {
  click() {
    const c = ac();
    if (c) tone(c, { f: 900, dur: 0.04, gain: 0.05, type: "square" });
  },
  spinTick(k = 0) {
    const c = ac();
    if (c) tone(c, { f: 520 + k * 30, dur: 0.035, gain: 0.06, type: "square" });
  },
  land() {
    const c = ac();
    if (!c) return;
    [523, 659, 784, 1047, 1319].forEach((f, i) => tone(c, { f, t0: i * 0.07, dur: 0.35, gain: 0.12, type: "triangle" }));
    noise(c, { t0: 0.3, dur: 0.6, gain: 0.05, hp: 4000 });
  },
  fill(side) {
    const c = ac();
    if (!c) return;
    const up = side === "B";
    tone(c, { f: up ? 660 : 440, to: up ? 990 : 300, dur: 0.12, gain: 0.12, type: "square" });
    tone(c, { f: up ? 1320 : 880, t0: 0.06, dur: 0.1, gain: 0.06 });
  },
  cash() {
    const c = ac();
    if (!c) return;
    [1568, 2093].forEach((f, i) => tone(c, { f, t0: i * 0.05, dur: 0.2, gain: 0.08, type: "sine" }));
  },
  shock(dir, sev = 1) {
    const c = ac();
    if (!c) return;
    const up = dir > 0;
    for (let i = 0; i < 1 + sev; i++) tone(c, { f: up ? 300 : 900, to: up ? 900 : 260, t0: i * 0.22, dur: 0.2, gain: 0.1, type: "sawtooth" });
    if (sev >= 3) noise(c, { t0: 0, dur: 0.9, gain: 0.12, hp: 200 });
  },
  negative() {
    const c = ac();
    if (!c) return;
    for (let i = 0; i < 6; i++) tone(c, { f: i % 2 ? 180 : 140, t0: i * 0.12, dur: 0.1, gain: 0.14, type: "square" });
    noise(c, { t0: 0, dur: 1.2, gain: 0.1, hp: 100 });
  },
  bell() {
    const c = ac();
    if (!c) return;
    [880, 1108, 1318, 1760].forEach((f, i) => tone(c, { f, t0: i * 0.09, dur: 0.6, gain: 0.1, type: "sine" }));
  },
  countdown() {
    const c = ac();
    if (c) tone(c, { f: 1200, dur: 0.05, gain: 0.06, type: "square" });
  },
  error() {
    const c = ac();
    if (c) tone(c, { f: 200, to: 120, dur: 0.18, gain: 0.08, type: "sawtooth" });
  },
};

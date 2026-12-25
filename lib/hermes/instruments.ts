// The Band's instruments — every drum, string and key the band owns, computed from physics
// and arithmetic instead of recordings: plucked strings are a vibrating-string model
// (Karplus–Strong), the piano is a stack of slightly stretched, individually dying partials,
// cymbals are clashing metal tones. No samples, no downloads, nothing to license.
//
// Pure functions of their arguments (all noise is seeded), so the same note always comes out
// the same, and Node can test them. lib/hermes/bandPlayer.ts caches and plays the results.
import { makeRng } from './text';

export type Kit = 'punch' | 'live' | 'club' | 'dusty' | 'retro';
export type Drum =
  | 'kick' | 'snare' | 'clap' | 'rim' | 'snap' | 'hat' | 'openhat' | 'shaker' | 'conga' | 'crash'
  | 'tomHi' | 'tomMid' | 'tomLow' | 'impact' | 'swell' | 'vinyl';
export type Tone = 'piano' | 'epiano' | 'guitar' | 'power' | 'mute' | 'ebass' | 'bell' | 'marimba';

const TAU = Math.PI * 2;
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

type Filter = (x: number) => number;

/** A standard two-pole filter (RBJ cookbook) as a sample-by-sample function. */
function biquad(type: 'low' | 'high' | 'band', freq: number, q: number, sr: number): Filter {
  const w = (TAU * Math.min(freq, sr * 0.45)) / sr;
  const cos = Math.cos(w), alpha = Math.sin(w) / (2 * q), a0 = 1 + alpha;
  const mid = type === 'low' ? 1 - cos : type === 'high' ? -(1 + cos) : 0;
  const b0 = (type === 'band' ? alpha : Math.abs(mid) / 2) / a0;
  const b1 = mid / a0, b2 = type === 'band' ? -b0 : b0;
  const a1 = (-2 * cos) / a0, a2 = (1 - alpha) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

/** Bring the loudest sample to 1 and fade the last few milliseconds, so nothing clicks. */
function finish(d: Float32Array, sr: number, fade = 0.02): Float32Array {
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  const k = peak ? 1 / peak : 0;
  const n = Math.min(d.length, Math.floor(sr * fade));
  for (let i = 0; i < d.length; i++) d[i] *= k * Math.min(1, (d.length - 1 - i) / n);
  return d;
}

const make = (sr: number, seconds: number, at: (t: number, i: number) => number) => {
  const d = new Float32Array(Math.floor(sr * seconds));
  for (let i = 0; i < d.length; i++) d[i] = at(i / sr, i);
  return d;
};

/** Six clashing square waves: the inharmonic shimmer every cymbal machine is built on. */
function metal(sr: number, base: number): (t: number) => number {
  const f = [2, 3, 4.16, 5.43, 6.79, 8.21].map((r) => r * base);
  return (t) => { let s = 0; for (const x of f) s += (t * x) % 1 < 0.5 ? 1 : -1; return s / 6; };
}

// from/to = pitch sweep in Hz, fall = how fast it drops, ring = body length, drive = grit
const KICKS: Record<Kit, { from: number; to: number; fall: number; ring: number; drive: number; click: number; top: number }> = {
  punch: { from: 210, to: 49, fall: 0.026, ring: 0.15, drive: 1.8, click: 0.35, top: 9000 },
  live: { from: 165, to: 60, fall: 0.018, ring: 0.1, drive: 1.3, click: 0.5, top: 6000 },
  club: { from: 250, to: 51, fall: 0.03, ring: 0.17, drive: 2.4, click: 0.3, top: 9000 },
  dusty: { from: 150, to: 57, fall: 0.028, ring: 0.11, drive: 2.8, click: 0.3, top: 3200 },
  retro: { from: 180, to: 52, fall: 0.034, ring: 0.14, drive: 1.7, click: 0.4, top: 7000 },
};
const SNARES: Record<Kit, { body: number; tone: number; wire: number; ring: number; top: number }> = {
  punch: { body: 205, tone: 0.5, wire: 1, ring: 0.055, top: 11000 },
  live: { body: 188, tone: 0.8, wire: 0.85, ring: 0.075, top: 9500 },
  club: { body: 220, tone: 0.45, wire: 1, ring: 0.06, top: 10000 },
  dusty: { body: 176, tone: 0.85, wire: 0.9, ring: 0.06, top: 5200 },
  retro: { body: 182, tone: 0.7, wire: 1, ring: 0.2, top: 8500 },
};

/** One drum hit. `take` gives a slightly different hit, so repeats don't machine-gun. */
export function renderDrum(drum: Drum, kit: Kit, sr: number, take = 0): Float32Array {
  const rng = makeRng(0xd2a0 + take * 977 + drum.length * 131 + drum.charCodeAt(0));
  const noise = () => rng() * 2 - 1;
  const vary = 1 + (take % 3 - 1) * 0.045;

  const thud = (from: number, to: number, fall: number, ring: number, seconds: number, drive: number) => {
    let phase = 0;
    return make(sr, seconds, (t) => {
      phase += (TAU * (to + (from - to) * Math.exp(-t / fall))) / sr;
      return Math.tanh(Math.sin(phase) * Math.exp(-t / ring) * drive) / Math.tanh(drive);
    });
  };

  switch (drum) {
    case 'kick': {
      const k = KICKS[kit];
      const d = thud(k.from, k.to, k.fall, k.ring, k.ring * 4.2, k.drive);
      const beater = biquad('band', 3300, 0.8, sr), top = biquad('low', k.top, 0.7, sr);
      for (let i = 0; i < d.length; i++) d[i] = top(d[i] + beater(noise()) * k.click * 2.2 * Math.exp(-i / sr / 0.004));
      return finish(d, sr);
    }
    case 'snare': {
      const s = SNARES[kit];
      const wires = biquad('high', 1500, 0.6, sr), top = biquad('low', s.top, 0.7, sr);
      const gate = kit === 'retro' ? 0.24 : Infinity; // the big gated room of the era
      let p1 = 0, p2 = 0;
      const d = make(sr, kit === 'retro' ? 0.34 : 0.4, (t) => {
        const bend = 1 + 0.35 * Math.exp(-t / 0.012);
        p1 += (TAU * s.body * vary * bend) / sr; p2 += (TAU * s.body * 1.72 * vary * bend) / sr;
        const shell = (Math.sin(p1) * Math.exp(-t / 0.055) + 0.55 * Math.sin(p2) * Math.exp(-t / 0.035)) * s.tone;
        const crack = Math.exp(-t / 0.009) * 0.7 + Math.exp(-t / (s.ring * vary));
        const shut = t > gate ? Math.exp(-(t - gate) / 0.012) : 1;
        return top(shell + wires(noise()) * s.wire * crack * 0.75) * shut;
      });
      return finish(d, sr);
    }
    case 'clap': {
      const bp = biquad('band', 1250, 0.9, sr), hp = biquad('high', 700, 0.7, sr);
      return finish(make(sr, 0.36, (t) => {
        let e = 0; // several pairs of hands never land together
        for (const h of [0, 0.0105, 0.0215]) if (t >= h) e = Math.max(e, Math.exp(-(t - h) / 0.006));
        if (t > 0.031) e = Math.max(e, 0.85 * Math.exp(-(t - 0.031) / 0.055));
        const n = noise();
        return hp(bp(n) * 1.6 + n * 0.25) * e;
      }), sr);
    }
    case 'snap': {
      // a finger snap: a tiny click, then the hollow of the palm ringing
      const bp = biquad('band', 2100 * vary, 2.2, sr), hp = biquad('high', 900, 0.7, sr);
      return finish(make(sr, 0.16, (t) =>
        hp(noise()) * Math.exp(-t / 0.0015) + bp(noise()) * Math.min(1, Math.max(0, t - 0.004) / 0.002) * Math.exp(-t / 0.028) * 2.2), sr);
    }
    case 'rim': {
      const bp = biquad('band', 2400, 1.5, sr);
      return finish(make(sr, 0.12, (t) =>
        (Math.sin(TAU * 1720 * vary * t) + 0.7 * Math.sin(TAU * 810 * vary * t)) * Math.exp(-t / 0.012) + bp(noise()) * Math.exp(-t / 0.005)), sr);
    }
    case 'hat': case 'openhat': {
      const open = drum === 'openhat', ring = (open ? 0.13 : 0.021) * (1 + (take % 3) * 0.18);
      const m = metal(sr, (kit === 'dusty' ? 38 : 43) * 13.5 * vary);
      const a = biquad('high', kit === 'dusty' ? 5600 : 7000, 0.9, sr), b = biquad('high', 6000, 0.7, sr);
      const top = biquad('low', kit === 'dusty' ? 9500 : 15000, 0.7, sr);
      return finish(make(sr, open ? 0.6 : 0.13, (t) => top(b(a(m(t) + noise() * 0.6))) * (Math.exp(-t / ring) + (open ? 0 : 0.5 * Math.exp(-t / 0.004)))), sr);
    }
    case 'shaker': {
      const bp = biquad('band', 6800 * vary, 1.1, sr);
      return finish(make(sr, 0.14, (t) => bp(noise()) * Math.min(1, t / 0.022) * Math.exp(-Math.max(0, t - 0.022) / 0.022)), sr);
    }
    case 'conga': {
      const f = take % 2 ? 214 : 292, slap = biquad('band', 1900, 1, sr);
      let p = 0;
      return finish(make(sr, 0.4, (t) => {
        p += (TAU * f * (1 + 0.12 * Math.exp(-t / 0.014))) / sr;
        return Math.sin(p) * Math.exp(-t / 0.085) + 0.35 * Math.sin(p * 1.62) * Math.exp(-t / 0.03) + slap(noise()) * 0.8 * Math.exp(-t / 0.007);
      }), sr);
    }
    case 'crash': case 'swell': {
      const m = metal(sr, 43 * 9.7 * vary), hp = biquad('high', 3200, 0.7, sr), top = biquad('low', 13000, 0.7, sr);
      const d = finish(make(sr, drum === 'crash' ? 2.6 : 1.8, (t) =>
        top(hp(m(t) * 0.55 + noise())) * (0.6 * Math.exp(-t / 0.09) + Math.exp(-t / 0.62))), sr, 0.3);
      return drum === 'swell' ? finish(d.reverse(), sr, 0.012) : d; // a cymbal played backwards pulls you into the hook
    }
    case 'tomHi': case 'tomMid': case 'tomLow': {
      const f = drum === 'tomHi' ? 176 : drum === 'tomMid' ? 128 : 92, skin = biquad('band', 2600, 0.8, sr);
      const d = thud(f * 1.55, f, 0.03, 0.17, 0.75, 1.4);
      for (let i = 0; i < d.length; i++) d[i] += skin(noise()) * 0.5 * Math.exp(-i / sr / 0.008);
      return finish(d, sr);
    }
    case 'impact': {
      const lp = biquad('low', 420, 0.7, sr);
      const d = thud(78, 33, 0.16, 0.42, 1.9, 1.5);
      for (let i = 0; i < d.length; i++) d[i] += lp(noise()) * 0.9 * Math.exp(-i / sr / 0.16);
      return finish(d, sr, 0.2);
    }
    case 'vinyl': {
      const bp = biquad('band', 2600, 0.5, sr);
      let pop = 0;
      return finish(make(sr, 4, () => {
        if (rng() < 9 / sr) pop = (0.3 + rng() * 0.7) * (rng() < 0.5 ? -1 : 1);
        pop *= 0.86;
        return bp(noise() * 0.05 + pop);
      }), sr);
    }
  }
}

/** A plucked string: a burst of noise chasing its own tail, losing its highs each lap. */
function string(sr: number, f: number, seconds: number, rng: () => number, o: { bright: number; damp: number; ring: number; pick: number }): Float32Array {
  const n = Math.floor(sr * seconds), out = new Float32Array(n);
  const total = sr / f;
  const lap = Math.floor(total - o.damp - 0.2);
  const frac = total - o.damp - lap;               // the fraction of a sample that keeps it in tune
  const c = (1 - frac) / (1 + frac);
  const line = new Float32Array(lap);
  const soft = biquad('low', o.bright, 0.6, sr);
  for (let i = 0; i < lap * 2; i++) line[i % lap] = soft(rng() * 2 - 1); // twice round, so the filter has settled
  let mean = 0;
  for (const v of line) mean += v / lap;
  const pluck = line.map((v, i) => v - mean - (line[(i + Math.floor(lap * (1 - o.pick))) % lap] - mean) * 0.9); // where the pick hits
  line.set(pluck);
  const keep = 0.001 ** (1 / (f * o.ring)); // lose 60 dB in `ring` seconds
  let prev = 0, ax = 0, ay = 0;
  for (let i = 0, p = 0; i < n; i++, p = p + 1 === lap ? 0 : p + 1) {
    const x = line[p];
    out[i] = x;
    const lost = ((1 - o.damp) * x + o.damp * prev) * keep;
    prev = x;
    ay = c * (lost - ay) + ax; ax = lost;
    line[p] = ay;
  }
  return out;
}

/** One note, in tune, peaking at 1. `take` is another performance of the same note. */
export function renderTone(tone: Tone, midi: number, sr: number, take = 0): Float32Array {
  const f = hz(midi);
  const rng = makeRng(0x70e + midi * 31 + take * 7919 + tone.charCodeAt(0) * 101 + tone.length);

  /** Dying sine partials, each a two-multiply resonator: cheap enough for a phone. */
  const partials = (seconds: number, list: { f: number; a: number; ring: number }[]) => {
    const d = new Float32Array(Math.floor(sr * seconds));
    for (const p of list) {
      if (p.f > sr * 0.42) continue;
      const w = (TAU * p.f) / sr, r = Math.exp(-1 / (p.ring * sr));
      const a1 = 2 * r * Math.cos(w), a2 = -r * r;
      let y1 = 0, y2 = -Math.sin(w) * p.a / r;
      for (let i = 0; i < d.length; i++) { const y = a1 * y1 + a2 * y2; y2 = y1; y1 = y; d[i] += y; }
    }
    return d;
  };

  switch (tone) {
    case 'piano': {
      const stretch = 0.00035 * 2 ** ((midi - 60) / 11);
      const ring = 1.15 * 2 ** ((60 - midi) / 20);
      const list = [];
      for (let n = 1; n <= 18 && n * f < 9000; n++) {
        const fn = n * f * Math.sqrt((1 + stretch * n * n) / (1 + stretch));
        const a = (Math.abs(Math.sin((Math.PI * n) / 7.6)) + 0.08) / n ** 0.95 * Math.exp(-n * f / 5200);
        list.push({ f: fn, a, ring: (ring * 0.32) / (1 + n * 0.12) });                       // the strike
        list.push({ f: fn * 1.0004, a: a * 0.42, ring: (ring * 1.5) / (1 + n * 0.2) });       // the ring after it
      }
      const d = partials(3, list);
      const felt = biquad('low', 1100, 0.7, sr);
      for (let i = 0; i < sr * 0.05; i++) d[i] += felt(rng() * 2 - 1) * 0.5 * Math.exp(-i / sr / 0.008);
      for (let i = 0; i < sr * 0.0015; i++) d[i] *= i / (sr * 0.0015);
      return finish(d, sr, 0.5);
    }
    case 'epiano': {
      const ring = 1.1 * 2 ** ((60 - midi) / 24);
      let p = 0, tine = 0;
      return finish(make(sr, 2.6, (t) => {
        p += (TAU * f) / sr; tine += (TAU * f * 7.02) / sr;
        const bark = 1.5 * Math.exp(-t / 0.32) + 0.25;
        return (Math.sin(p + bark * Math.sin(p)) + 0.2 * Math.sin(tine) * Math.exp(-t / 0.07)) * Math.min(1, t / 0.002) * Math.exp(-t / ring);
      }), sr, 0.4);
    }
    case 'guitar': {
      const d = string(sr, f, 2.4, rng, { bright: 5200, damp: 0.42, ring: 3.4, pick: 0.17 });
      const box = biquad('band', 112, 1.4, sr), top = biquad('band', 235, 1.6, sr), hp = biquad('high', 75, 0.7, sr);
      for (let i = 0; i < d.length; i++) { const x = d[i]; d[i] = hp(x + box(x) * 0.7 + top(x) * 0.6); }
      return finish(d, sr, 0.4);
    }
    case 'ebass': {
      const d = string(sr, f, 2, rng, { bright: 1500, damp: 0.5, ring: 3.2, pick: 0.28 });
      const lp = biquad('low', 1900, 0.7, sr);
      let peak = 0;
      for (const v of d) peak = Math.max(peak, Math.abs(v));
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        d[i] = Math.tanh((lp(d[i] / peak) + 0.55 * Math.sin(TAU * f * t) * Math.min(1, t / 0.006) * Math.exp(-t / 0.7)) * 1.5);
      }
      return finish(d, sr, 0.3);
    }
    case 'power': case 'mute': {
      // Root, fifth and octave through a hot amp and a 4x12 cabinet.
      const muted = tone === 'mute', seconds = muted ? 0.4 : 2.4;
      const o = { bright: muted ? 2600 : 5200, damp: 0.4, ring: muted ? 0.5 : 9, pick: 0.13 };
      const parts = [1, 1.5, 2].map((r) => string(sr, f * r * (1 + (rng() - 0.5) * 0.0012), seconds, rng, o));
      const tight = biquad('high', 110, 0.7, sr), hp = biquad('high', 85, 0.7, sr);
      const cab1 = biquad('low', 4300, 0.8, sr), cab2 = biquad('low', 5000, 0.7, sr), bite = biquad('band', 2100, 0.9, sr);
      const gain = muted ? 7 : 11;
      return finish(make(sr, seconds, (t, i) => {
        const x = tight(parts[0][i] + 0.8 * parts[1][i] + 0.6 * parts[2][i]);
        const amp = Math.tanh(x * gain) + 0.12 * Math.tanh(x * gain * 0.5) ** 2;
        return hp(cab2(cab1(amp + bite(amp) * 0.5))) * (muted ? Math.exp(-t / 0.11) : 1);
      }), sr, muted ? 0.05 : 0.6);
    }
    case 'bell': {
      const ring = 0.75 * 2 ** ((72 - midi) / 26);
      return finish(partials(2.6, [
        { f, a: 1, ring }, { f: f * 1.003, a: 0.5, ring: ring * 1.2 }, { f: f * 2, a: 0.42, ring: ring * 0.6 },
        { f: f * 3.01, a: 0.28, ring: ring * 0.4 }, { f: f * 5.43, a: 0.2, ring: ring * 0.16 }, { f: f * 8.9, a: 0.1, ring: ring * 0.07 },
      ]), sr, 0.4);
    }
    case 'marimba':
      return finish(partials(1.1, [
        { f, a: 1, ring: 0.22 }, { f: f * 3.93, a: 0.32, ring: 0.05 }, { f: f * 9.6, a: 0.14, ring: 0.014 },
      ]), sr, 0.2);
  }
}

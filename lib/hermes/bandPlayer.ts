// The Band's sound — plays a SongScore (lib/hermes/band.ts) with nothing but the Web Audio
// API. Drums, strings and keys come from lib/hermes/instruments.ts (computed once, then
// reused); synths, 808s and the vowel-shaped guide voice are built note by note here. Then a
// real mix: everyone gets a seat left to right, a hall to stand in, an echo in time
// with the song, and a bass that ducks out of the kick's way.
// No samples, no dependencies, no network. Browser-only, but safe to import anywhere:
// nothing touches AudioContext until play() / renderSongWav() is called.
//
// The same `voiceEvent` code drives live playback and the offline WAV bounce, so the
// download is what you heard. (The SCORE is deterministic; the exact sample values are the
// browser's own DSP and may differ in the last bits between engines.)
import { encodeWav, STEMS, type BandEvent, type GrooveId, type Instrument, type SongScore, type Stem, type Vowel } from './band';
import { renderDrum, renderTone, type Drum, type Kit, type Tone } from './instruments';
import { takeWarmSound } from './soundGate';
import { makeRng } from './text';

export type StemMix = Record<Stem, boolean>;
export const FULL_MIX: StemMix = { drums: true, bass: true, keys: true, voice: true };

const STEM_LEVEL: Record<Stem, number> = { drums: 0.4, bass: 0.17, keys: 0.52, voice: 0.2 };
const TAIL_SEC = 2.4;

// How each groove is mixed: which drum kit, how much room it stands in, how hard the kick
// pushes everything else down, and how much echo the lead lines get.
// keys / bass trim the balance where a style is naturally top- or bottom-heavy.
const MIX: Record<GrooveId, { kit: Kit; room: number; duck: number; echo: number; keys: number; bass: number }> = {
  trap: { kit: 'punch', room: 0.1, duck: 0.4, echo: 0.3, keys: 1.6, bass: 0.85 },
  drill: { kit: 'punch', room: 0.12, duck: 0.4, echo: 0.25, keys: 1.6, bass: 0.85 },
  'boom-bap': { kit: 'dusty', room: 0.2, duck: 0.2, echo: 0.12, keys: 1.4, bass: 1 },
  rnb: { kit: 'punch', room: 0.24, duck: 0.35, echo: 0.28, keys: 1.35, bass: 0.9 },
  soul: { kit: 'dusty', room: 0.24, duck: 0.12, echo: 0.16, keys: 1.25, bass: 0.9 },
  synthwave: { kit: 'retro', room: 0.32, duck: 0.35, echo: 0.36, keys: 1.3, bass: 0.55 },
  house: { kit: 'club', room: 0.12, duck: 0.5, echo: 0.3, keys: 1.35, bass: 0.5 },
  afro: { kit: 'live', room: 0.2, duck: 0.2, echo: 0.2, keys: 1.15, bass: 0.9 },
  rock: { kit: 'live', room: 0.42, duck: 0.12, echo: 0.14, keys: 0.85, bass: 0.9 },
  folk: { kit: 'live', room: 0.3, duck: 0, echo: 0.1, keys: 1, bass: 0.9 },
  pop: { kit: 'punch', room: 0.2, duck: 0.25, echo: 0.2, keys: 1.2, bass: 1 },
};

// Loudness and usual seat (-1 left .. 1 right) of everything that plays from a computed note.
const DRUMS: Partial<Record<Instrument, { gain: number; pan: number; takes?: number }>> = {
  kick: { gain: 1, pan: 0 }, snare: { gain: 0.72, pan: 0.04, takes: 3 }, rim: { gain: 0.34, pan: 0.12, takes: 3 }, snap: { gain: 0.55, pan: -0.14, takes: 3 },
  clap: { gain: 0.5, pan: -0.05 }, hat: { gain: 0.34, pan: 0.3, takes: 3 }, openhat: { gain: 0.32, pan: 0.3, takes: 2 },
  shaker: { gain: 0.4, pan: -0.42, takes: 3 }, conga: { gain: 0.42, pan: 0, takes: 2 }, crash: { gain: 0.46, pan: -0.35 },
  tomHi: { gain: 0.6, pan: -0.4 }, tomMid: { gain: 0.65, pan: 0.05 }, tomLow: { gain: 0.7, pan: 0.42 },
  impact: { gain: 0.6, pan: 0 }, swell: { gain: 0.3, pan: 0 },
};
const TONES: Partial<Record<Instrument, { tone: Tone; gain: number; echo?: number }>> = {
  piano: { tone: 'piano', gain: 0.5 }, epiano: { tone: 'epiano', gain: 0.34 }, guitar: { tone: 'guitar', gain: 0.6 },
  power: { tone: 'power', gain: 0.34 }, mute: { tone: 'mute', gain: 0.5 }, ebass: { tone: 'ebass', gain: 1.05 },
  bell: { tone: 'bell', gain: 0.24, echo: 1 }, marimba: { tone: 'marimba', gain: 0.42, echo: 0.6 },
};

// Formant centres (Hz) for a neutral sung voice — what makes a buzz read as "ah" or "ee". The
// last one barely moves between vowels: it's the ring that carries a singer over a band.
const FORMANTS: Record<Vowel, [number, number, number, number]> = {
  a: [760, 1250, 2600, 3300], e: [530, 1800, 2500, 3350], i: [330, 2250, 2950, 3500], o: [480, 900, 2500, 3250], u: [360, 780, 2350, 3200],
};

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A stem's fader position in this style. */
const level = (s: Stem, style: (typeof MIX)[GrooveId]) => STEM_LEVEL[s] * (s === 'keys' ? style.keys : s === 'bass' ? style.bass : 1);

interface Rig {
  ctx: BaseAudioContext;
  buses: Record<Stem, GainNode>;
  echo: Record<Stem, GainNode>; // same faders again, feeding the echo, so a muted stem's echo goes too
  doubler: GainNode;            // the hook's lead, thickened left and right
  duck: GainNode[];             // what the kick pushes down
  master: GainNode;
  mix: StemMix;
  style: (typeof MIX)[GrooveId];
  noise: AudioBuffer;  // seeded, so the noise is the same every time
  cords: PeriodicWave; // the raw buzz of a voice, before the mouth shapes it
  drive: Float32Array;
  seats: Map<string, AudioNode>; // places in the stereo field, shared: one per note would double the work
  /** Sounding notes, so finished ones can be unplugged (browsers keep processing idle nodes). */
  sounding: { until: number; node: AudioNode }[];
}

// Computed notes, shared by every player and download on the page. Pitches are kept every
// three semitones and nudged into place, the way samplers do it.
const MAX_NOTES = 110; // comfortably more than one song needs; keeps a long session from piling up
const notes = new Map<string, AudioBuffer>();
let computed = 0;
function note(ctx: BaseAudioContext, key: string, render: (sr: number) => Float32Array): AudioBuffer {
  const id = `${ctx.sampleRate}:${key}`;
  let buf = notes.get(id);
  if (buf) {
    notes.delete(id); // most recently used goes to the back
  } else {
    const d = render(ctx.sampleRate);
    computed += 1;
    buf = ctx.createBuffer(1, d.length, ctx.sampleRate);
    buf.getChannelData(0).set(d);
  }
  notes.set(id, buf);
  if (notes.size > MAX_NOTES) notes.delete(notes.keys().next().value!);
  return buf;
}
const zone = (midi: number) => Math.round(midi / 3) * 3;

/** The computed note an event needs, if it plays from one. */
function noteFor(ctx: BaseAudioContext, kit: Kit, e: BandEvent): AudioBuffer | null {
  const d = DRUMS[e.inst];
  if (d || e.inst === 'vinyl') {
    const take = (e.take ?? 0) % (d?.takes ?? 1);
    return note(ctx, `${kit}:${e.inst}:${take}`, (sr) => renderDrum(e.inst as Drum, kit, sr, take));
  }
  const p = TONES[e.inst];
  if (!p || e.midi === undefined) return null;
  const root = zone(e.midi), take = (e.take ?? 0) % 2;
  return note(ctx, `${p.tone}:${root}:${take}`, (sr) => renderTone(p.tone, root, sr, take));
}

function noiseBuffer(ctx: BaseAudioContext, seconds: number, seed: number, channels = 1, decay = 0): AudioBuffer {
  const rng = makeRng(seed);
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(channels, n, ctx.sampleRate);
  for (let c = 0; c < channels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = (rng() * 2 - 1) * (decay ? (1 - i / n) ** decay : 1);
  }
  return buf;
}

/** A reverb: a few early echoes, then noise dying away, the highs fastest, as in a real room. */
function space(ctx: BaseAudioContext, seconds: number, decay: number, dark: number, wait: number, seed: number): ConvolverNode {
  const buf = noiseBuffer(ctx, seconds, seed, 2);
  const sr = ctx.sampleRate;
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    const hold = Math.floor(wait * sr);
    let lp = 0;
    for (let i = d.length - 1; i >= 0; i--) d[i] = i < hold ? 0 : d[i - hold];
    for (let i = hold; i < d.length; i++) {
      const s = (i - hold) / sr;
      lp += (d[i] - lp) * Math.max(0.06, dark * Math.exp(-s / (decay * 1.6)));
      d[i] = lp * Math.exp(-s / decay) * Math.min(1, (d.length - i) / (sr * 0.05));
    }
    [0.007, 0.013, 0.021, 0.031].forEach((s, n) => { d[Math.floor((wait * 0.4 + s * (c ? 1.13 : 1)) * sr)] += 0.5 / (n + 1); });
  }
  const verb = ctx.createConvolver();
  verb.buffer = buf;
  return verb;
}

/** Four stem faders, a hall they all share, an echo in time with the song, then
 *  low cut → tape warmth → glue compressor → polish → limiter. */
function createRig(ctx: BaseAudioContext, mix: StemMix, score: SongScore): Rig {
  const style = MIX[score.groove];
  const master = ctx.createGain();
  master.gain.value = 0.8;
  const rumble = filter(ctx, 'highpass', 28);
  const warm = ctx.createWaveShaper();
  const curve = new Float32Array(1025);
  for (let i = 0; i < 1025; i++) curve[i] = Math.tanh((i / 512 - 1) * 1.25) / Math.tanh(1.25);
  warm.curve = curve;
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -15; glue.ratio.value = 2.2; glue.knee.value = 8; glue.attack.value = 0.014; glue.release.value = 0.18;
  const mud = ctx.createBiquadFilter();
  mud.type = 'peaking'; mud.frequency.value = 290; mud.Q.value = 0.8; mud.gain.value = -2;
  const air = ctx.createBiquadFilter(); // presence, so words and hats cut through on a phone
  air.type = 'highshelf'; air.frequency.value = 3400; air.gain.value = 6;
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -4; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.002; limit.release.value = 0.09;
  rumble.connect(warm).connect(glue).connect(mud).connect(air).connect(limit).connect(master);

  const hall = space(ctx, 1.5, 0.36, 0.6, 0.018, 0xbea7); // one for everybody: reverbs are the dearest thing in the mix
  hall.connect(rumble);

  // Ping-pong: left on the dotted eighth, right on the next, each repeat darker.
  const beat = Math.min(0.62, (60 / score.bpm) * 0.75);
  const echoIn = ctx.createGain(), echoOut = ctx.createGain();
  echoOut.gain.value = style.echo;
  const left = ctx.createDelay(1), right = ctx.createDelay(1);
  left.delayTime.value = beat; right.delayTime.value = beat;
  const again = ctx.createGain(); again.gain.value = 0.42;
  const tame = filter(ctx, 'lowpass', 2600), thin = filter(ctx, 'highpass', 320);
  echoIn.connect(thin).connect(left).connect(tame).connect(right).connect(again).connect(left);
  left.connect(seat(ctx, -0.6)).connect(echoOut); right.connect(seat(ctx, 0.6)).connect(echoOut);
  echoOut.connect(rumble);
  const smear = ctx.createGain(); smear.gain.value = 0.3;
  echoOut.connect(smear).connect(hall);

  const buses = {} as Rig['buses'], echo = {} as Rig['echo'];
  const duck: GainNode[] = [];
  const WET: Record<Stem, number> = { drums: style.room * 0.6, bass: 0, keys: 0.2, voice: 0.24 };
  for (const s of STEMS) {
    const g = ctx.createGain(), sent = ctx.createGain();
    g.gain.value = mix[s] ? level(s, style) : 0;
    sent.gain.value = g.gain.value;
    sent.connect(echoIn);
    let end: AudioNode = g;
    if ((s === 'bass' || s === 'keys') && style.duck) {
      const d = ctx.createGain();
      g.connect(d); duck.push(d); end = d;
    }
    end.connect(rumble);
    // sends are taken after the fader, so muting a stem silences its reverb too
    if (WET[s]) {
      const wet = ctx.createGain();
      wet.gain.value = WET[s];
      end.connect(wet).connect(hall);
    }
    buses[s] = g; echo[s] = sent;
  }

  // One voice into three: two short delays that drift, one each side. The oldest trick on record.
  const doubler = ctx.createGain();
  doubler.gain.value = 0.42;
  for (const side of [-1, 1]) {
    const late = ctx.createDelay(0.1), sway = ctx.createOscillator(), depth = ctx.createGain();
    late.delayTime.value = side < 0 ? 0.017 : 0.026;
    sway.frequency.value = side < 0 ? 0.61 : 0.83; depth.gain.value = 0.0022;
    sway.connect(depth).connect(late.delayTime); sway.start();
    doubler.connect(late).connect(seat(ctx, side * 0.85)).connect(buses.voice);
  }

  const drive = new Float32Array(257);
  for (let i = 0; i < 257; i++) drive[i] = Math.tanh((i / 128 - 1) * 3.2);
  const real = new Float32Array(48), imag = new Float32Array(48);
  for (let n = 1; n < 48; n++) imag[n] = (n % 2 ? 1 : -1) / n ** 1.25; // softer than a sawtooth: cords, not a kazoo
  return {
    ctx, buses, echo, doubler, duck, master, mix: { ...mix }, style, noise: noiseBuffer(ctx, 2, 0x5eed),
    cords: ctx.createPeriodicWave(real, imag), drive, seats: new Map(), sounding: [],
  };
}

/** Unplug every note that has finished by context time `now`. */
function reap(rig: Rig, now: number): void {
  rig.sounding = rig.sounding.filter((n) => {
    if (n.until > now) return true;
    n.node.disconnect();
    return false;
  });
}

/** An amplitude envelope: fast attack to `peak`, then either decay to silence or hold + release. */
function envelope(ctx: BaseAudioContext, t: number, dur: number, peak: number, attack: number, release?: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  if (release === undefined) {
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.01, dur));
  } else {
    const off = Math.max(t + attack + 0.005, t + dur);
    g.gain.setValueAtTime(peak, off);
    g.gain.linearRampToValueAtTime(0, off + release);
  }
  return g;
}

function filter(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  // sweeps are smooth enough updated every few ms, and far cheaper on a phone than every sample
  f.frequency.automationRate = 'k-rate';
  return f;
}

function seat(ctx: BaseAudioContext, pan: number): StereoPannerNode {
  const p = ctx.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  return p;
}

/** The shared spot for this stem at this position (to the nearest twentieth). */
function seatFor(rig: Rig, stem: Stem, pan: number): AudioNode {
  const spot = Math.round(pan * 20) / 20;
  const key = `${stem}${spot}`;
  let p = rig.seats.get(key);
  if (!p) {
    if (spot) p = seat(rig.ctx, spot);
    else { p = rig.ctx.createGain(); (p as GainNode).gain.value = Math.SQRT1_2; } // as loud as a panner's centre, at no cost
    p.connect(rig.buses[stem]);
    rig.seats.set(key, p);
  }
  return p;
}

function osc(ctx: BaseAudioContext, type: OscillatorType, freq: number, t: number, stop: number, detune = 0): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type; o.frequency.setValueAtTime(freq, t); o.detune.value = detune;
  o.start(t); o.stop(stop);
  return o;
}

/** Build the nodes for one note at absolute context time `t`. */
function voiceEvent(rig: Rig, e: BandEvent, t: number): void {
  const { ctx } = rig;
  const { vel, dur } = e;
  const plug = (pan: number, until = t + Math.max(e.dur, 0.36) + 0.62) => {
    const g = ctx.createGain();
    g.connect(seatFor(rig, e.stem, pan));
    rig.sounding.push({ until, node: g });
    return g;
  };
  const f = e.midi === undefined ? 0 : hz(e.midi);

  const noise = (out: AudioNode, len: number, peak: number, type: BiquadFilterType, freq: number, q: number, attack: number, at: number) => {
    const src = ctx.createBufferSource();
    src.buffer = rig.noise;
    src.connect(filter(ctx, type, freq, q)).connect(envelope(ctx, at, len, peak, attack)).connect(out);
    src.start(at, (at * 7.3) % 1); src.stop(at + len + 0.05);
  };

  if (e.inst === 'kick' && rig.mix.drums) {
    rig.duck.forEach((d, i) => { // bass makes the most room
      d.gain.setTargetAtTime(1 - rig.style.duck * vel * (i ? 0.7 : 1), t, 0.004);
      d.gain.setTargetAtTime(1, t + 0.055, 0.075);
    });
  }

  const drum = DRUMS[e.inst];
  if (drum) {
    const src = ctx.createBufferSource();
    const buf = noteFor(ctx, rig.style.kit, e)!;
    src.buffer = buf;
    const g = plug(e.pan ?? drum.pan, t + buf.duration + 0.1);
    g.gain.value = vel * drum.gain;
    src.connect(g);
    // a reversed cymbal is lined up by where it ends
    src.start(t, e.inst === 'swell' ? Math.max(0, buf.duration - dur) : 0);
    return;
  }

  const pitched = TONES[e.inst];
  if (pitched) {
    const src = ctx.createBufferSource();
    src.buffer = noteFor(ctx, rig.style.kit, e)!;
    src.playbackRate.value = 2 ** ((e.midi! - zone(e.midi!)) / 12);
    const off = t + Math.max(0.05, dur);
    const spread = e.stem === 'bass' ? 0 : Math.max(-0.5, Math.min(0.5, (e.midi! - 62) * 0.03)); // low keys left, high keys right
    const g = plug(e.pan ?? spread, off + 0.6);
    g.gain.setValueAtTime(vel * pitched.gain, t);
    g.gain.setTargetAtTime(0, off, e.inst === 'mute' || e.inst === 'ebass' ? 0.018 : 0.07); // fingers lift
    // played softly, a real instrument is duller as well as quieter
    const touch = 1400 + 11000 * vel ** 1.2;
    if (e.stem === 'bass' || e.inst === 'power' || e.inst === 'mute' || touch > 9000) src.connect(g);
    else src.connect(filter(ctx, 'lowpass', touch, 0.5)).connect(g);
    if (pitched.echo) { const s = ctx.createGain(); s.gain.value = pitched.echo; g.connect(s).connect(rig.echo[e.stem]); rig.sounding.push({ until: off + 0.6, node: s }); }
    src.start(t); src.stop(off + 0.5);
    return;
  }

  /** Detuned sawtooths, half leaning left and half right: the width of a synth section. */
  const saws = (spread: number, voices: number[], stop: number, into: (side: GainNode, pan: number) => void) => {
    for (const side of [-1, 1]) {
      const bus = ctx.createGain();
      for (const v of voices) osc(ctx, 'sawtooth', f, t, stop, side * v * spread).connect(bus);
      into(bus, side);
    }
  };

  switch (e.inst) {
    case 'riser': {
      const src = ctx.createBufferSource();
      src.buffer = rig.noise; src.loop = true;
      const bp = filter(ctx, 'bandpass', 400, 1.4);
      bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(6500, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel * 0.5, t + dur * 0.97);
      g.gain.linearRampToValueAtTime(0, t + dur);
      const p = seat(ctx, -0.7);
      p.pan.setValueAtTime(-0.7, t); p.pan.linearRampToValueAtTime(0.7, t + dur);
      src.connect(bp).connect(g).connect(p).connect(plug(0));
      src.start(t); src.stop(t + dur + 0.02);
      return;
    }
    case 'vinyl': {
      const src = ctx.createBufferSource();
      src.buffer = noteFor(ctx, rig.style.kit, e); src.loop = true;
      src.connect(envelope(ctx, t, dur, vel * 0.07, 0.2, 0.1)).connect(plug(0));
      src.start(t); src.stop(t + dur + 0.2);
      return;
    }

    case '808': case 'dist808': {
      const len = Math.min(dur, 1.6);
      const o = osc(ctx, 'sine', f * 1.6, t, t + len + 0.1);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.045);
      if (e.glideTo !== undefined) {
        o.frequency.setValueAtTime(f, t + len * 0.55);
        o.frequency.exponentialRampToValueAtTime(hz(e.glideTo), t + len * 0.85);
      }
      const amp = envelope(ctx, t, len, vel * 0.85, 0.005, 0.06);
      const decay = ctx.createGain(); // an 808 blooms, then falls away under the vocal
      decay.gain.setValueAtTime(1, t); decay.gain.setTargetAtTime(0.22, t + 0.12, 0.38);
      // a little saturation gives the low note harmonics a phone speaker can reproduce
      const shaper = ctx.createWaveShaper();
      shaper.curve = rig.drive;
      const pre = ctx.createGain();
      pre.gain.value = e.inst === 'dist808' ? 1 : 0.5;
      const post = ctx.createGain();
      post.gain.value = e.inst === 'dist808' ? 0.62 : 0.85;
      o.connect(pre).connect(shaper).connect(post).connect(decay).connect(amp).connect(plug(0));
      return;
    }
    case 'analog': {
      const lp = filter(ctx, 'lowpass', 700, 3);
      lp.frequency.setValueAtTime(1500 * vel + 300, t); lp.frequency.setTargetAtTime(280, t + 0.01, 0.09);
      osc(ctx, 'sawtooth', f, t, t + dur + 0.1, 5).connect(lp);
      osc(ctx, 'square', f, t, t + dur + 0.1, -5).connect(lp);
      const low = ctx.createGain(); low.gain.value = 1.3;
      const amp = envelope(ctx, t, dur, vel * 0.42, 0.005, 0.05);
      osc(ctx, 'sine', f, t, t + dur + 0.1).connect(low).connect(amp);
      lp.connect(amp).connect(plug(0));
      return;
    }

    case 'pad': case 'strings': case 'saw': {
      const soft = e.inst !== 'saw';
      const rise = e.inst === 'saw' ? 0.012 : e.inst === 'pad' ? 0.25 : 0.14;
      const fall = soft ? 0.4 : 0.12;
      const top = e.inst === 'saw' ? 1500 + 4200 * vel : e.inst === 'pad' ? 700 + 1700 * vel : 1300 + 3200 * vel;
      const peak = vel * (e.inst === 'saw' ? 0.062 : 0.075);
      const lfo = e.inst === 'strings' ? osc(ctx, 'sine', 5.1 + (e.midi! % 3) * 0.3, t, t + dur + fall) : null; // bows aren't still
      saws(e.inst === 'strings' ? 1.2 : 1, e.inst === 'saw' ? [4, 13] : [5, 11], t + dur + fall + 0.05, (bus, side) => {
        const amp = envelope(ctx, t, dur, peak, Math.min(rise, dur * 0.5), fall);
        const lp = filter(ctx, 'lowpass', top, 0.7);
        if (e.inst === 'pad') { lp.frequency.setValueAtTime(top * 0.6, t); lp.frequency.linearRampToValueAtTime(top * 1.25, t + dur); }
        if (e.inst === 'saw') { lp.frequency.setValueAtTime(top * 1.5, t); lp.frequency.setTargetAtTime(top, t, 0.12); }
        if (lfo) { const depth = ctx.createGain(); depth.gain.value = peak * 0.11; lfo.connect(depth).connect(amp.gain); }
        bus.connect(lp).connect(amp).connect(plug(side * 0.85, t + dur + fall + 0.1));
      });
      return;
    }
    case 'pluck': case 'lead': {
      const lead = e.inst === 'lead';
      const len = lead ? dur : 0.36;
      saws(1, lead ? [3, 9] : [6], t + len + 0.2, (bus, side) => {
        const amp = lead ? envelope(ctx, t, dur, vel * 0.17, 0.008, 0.12) : envelope(ctx, t, len, vel * 0.26, 0.003);
        const lp = filter(ctx, 'lowpass', 2400, lead ? 1.2 : 3);
        lp.frequency.setValueAtTime(lead ? 5200 : 1200 + 5000 * vel, t);
        lp.frequency.setTargetAtTime(lead ? 2300 : 480, t, lead ? 0.12 : 0.06);
        bus.connect(lp).connect(amp).connect(plug(side * 0.4 + (e.pan ?? 0) * 0.6));
        amp.connect(rig.echo[e.stem]);
        rig.sounding.push({ until: t + len + 0.3, node: amp });
      });
      return;
    }

    case 'vox': case 'voxDouble': case 'voxHarm': {
      // Source-filter voice: buzzing cords through four resonances set by the vowel. Words in
      // one breath slide into each other; consonants are a puff, a stop or a closed-mouth hum.
      const lead = e.inst === 'vox';
      const begin = t + (lead ? 0 : 0.012); // backing singers never land dead together
      const stop = begin + dur + 0.14;
      const cord = ctx.createOscillator();
      cord.setPeriodicWave(rig.cords);
      cord.detune.value = e.inst === 'voxDouble' ? 7 : lead ? 0 : -6;
      cord.start(begin); cord.stop(stop);
      const origin = e.from === undefined ? f * 0.965 : hz(e.from);
      cord.frequency.setValueAtTime(origin, begin);
      cord.frequency.exponentialRampToValueAtTime(f, begin + (e.from === undefined ? 0.07 : Math.min(0.055, dur * 0.4)));
      const lfo = osc(ctx, 'sine', lead ? 5.3 : 5.7, begin, stop);
      const depth = ctx.createGain(); // vibrato only blooms on notes held long enough
      depth.gain.setValueAtTime(0, begin); depth.gain.setValueAtTime(0, begin + 0.16); depth.gain.linearRampToValueAtTime(f * 0.011, begin + 0.5);
      lfo.connect(depth).connect(cord.frequency);

      const gap = e.onset === 'stop' ? 0.03 : e.onset === 'air' ? 0.035 : 0;
      const amp = envelope(ctx, begin + gap, Math.max(0.05, dur - gap), vel * { vox: 1.5, voxDouble: 0.5, voxHarm: 0.7 }[e.inst], e.from === undefined ? 0.035 : 0.018, 0.08);
      const mouth = filter(ctx, 'lowpass', 7000, 0.5);
      if (e.onset === 'hum') { mouth.frequency.setValueAtTime(420, begin); mouth.frequency.exponentialRampToValueAtTime(7000, begin + 0.075); }
      const throat = ctx.createGain();
      cord.connect(throat);
      if (lead) { // air in the tone keeps it from sounding like a machine
        const breath = ctx.createBufferSource(), airy = ctx.createGain();
        breath.buffer = rig.noise; breath.loop = true; airy.gain.value = 0.05;
        breath.connect(airy).connect(throat); breath.start(begin, (begin * 3.7) % 1); breath.stop(stop);
      }
      FORMANTS[e.vowel ?? 'a'].slice(0, lead ? 4 : 3).forEach((centre, i) => {
        const band = ctx.createGain();
        band.gain.value = [1, 0.75, 0.42, 0.3][i];
        throat.connect(filter(ctx, 'bandpass', centre, [4.5, 7, 9, 10][i])).connect(band).connect(mouth);
      });
      const chest = ctx.createGain(); chest.gain.value = 0.3;
      cord.connect(filter(ctx, 'lowpass', 480)).connect(chest).connect(mouth);
      const out = plug(e.pan ?? 0, stop + 0.1);
      mouth.connect(amp).connect(out);
      if (lead) {
        if (e.onset === 'air') noise(out, 0.075, vel * 0.075, 'highpass', 5200, 0.7, 0.02, begin);
        if (e.onset === 'stop') noise(out, 0.022, vel * 0.11, 'bandpass', 2700, 0.8, 0.001, begin + 0.008);
        if (dur > 0.4) amp.connect(rig.echo.voice); // only held notes throw an echo
        if (e.wide) amp.connect(rig.doubler);
        rig.sounding.push({ until: stop + 0.1, node: amp });
      }
      return;
    }
  }
}

/** Live transport: play / pause / seek / mute, scheduled just ahead of the clock. */
export class BandPlayer {
  private ctx: AudioContext | null = null;
  private rig: Rig | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;  // context time that corresponds to song time 0
  private position = 0;   // song time while paused
  private cursor = 0;     // next event to schedule
  private ready = 0;      // notes are computed up to this event
  private mix: StemMix = { ...FULL_MIX };
  private disposed = false;
  private lead = 0.06;
  analyser: AnalyserNode | null = null;
  playing = false;

  constructor(readonly score: SongScore, private onStop: () => void = () => {}) {}

  static supported(): boolean {
    return typeof window !== 'undefined' && typeof window.AudioContext === 'function';
  }

  /** Song time in seconds, corrected for how long the device takes to make sound. */
  get time(): number {
    if (!this.playing || !this.ctx) return this.position;
    const t = this.ctx.currentTime - this.startedAt - (this.ctx.outputLatency || 0);
    return Math.max(this.position, Math.min(this.score.duration, t));
  }

  /** Song time as the mixer sees it, ahead of the speakers — what a recording is timed to.
   *  Runs slightly negative (from the start point) during the lead-in. */
  get mixTime(): number {
    return this.playing && this.rig && this.ctx ? this.ctx.currentTime - this.startedAt : this.position;
  }

  private open(): AudioContext {
    if (!this.ctx) {
      this.ctx = takeWarmSound() ?? new AudioContext();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.78;
      this.analyser.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** The mix as a live stream, for recording alongside a canvas. Call from a user gesture. */
  captureStream(): MediaStream {
    const tap = this.open().createMediaStreamDestination();
    this.analyser!.connect(tap);
    return tap.stream;
  }

  /** Ramp the mix to silence over `seconds`; playback carries on underneath. */
  fadeOut(seconds: number): void {
    if (this.rig && this.ctx) this.rig.master.gain.setTargetAtTime(0, this.ctx.currentTime, seconds / 4);
  }

  /** Must be called from a user gesture the first time (browser autoplay rules).
   *  `lead` is the breath of silence before the first note. */
  async play(lead = 0.06): Promise<void> {
    if (this.playing || this.disposed) return;
    this.open();
    this.lead = lead;
    this.playing = true;
    await this.ctx!.resume();
    if (!this.playing || this.disposed) return; // paused or torn down while the device woke up
    if (this.position >= this.score.duration - 0.05) this.position = 0;
    this.begin();
  }

  pause(): void {
    if (!this.playing) return;
    this.position = this.time;
    this.playing = false;
    this.teardown();
  }

  seek(seconds: number): void {
    const to = Math.max(0, Math.min(this.score.duration, seconds));
    const wasLive = this.playing && !!this.rig;
    if (wasLive) this.teardown();
    this.position = to;
    if (wasLive) this.begin();
  }

  setMix(mix: StemMix): void {
    this.mix = { ...mix };
    if (!this.rig || !this.ctx) return;
    this.rig.mix = { ...mix };
    for (const s of STEMS) {
      for (const g of [this.rig.buses[s], this.rig.echo[s]]) g.gain.setTargetAtTime(mix[s] ? level(s, this.rig.style) : 0, this.ctx.currentTime, 0.015);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.playing = false;
    this.teardown();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  private begin(): void {
    const ctx = this.ctx!;
    this.rig = createRig(ctx, this.mix, this.score);
    this.rig.master.connect(this.analyser!);
    const i = this.score.events.findIndex((e) => e.time >= this.position - 0.001);
    this.cursor = this.ready = i < 0 ? this.score.events.length : i;
    this.prepare(this.position + 1.6, Infinity); // before the clock starts, so the first bar isn't late
    this.startedAt = ctx.currentTime + this.lead - this.position;
    this.pump();
    // Lookahead is generous because browsers slow timers to ~1s in background tabs;
    // pause and mutes act on the mixer, so it costs no responsiveness.
    this.timer = setInterval(() => this.pump(), 200);
  }

  /** Compute notes the song will need by `until`, a few at a time so nothing stutters. */
  private prepare(until: number, most: number): void {
    const { events, groove } = this.score;
    for (let made = 0; this.ready < events.length && made < most && events[this.ready].time < until; this.ready++) {
      const had = computed;
      noteFor(this.ctx!, MIX[groove].kit, events[this.ready]);
      if (computed > had) made += 1;
    }
  }

  private pump(): void {
    const ctx = this.ctx, rig = this.rig;
    if (!ctx || !rig) return;
    reap(rig, ctx.currentTime);
    this.prepare(ctx.currentTime - this.startedAt + 12, 1);
    const horizon = ctx.currentTime + 1.5;
    const { events, duration } = this.score;
    while (this.cursor < events.length) {
      const e = events[this.cursor];
      const at = this.startedAt + e.time;
      if (at > horizon) break;
      voiceEvent(rig, e, Math.max(at, ctx.currentTime + 0.005));
      this.cursor += 1;
    }
    if (ctx.currentTime - this.startedAt > duration + TAIL_SEC) {
      this.playing = false;
      this.position = 0;
      this.teardown();
      this.onStop();
    }
  }

  private teardown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const { ctx, rig } = this;
    this.rig = null;
    if (!ctx || !rig) return;
    rig.master.gain.setTargetAtTime(0, ctx.currentTime, 0.012); // no click
    setTimeout(() => rig.master.disconnect(), 90);
  }
}

/** Bounce the whole song to a peak-normalized stereo WAV, honouring the current mutes. */
export async function renderSongWav(score: SongScore, mix: StemMix = FULL_MIX, sampleRate = 44100): Promise<ArrayBuffer> {
  const ctx = new OfflineAudioContext(2, Math.ceil((score.duration + TAIL_SEC) * sampleRate), sampleRate);
  const rig = createRig(ctx, mix, score);
  rig.master.connect(ctx.destination);

  // Feed the score in one-second windows and unplug finished notes as we go; scheduling the
  // whole song up front makes the browser drag thousands of idle nodes through every sample.
  const played = score.events.filter((e) => mix[e.stem]);
  let cursor = 0;
  const feed = (until: number) => {
    while (cursor < played.length && played[cursor].time < until) {
      voiceEvent(rig, played[cursor], played[cursor].time + 0.01);
      cursor += 1;
    }
  };
  if (typeof ctx.suspend === 'function') {
    feed(1);
    for (let t = 0.5; t < score.duration; t += 0.5) {
      void ctx.suspend(t).then(() => { reap(rig, t); feed(t + 1); return ctx.resume(); });
    }
  } else {
    feed(Infinity); // Firefox has no offline suspend — slower, same result
  }
  const audio = await ctx.startRendering();
  const channels = [audio.getChannelData(0), audio.getChannelData(1)];
  let peak = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  if (peak > 0) for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= 0.89 / peak; // −1 dBFS
  return encodeWav(channels, sampleRate);
}

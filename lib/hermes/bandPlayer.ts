// The Band's sound — plays a SongScore (lib/hermes/band.ts) with nothing but the Web Audio
// API: every drum, bass, chord and the vowel-shaped guide voice is synthesized on the fly.
// No samples, no dependencies, no network. Browser-only, but safe to import anywhere:
// nothing touches AudioContext until play() / renderSongWav() is called.
//
// The same `voiceEvent` code drives live playback and the offline WAV bounce, so the
// download is what you heard. (The SCORE is deterministic; the exact sample values are the
// browser's own DSP and may differ in the last bits between engines.)
import { encodeWav, STEMS, type BandEvent, type SongScore, type Stem, type Vowel } from './band';
import { takeWarmSound } from './soundGate';
import { makeRng } from './text';

export type StemMix = Record<Stem, boolean>;
export const FULL_MIX: StemMix = { drums: true, bass: true, keys: true, voice: true };

const STEM_LEVEL: Record<Stem, number> = { drums: 1.75, bass: 0.36, keys: 0.85, voice: 1.25 };
const TAIL_SEC = 1.6;

// Formant centres (Hz) for a neutral sung voice — what makes a buzz read as "ah" or "ee".
const FORMANTS: Record<Vowel, [number, number, number]> = {
  a: [760, 1250, 2600], e: [530, 1800, 2500], i: [320, 2250, 2950], o: [480, 900, 2500], u: [350, 750, 2350],
};

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

interface Rig {
  ctx: BaseAudioContext;
  buses: Record<Stem, GainNode>;
  master: GainNode;
  send: GainNode;      // reverb send
  noise: AudioBuffer;  // seeded, so the noise is the same every time
  drive: Float32Array;
  /** Sounding notes, so finished ones can be unplugged (browsers keep processing idle nodes). */
  sounding: { until: number; node: AudioNode }[];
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

/** Mixer: four stem faders → glue compressor → presence → limiter → master, plus a shared reverb. */
function createRig(ctx: BaseAudioContext, mix: StemMix): Rig {
  const master = ctx.createGain();
  master.gain.value = 0.6; // headroom: loudest measured transient lands just under full scale
  const glue = ctx.createDynamicsCompressor();
  glue.threshold.value = -14; glue.ratio.value = 3.5; glue.attack.value = 0.008; glue.release.value = 0.16;
  const air = ctx.createBiquadFilter(); // presence, so words and hats cut through on a phone
  air.type = 'highshelf'; air.frequency.value = 2400; air.gain.value = 6;
  const limit = ctx.createDynamicsCompressor();
  limit.threshold.value = -5; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.002; limit.release.value = 0.08;
  glue.connect(air).connect(limit).connect(master);

  const send = ctx.createGain();
  send.gain.value = 0.5;
  const verb = ctx.createConvolver();
  verb.buffer = noiseBuffer(ctx, 1.7, 0xbea7, 2, 3);
  send.connect(verb).connect(glue);

  const buses = {} as Record<Stem, GainNode>;
  for (const s of STEMS) {
    const g = ctx.createGain();
    g.gain.value = mix[s] ? STEM_LEVEL[s] : 0;
    g.connect(glue);
    // sends are taken after the fader, so muting a stem silences its reverb too
    if (s === 'keys' || s === 'voice') {
      const wet = ctx.createGain();
      wet.gain.value = s === 'voice' ? 0.55 : 0.4;
      g.connect(wet).connect(send);
    }
    buses[s] = g;
  }

  const drive = new Float32Array(257);
  for (let i = 0; i < 257; i++) drive[i] = Math.tanh((i / 128 - 1) * 3.2);
  return { ctx, buses, master, send, noise: noiseBuffer(ctx, 2, 0x5eed), drive, sounding: [] };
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
  return f;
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
  const out = ctx.createGain(); // one plug per note
  out.connect(rig.buses[e.stem]);
  rig.sounding.push({ until: t + Math.max(e.dur * 1.3, 1.6) + 0.5, node: out });
  const { vel, dur } = e;
  const f = e.midi === undefined ? 0 : hz(e.midi);

  const noise = (len: number, peak: number, type: BiquadFilterType, freq: number, q = 0.7, attack = 0.001) => {
    const src = ctx.createBufferSource();
    src.buffer = rig.noise;
    src.connect(filter(ctx, type, freq, q)).connect(envelope(ctx, t, len, peak, attack)).connect(out);
    src.start(t, (t * 7.3) % 1); src.stop(t + len + 0.05);
  };

  switch (e.inst) {
    case 'kick': {
      const o = osc(ctx, 'sine', 155, t, t + 0.36);
      o.frequency.exponentialRampToValueAtTime(47, t + 0.09);
      o.connect(envelope(ctx, t, 0.32, vel, 0.002)).connect(out);
      noise(0.02, vel * 0.3, 'highpass', 2500);
      return;
    }
    case 'snare': {
      noise(0.19, vel * 0.6, 'bandpass', 2600, 0.5);
      const o = osc(ctx, 'triangle', 210, t, t + 0.15);
      o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
      o.connect(envelope(ctx, t, 0.12, vel * 0.45, 0.001)).connect(out);
      return;
    }
    case 'clap': noise(0.16, vel * 0.5, 'bandpass', 1350, 1.2, 0.012); return;
    case 'hat': noise(0.05, vel * 0.42, 'highpass', 7800); return;
    case 'openhat': noise(0.26, vel * 0.34, 'highpass', 7000); return;
    case 'perc': {
      const o = osc(ctx, 'sine', 420, t, t + 0.13);
      o.frequency.exponentialRampToValueAtTime(260, t + 0.08);
      o.connect(envelope(ctx, t, 0.11, vel * 0.4, 0.001)).connect(out);
      return;
    }
    case 'crash': noise(1.5, vel * 0.2, 'highpass', 5200, 0.5); return;
    case 'riser': {
      const src = ctx.createBufferSource();
      src.buffer = rig.noise; src.loop = true;
      const bp = filter(ctx, 'bandpass', 400, 1.4);
      bp.frequency.setValueAtTime(400, t); bp.frequency.exponentialRampToValueAtTime(6500, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vel * 0.3, t + dur * 0.97);
      g.gain.linearRampToValueAtTime(0, t + dur);
      src.connect(bp).connect(g).connect(out);
      src.start(t); src.stop(t + dur + 0.02);
      return;
    }
    case 'vinyl': {
      const src = ctx.createBufferSource();
      src.buffer = rig.noise; src.loop = true;
      src.connect(filter(ctx, 'bandpass', 3200, 0.4)).connect(envelope(ctx, t, dur, vel * 0.016, 0.2, 0.1)).connect(out);
      src.start(t); src.stop(t + dur + 0.2);
      return;
    }

    case '808': case 'dist808': case 'sub': {
      const len = Math.min(dur, 1.6);
      const o = osc(ctx, 'sine', f * (e.inst === 'sub' ? 1 : 1.6), t, t + len + 0.1);
      if (e.inst !== 'sub') o.frequency.exponentialRampToValueAtTime(f, t + 0.045);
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
      o.connect(pre).connect(shaper).connect(post).connect(decay).connect(amp).connect(out);
      return;
    }
    case 'analog': {
      const lp = filter(ctx, 'lowpass', 700, 2);
      lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(260, t + Math.max(0.1, dur * 0.8));
      osc(ctx, 'sawtooth', f, t, t + dur + 0.1).connect(lp);
      osc(ctx, 'sine', f, t, t + dur + 0.1).connect(lp);
      lp.connect(envelope(ctx, t, dur, vel * 0.5, 0.006, 0.06)).connect(out);
      return;
    }

    case 'pad': case 'saw': {
      const bright = e.inst === 'saw';
      const lp = filter(ctx, 'lowpass', bright ? 1900 : 1050, 0.8);
      const amp = envelope(ctx, t, dur, vel * (bright ? 0.13 : 0.17), bright ? 0.02 : 0.22, bright ? 0.1 : 0.35);
      for (const d of [-9, 8]) osc(ctx, 'sawtooth', f, t, t + dur + 0.4, d).connect(lp);
      lp.connect(amp).connect(out);
      return;
    }
    case 'piano': {
      const len = Math.max(0.5, dur * 1.3);
      const lp = filter(ctx, 'lowpass', 2600, 0.5);
      lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(700, t + len);
      const amp = envelope(ctx, t, len, vel * 0.42, 0.004);
      osc(ctx, 'triangle', f, t, t + len + 0.05).connect(lp);
      const over = ctx.createGain(); over.gain.value = 0.25;
      osc(ctx, 'sine', f * 2, t, t + len + 0.05, 3).connect(over).connect(lp);
      lp.connect(amp).connect(out);
      return;
    }
    case 'pluck': {
      const lp = filter(ctx, 'lowpass', 2400, 3);
      lp.frequency.setValueAtTime(3000, t); lp.frequency.exponentialRampToValueAtTime(500, t + 0.2);
      osc(ctx, 'sawtooth', f, t, t + 0.36).connect(lp);
      lp.connect(envelope(ctx, t, 0.32, vel * 0.3, 0.003)).connect(out);
      return;
    }
    case 'bell': {
      const len = 1.4;
      const mod = osc(ctx, 'sine', f * 3.5, t, t + len);
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(f * 1.6, t); depth.gain.exponentialRampToValueAtTime(1, t + 0.5);
      const car = osc(ctx, 'sine', f, t, t + len, 4);
      mod.connect(depth).connect(car.frequency);
      car.connect(envelope(ctx, t, len, vel * 0.3, 0.003)).connect(out);
      return;
    }

    case 'vox': case 'voxDouble': {
      // Source-filter voice: a buzzy "cord" through three resonances set by the vowel.
      const lead = e.inst === 'vox';
      const stop = t + dur + 0.12;
      const cord = osc(ctx, 'sawtooth', f, t, stop, lead ? 0 : 7);
      cord.frequency.setValueAtTime(f * 0.975, t);
      cord.frequency.exponentialRampToValueAtTime(f, t + 0.05); // singers scoop into notes
      const lfo = osc(ctx, 'sine', 5.4, t, stop);
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, t); depth.gain.linearRampToValueAtTime(f * 0.009, t + Math.min(0.35, dur));
      lfo.connect(depth).connect(cord.frequency);
      const amp = envelope(ctx, t, dur, vel * (lead ? 0.62 : 0.3), 0.022, 0.07);
      FORMANTS[e.vowel ?? 'a'].forEach((centre, i) => {
        const band = ctx.createGain();
        band.gain.value = [1, 0.8, 0.42][i];
        cord.connect(filter(ctx, 'bandpass', centre, [5, 8, 9][i])).connect(band).connect(amp);
      });
      const chest = ctx.createGain(); chest.gain.value = 0.16;
      cord.connect(filter(ctx, 'lowpass', 520)).connect(chest).connect(amp);
      amp.connect(out);
      if (lead) noise(0.035, vel * 0.05, 'highpass', 4200); // a breath of consonant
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
    for (const s of STEMS) this.rig.buses[s].gain.setTargetAtTime(mix[s] ? STEM_LEVEL[s] : 0, this.ctx.currentTime, 0.015);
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
    this.rig = createRig(ctx, this.mix);
    this.rig.master.connect(this.analyser!);
    this.startedAt = ctx.currentTime + this.lead - this.position;
    const i = this.score.events.findIndex((e) => e.time >= this.position - 0.001);
    this.cursor = i < 0 ? this.score.events.length : i;
    this.pump();
    // Lookahead is generous because browsers slow timers to ~1s in background tabs;
    // pause and mutes act on the mixer, so it costs no responsiveness.
    this.timer = setInterval(() => this.pump(), 200);
  }

  private pump(): void {
    const ctx = this.ctx, rig = this.rig;
    if (!ctx || !rig) return;
    reap(rig, ctx.currentTime);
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
  const rig = createRig(ctx, mix);
  rig.master.connect(ctx.destination);

  // Feed the score in one-second windows and unplug finished notes as we go; scheduling the
  // whole song up front makes the browser drag thousands of idle nodes through every sample.
  const notes = score.events.filter((e) => mix[e.stem]);
  let cursor = 0;
  const feed = (until: number) => {
    while (cursor < notes.length && notes[cursor].time < until) {
      voiceEvent(rig, notes[cursor], notes[cursor].time + 0.01);
      cursor += 1;
    }
  };
  if (typeof ctx.suspend === 'function') {
    feed(1.5);
    for (let t = 1; t < score.duration; t++) {
      void ctx.suspend(t).then(() => { reap(rig, t); feed(t + 1.5); return ctx.resume(); });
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

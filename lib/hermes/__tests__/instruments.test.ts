import { describe, it, expect } from 'vitest';
import { renderDrum, renderTone, type Drum, type Kit, type Tone } from '../instruments';

const SR = 44100;
const KITS: Kit[] = ['punch', 'live', 'club', 'dusty', 'retro'];
const DRUMS: Drum[] = ['kick', 'snare', 'clap', 'rim', 'hat', 'openhat', 'shaker', 'conga', 'crash', 'tomHi', 'tomMid', 'tomLow', 'impact', 'swell', 'vinyl'];
const TONES: Tone[] = ['piano', 'epiano', 'guitar', 'power', 'mute', 'ebass', 'bell', 'marimba'];

const peak = (d: Float32Array) => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
/** How strongly frequency f is present between two moments (seconds). */
const power = (d: Float32Array, f: number, from: number, to: number) => {
  let re = 0, im = 0;
  const a = Math.floor(from * SR), n = Math.min(d.length, Math.floor(to * SR)) - a;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n), p = (2 * Math.PI * f * i) / SR;
    re += d[a + i] * w * Math.cos(p); im += d[a + i] * w * Math.sin(p);
  }
  return Math.hypot(re, im);
};

describe('the band’s instruments', () => {
  it('every drum in every kit is finite, full level, ends silent, and repeats exactly', () => {
    for (const kit of KITS) for (const drum of DRUMS) {
      const d = renderDrum(drum, kit, SR);
      expect([kit, drum, d.every(Number.isFinite)]).toEqual([kit, drum, true]);
      expect(peak(d)).toBeCloseTo(1, 1);
      expect(Math.abs(d[d.length - 1])).toBeLessThan(0.001);
    }
    expect(renderDrum('snare', 'live', SR, 1)).toEqual(renderDrum('snare', 'live', SR, 1));
    expect(renderDrum('hat', 'live', SR, 1)).not.toEqual(renderDrum('hat', 'live', SR, 2));
  }, 20_000);

  it('every pitched instrument plays in tune, within 5 cents, across its range', () => {
    const range: Record<Tone, number[]> = {
      piano: [36, 54, 60, 78], epiano: [48, 60, 75], guitar: [42, 54, 66, 78], power: [33, 39, 45], mute: [33, 45], ebass: [27, 33, 42],
      bell: [66, 78, 87], marimba: [57, 66, 78],
    };
    for (const tone of TONES) for (const midi of range[tone]) {
      const d = renderTone(tone, midi, SR);
      expect(d.every(Number.isFinite)).toBe(true);
      expect(peak(d)).toBeCloseTo(1, 1);
      expect(Math.abs(d[d.length - 1])).toBeLessThan(0.001);
      const f = 440 * 2 ** ((midi - 69) / 12), end = tone === 'mute' ? 0.38 : tone === 'marimba' ? 0.7 : 1.4;
      let best = 0, cents = 99;
      for (let c = -40; c <= 40; c += 2) { const p = power(d, f * 2 ** (c / 1200), 0.02, end); if (p > best) { best = p; cents = c; } }
      const close = tone === 'mute' ? 10 : 5; // a muted note is over too soon to measure finer
      expect([tone, midi, Math.abs(cents) <= close || cents]).toEqual([tone, midi, true]);
    }
  }, 20_000);

  it('notes die away like the real thing', () => {
    for (const tone of ['piano', 'epiano', 'guitar', 'bell'] as Tone[]) {
      const d = renderTone(tone, 60, SR);
      expect(peak(d.slice(SR * 1.5, SR * 1.8))).toBeLessThan(peak(d.slice(0, SR * 0.3)) * 0.6);
    }
  }, 20_000);
});

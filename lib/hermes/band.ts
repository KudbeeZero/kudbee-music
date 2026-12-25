// The Band — reads a finished SongPackage like a session player reads a chart and works
// out what to actually PLAY: key, chords, groove, bassline, and a guide melody that sings
// the real lyrics syllable by syllable. Output is a plain list of timed notes (a "score");
// lib/hermes/bandPlayer.ts turns that into sound in the browser.
//
// Determinism contract: pure and seeded — the same package always yields the same score.
// It is DERIVED from a package and never stored on it, so SongPackage stays byte-identical.
// The seed deliberately excludes title and lyrics: renaming a song or polishing a line
// must not change its key, chords or tune under the artist.
//
// Original-only: progressions are common-practice building blocks and every melody is a
// seeded walk on a pentatonic scale — nothing here is transcribed from a real record.
import type { SongPackage } from './types';
import { deriveEmotion } from './emotion';
import { syllableCount } from './lexicon';
import { hashString, makeRng, pick } from './text';

export type Stem = 'drums' | 'bass' | 'keys' | 'voice';
export const STEMS: readonly Stem[] = ['drums', 'bass', 'keys', 'voice'];

export type Vowel = 'a' | 'e' | 'i' | 'o' | 'u';

export type Instrument =
  | 'kick' | 'snare' | 'clap' | 'hat' | 'openhat' | 'perc' | 'crash' | 'riser' | 'vinyl'
  | '808' | 'dist808' | 'sub' | 'analog'
  | 'pad' | 'piano' | 'pluck' | 'bell' | 'saw'
  | 'vox' | 'voxDouble';

export interface BandEvent {
  time: number;      // seconds from the top
  dur: number;       // seconds
  stem: Stem;
  inst: Instrument;
  vel: number;       // 0..1
  midi?: number;     // absent on unpitched hits
  glideTo?: number;  // midi pitch an 808 slides into
  vowel?: Vowel;     // shapes the guide voice
}

export interface ScoreWord { text: string; start: number; end: number; }
export interface ScoreLine { text: string; section: number; start: number; end: number; words: ScoreWord[]; }
export type SectionKind = 'intro' | 'verse' | 'pre' | 'hook' | 'bridge' | 'outro';
export interface ScoreSection { label: string; kind: SectionKind; start: number; end: number; bars: number; }

export type GrooveId =
  | 'trap' | 'drill' | 'boom-bap' | 'soul' | 'synthwave' | 'house' | 'afro' | 'rock' | 'folk' | 'pop';

export interface SongScore {
  seed: number;
  bpm: number;
  groove: GrooveId;
  grooveLabel: string;
  keyName: string;        // e.g. "D minor"
  mode: 'major' | 'minor';
  tonic: number;          // pitch class 0..11
  sections: ScoreSection[];
  lines: ScoreLine[];
  events: BandEvent[];    // sorted by time
  duration: number;       // seconds
}

const STEPS = 16;          // sixteenths per bar
const BARS_PER_LINE = 2;   // the app's long-standing length rule of thumb, now made true
const PHRASE_STEPS = 28;   // of 32 — always leaves the singer a breath
const MAX_LINES = 160;     // a pasted novel must not turn into an hour-long score

interface Groove {
  label: string;
  kick: [string, string];  // two alternating bars
  snare: [string, string];
  clap?: string;           // hook-only layer
  hat: string;
  openhat?: string;
  perc?: string;
  bass: string;            // onsets; each rings until the next
  swing: number;           // 0..1 of a sixteenth, applied to off-sixteenths
  rolls?: boolean;         // trap hat rolls
  offOctave?: boolean;     // bass alternates octaves
  arp: boolean;            // arpeggio in hooks even if the chart names no plucked part
}

// Digits are velocity 1–9; '.' is a rest.
const GROOVES: Record<GrooveId, Groove> = {
  trap: {
    label: 'Trap', kick: ['9.....7...8.....', '9..6......8...5.'], snare: ['........9.......', '........9.......'],
    clap: '........8.......', hat: '7.5.7.5.7.5.7.5.', openhat: '..............5.', bass: '9.....7...8.....', swing: 0, rolls: true, arp: false,
  },
  drill: {
    label: 'Drill', kick: ['9.....7.......6.', '9..7......8.....'], snare: ['........9.......', '......8.......9.'],
    hat: '7..5..6.7..5..6.', openhat: '..........4.....', bass: '9.....7...8...6.', swing: 0, rolls: true, arp: false,
  },
  'boom-bap': {
    label: 'Boom-bap', kick: ['9......6..8.....', '9.5....6..8..5..'], snare: ['....9.......9...', '....9.......9..3'],
    hat: '7.5.7.5.7.5.7.5.', openhat: '..............4.', bass: '9......6..8.....', swing: 0.3, arp: false,
  },
  soul: {
    label: 'Lo-fi soul', kick: ['8.........7.....', '8..5......7.....'], snare: ['....7.......7...', '....7.......7..3'],
    hat: '5.4.5.4.5.4.5.4.', perc: '...3......3.....', bass: '8.....5...7.....', swing: 0.34, arp: false,
  },
  synthwave: {
    label: 'Synthwave', kick: ['9...8...9...8...', '9...8...9...8.5.'], snare: ['....9.......9...', '....9.......9...'],
    hat: '4.6.4.6.4.6.4.6.', bass: '9.7.8.7.9.7.8.7.', swing: 0, offOctave: true, arp: true,
  },
  house: {
    label: 'Four-on-the-floor', kick: ['9...9...9...9...', '9...9...9...9...'], snare: ['....7.......7...', '....7.......7...'],
    clap: '....8.......8...', hat: '3.5.3.5.3.5.3.5.', openhat: '..7...7...7...7.', bass: '..8...8...8...8.', swing: 0.08, arp: true,
  },
  afro: {
    label: 'Afro-latin bounce', kick: ['9...7...9...7...', '9...7...9...7...'], snare: ['...8..7....8..7.', '...8..7....8..7.'],
    hat: '5.4.5.4.5.4.5.4.', perc: '..4..4....4..4..', bass: '9..6..7.8..6..7.', swing: 0.06, arp: true,
  },
  rock: {
    label: 'Live rock', kick: ['9.....6.8.......', '9.....6.8.6.....'], snare: ['....9.......9...', '....9.......9...'],
    hat: '7.6.7.6.7.6.7.6.', bass: '9.7.8.7.9.7.8.7.', swing: 0, arp: false,
  },
  folk: {
    label: 'Acoustic sway', kick: ['7.......6.......', '7.......6.4.....'], snare: ['....4.......4...', '....4.......4...'],
    hat: '4.234.234.234.23', bass: '8.......7.......', swing: 0.14, arp: true,
  },
  pop: {
    label: 'Pop', kick: ['9.......8.6.....', '9.....5.8.6.....'], snare: ['....8.......8...', '....8.......8...'],
    clap: '....8.......8...', hat: '6.4.6.4.6.4.6.4.', bass: '9.....6.8.6.....', swing: 0.04, arp: true,
  },
};

// Order matters: the most specific word in a genre string wins ("country-rap" is folk
// first, "soulful boom-bap" is boom-bap first, "synthwave gospel" is synthwave first).
const GENRE_RULES: [RegExp, GrooveId][] = [
  [/drill/, 'drill'],
  [/\btrap|808|melodic rap|cloud rap/, 'trap'],
  [/boom.?bap/, 'boom-bap'],
  [/afro|reggaeton|latin|dancehall|reggae|amapiano|dembow/, 'afro'],
  [/house|edm|techno|disco|festival|club|dance/, 'house'],
  [/synth|dream|retro|electro|80s/, 'synthwave'],
  [/folk|country|acoustic|americana|bluegrass|singer.songwriter/, 'folk'],
  [/lo.?fi|soul|r\s?&\s?b|rnb|gospel|jazz|funk|blues/, 'soul'],
  [/rock|punk|metal|grunge|emo/, 'rock'],
  [/hip.?hop|\brap\b/, 'boom-bap'],
  [/pop|indie|ballad/, 'pop'],
];

/** The artist's own genre words decide the feel; the drum note is only the tie-breaker. */
export function grooveFor(genre: string, drums = ''): GrooveId {
  for (const text of [genre, drums]) {
    const t = (text ?? '').toLowerCase();
    const hit = GENRE_RULES.find(([re]) => re.test(t));
    if (hit) return hit[1];
  }
  return 'pop';
}

const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] } as const;
const PENTA = { major: [0, 2, 4, 7, 9], minor: [0, 3, 5, 7, 10] } as const;

// Scale degrees (0-based), one chord per bar. No diminished degree in either table.
const PROGRESSIONS = {
  minor: {
    main: [[0, 5, 2, 6], [0, 3, 5, 6], [0, 6, 5, 6], [0, 5, 3, 4]],
    lift: [[5, 6, 0, 0], [5, 2, 6, 0], [0, 2, 6, 5], [3, 5, 0, 6]],
    turn: [[3, 3, 5, 6], [5, 5, 6, 6]],
  },
  major: {
    main: [[0, 4, 5, 3], [0, 5, 3, 4], [0, 2, 3, 4], [0, 3, 5, 4]],
    lift: [[3, 4, 0, 5], [5, 3, 0, 4], [0, 4, 1, 3], [3, 0, 4, 5]],
    turn: [[1, 1, 3, 4], [5, 5, 3, 4]],
  },
} as const;

/** Major or minor. The stated mood outranks the theme; street genres stay minor unless
 *  the artist clearly asked for something bright. */
function modeFor(pkg: SongPackage, groove: GrooveId): 'major' | 'minor' {
  const mood = deriveEmotion({ ...pkg.inputs, theme: '' }).valence;
  const dark = groove === 'trap' || groove === 'drill' || groove === 'boom-bap' || groove === 'synthwave';
  if (dark) return mood > 0.5 ? 'major' : 'minor';
  return (mood || deriveEmotion(pkg.inputs).valence) > 0.15 ? 'major' : 'minor';
}

export function sectionKind(label: string): SectionKind {
  const l = label.toLowerCase();
  if (/pre.?(hook|chorus)|build/.test(l)) return 'pre';
  if (/hook|chorus|refrain|drop/.test(l)) return 'hook';
  if (/bridge|break/.test(l)) return 'bridge';
  if (/intro/.test(l)) return 'intro';
  if (/outro|ending|coda/.test(l)) return 'outro';
  return 'verse';
}

/** The sung vowel of each syllable in a word — spelling-based, so approximate by design. */
function vowelsOf(word: string, count: number): Vowel[] {
  const groups = word.toLowerCase().replace(/[^a-z]/g, '').match(/[aeiouy]+/g) ?? ['a'];
  const read = (g: string): Vowel => {
    if (/^(ee|ea|ie|y|i)/.test(g)) return 'i';
    if (/^(oo|u|ew)/.test(g)) return 'u';
    return g[0] as Vowel;
  };
  return Array.from({ length: count }, (_, i) => read(groups[Math.min(i, groups.length - 1)]));
}

/** Onset steps for n syllables, using the roomiest rhythmic cell that still fits a phrase. */
function phraseRhythm(n: number, rotation: number): number[] {
  const tresillo = [[3, 3, 2], [2, 3, 3], [3, 2, 3]][rotation % 3];
  for (const cell of [[4], tresillo, [2], [2, 1, 1], [1]]) {
    const onsets: number[] = [];
    let at = 0;
    for (let i = 0; i < n; i++) { onsets.push(at); at += cell[i % cell.length]; }
    if (at <= PHRASE_STEPS) return onsets;
  }
  return Array.from({ length: n }, (_, i) => (i * PHRASE_STEPS) / n); // very wordy: even patter
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Work out everything the band plays for this song. Pure and deterministic. */
export function arrangeSong(pkg: SongPackage): SongScore {
  const { inputs, production } = pkg;
  const seed = hashString([inputs.theme, inputs.genre, inputs.mood, pkg.seed ?? 0].join('|') + '|band');
  const rng = makeRng(seed);

  const rawBpm = Number(production.tempoBpm);
  const bpm = clamp(Number.isFinite(rawBpm) && rawBpm > 0 ? Math.round(rawBpm) : 120, 50, 200);
  const stepSec = 60 / bpm / 4;
  const barSec = stepSec * STEPS;

  const grooveId = grooveFor(inputs.genre, production.drums);
  const groove = GROOVES[grooveId];
  const mode = modeFor(pkg, grooveId);
  const tonic = Math.floor(rng() * 12);
  const scale = SCALE[mode];
  const progs = PROGRESSIONS[mode];
  const main = pick([...progs.main], rng);
  const lift = pick([...progs.lift], rng);
  const turn = pick([...progs.turn], rng);

  // Read the producer's sheet for which players showed up.
  const sheet = (production.instrumentation ?? []).join(' ').toLowerCase();
  const bassNote = (production.bass ?? '').toLowerCase();
  const bassInst: Instrument = /distort/.test(bassNote) ? 'dist808'
    : /808/.test(bassNote) ? '808' : /analog|warm|upright/.test(bassNote) ? 'analog' : 'sub';
  const glides = /slid|glide/.test(bassNote);
  const chordInst: Instrument = /piano/.test(sheet) ? 'piano'
    : grooveId === 'synthwave' || grooveId === 'rock' || grooveId === 'house' ? 'saw'
      : /string|choir|pad/.test(sheet) ? 'pad' : 'piano';
  const hasPad = /string|choir|pad|swell/.test(sheet);
  const hasBell = /bell/.test(sheet);
  const hasPluck = /pluck|guitar|arp/.test(sheet) || groove.arp;
  const hasVinyl = /vinyl/.test(sheet) || grooveId === 'soul';

  const events: BandEvent[] = [];
  const lines: ScoreLine[] = [];
  const sections: ScoreSection[] = [];

  const timeOf = (bar: number, step: number) => {
    const whole = Math.floor(step);
    const swung = whole % 2 === 1 ? groove.swing : 0;
    return bar * barSec + (step + swung) * stepSec;
  };
  const hit = (bar: number, step: number, inst: Instrument, vel: number, durSteps = 1) =>
    events.push({ time: timeOf(bar, step), dur: durSteps * stepSec, stem: 'drums', inst, vel });
  const play = (stem: Stem, inst: Instrument, bar: number, step: number, durSteps: number, midi: number, vel: number, extra: Partial<BandEvent> = {}) =>
    events.push({ time: timeOf(bar, step), dur: durSteps * stepSec, stem, inst, midi, vel, ...extra });
  const velAt = (pattern: string, step: number) => {
    const c = pattern[step];
    return c && c !== '.' ? Number(c) / 9 : 0;
  };

  const chordPcs = (degree: number, size = 3) =>
    Array.from({ length: size }, (_, i) => (tonic + scale[(degree + i * 2) % 7]) % 12);
  /** Fold a pitch class into the octave starting at `floor`. */
  const fold = (pc: number, floor: number) => floor + ((pc - (floor % 12)) + 12) % 12;
  const chordSize = grooveId === 'soul' ? 4 : 3; // sevenths belong to soul

  // The singer's reachable notes: a pentatonic ladder of about an octave and a half.
  const ladder: number[] = [];
  for (let m = 55; m <= 76; m++) {
    if ((PENTA[mode] as readonly number[]).includes((m - tonic + 120) % 12)) ladder.push(m);
  }
  // One melodic contour per (section kind, phrase slot): repeats are what make a tune a tune.
  const contours = new Map<string, number[]>();
  const contourFor = (kind: SectionKind, slot: string) => {
    const key = `${kind}:${slot}`;
    let c = contours.get(key);
    if (!c) {
      const r = makeRng(hashString(`${seed}:${key}`));
      let pos = 0;
      c = Array.from({ length: 32 }, () => {
        const at = pos;
        const jump = r() < 0.14 ? 2 : 1;
        // walk, but lean back to the middle so it never pins against a range edge
        pos = clamp(pos + (r() < 0.5 + pos * -0.12 ? jump : -jump), -3, 3);
        return at;
      });
      contours.set(key, c);
    }
    return c;
  };

  let bar = 0;
  let verseNo = 0;
  let lineBudget = MAX_LINES;

  const source = pkg.sections.map((s) => ({ label: s.label, lines: s.lines.map((l) => l.trim()).filter(Boolean) }));
  source.forEach((section, sIdx) => {
    const kind = sectionKind(section.label);
    if (kind === 'verse') verseNo += 1;
    const sung = section.lines.slice(0, lineBudget);
    lineBudget -= sung.length;
    if (section.lines.length && !sung.length) return; // past the cap
    const bars = Math.max(sung.length * BARS_PER_LINE, 4);
    const start = bar;
    const next = source[sIdx + 1];
    const intoHook = !!next && sectionKind(next.label) === 'hook';
    const prog = kind === 'hook' ? lift : kind === 'bridge' ? turn : main;
    const full = kind === 'hook';
    const drumsOn = kind === 'verse' || kind === 'hook' || kind === 'pre';

    if (full) hit(start, 0, 'crash', 0.6, 16);
    if (hasVinyl) events.push({ time: start * barSec, dur: bars * barSec, stem: 'keys', inst: 'vinyl', vel: 0.5 });

    for (let b = 0; b < bars; b++) {
      const at = start + b;
      const degree = prog[b % prog.length];
      const last = b === bars - 1;
      const dropOut = last && intoHook; // the half-bar of air that makes a hook land

      // --- drums
      if (drumsOn) {
        for (let s = 0; s < STEPS; s++) {
          if (dropOut && s >= 8) break;
          const human = 0.92 + rng() * 0.08;
          const k = velAt(groove.kick[b % 2], s); if (k) hit(at, s, 'kick', k * human);
          const sn = velAt(groove.snare[b % 2], s); if (sn) hit(at, s, 'snare', sn * human);
          const h = velAt(groove.hat, s);
          if (h) {
            const roll = groove.rolls && (s === 6 || s === 14) && rng() < (full ? 0.45 : 0.25);
            if (roll) for (let r = 0; r < 4; r++) hit(at, s + r * 0.5, 'hat', h * (0.6 + r * 0.12));
            else hit(at, s, 'hat', h * human * (full ? 1 : 0.8));
          }
          if (groove.perc) { const p = velAt(groove.perc, s); if (p) hit(at, s, 'perc', p * human); }
          if (groove.openhat && b % 2 === 1) { const o = velAt(groove.openhat, s); if (o) hit(at, s, 'openhat', o); }
          if (full && groove.clap) { const c = velAt(groove.clap, s); if (c) hit(at, s, 'clap', c * 0.8); }
        }
        if (last && !dropOut) for (let s = 13; s < 16; s++) hit(at, s, 'snare', 0.3 + (s - 13) * 0.15);
      } else if (kind === 'intro' && b >= 2) {
        for (let s = 0; s < STEPS; s += 4) hit(at, s, 'hat', 0.35);
      }
      if (last && intoHook) events.push({ time: at * barSec, dur: barSec, stem: 'drums', inst: 'riser', vel: 0.5 });

      // --- bass
      const root = fold(chordPcs(degree)[0], 31);
      if (drumsOn) {
        const onsets = Array.from({ length: STEPS }, (_, s) => s).filter((s) => velAt(groove.bass, s) > 0 && !(dropOut && s >= 8));
        onsets.forEach((s, i) => {
          const end = onsets[i + 1] ?? (dropOut ? 8 : STEPS);
          const octave = groove.offOctave && i % 2 === 1 ? 12 : 0;
          const nextRoot = fold(chordPcs(prog[(b + 1) % prog.length])[0], 31);
          const slide = glides && i === onsets.length - 1 && b % 2 === 1 && nextRoot !== root;
          play('bass', bassInst, at, s, Math.max(1, end - s) * 0.95, root + octave, velAt(groove.bass, s), slide ? { glideTo: nextRoot } : {});
        });
      } else if (kind === 'bridge' || kind === 'outro') {
        play('bass', bassInst, at, 0, 15, root, 0.55);
      }

      // --- keys
      const pcs = chordPcs(degree, chordSize);
      const chord = pcs.map((pc) => fold(pc, 55)).sort((x, y) => x - y);
      const chordVel = full ? 0.6 : kind === 'verse' ? 0.4 : 0.5;
      for (const m of chord) {
        if (chordInst === 'piano') {
          play('keys', 'piano', at, 0, 9, m, chordVel);
          if (kind !== 'intro') play('keys', 'piano', at, 10, 6, m, chordVel * 0.7);
        } else {
          play('keys', chordInst, at, 0, 15.5, m, chordVel);
        }
        if (hasPad && chordInst !== 'pad' && (full || kind === 'bridge' || kind === 'intro')) {
          play('keys', 'pad', at, 0, 16, m, 0.38);
        }
      }
      if (hasPluck && (full || kind === 'bridge' || (kind === 'verse' && verseNo > 1))) {
        for (let s = 0; s < STEPS; s += 2) {
          const m = chord[[0, 1, 2, 1][(s / 2) % 4]] + (s % 8 >= 4 ? 12 : 0);
          play('keys', 'pluck', at, s, 2, m, full ? 0.42 : 0.28);
        }
      }
      if (hasBell && (kind === 'intro' || full) && b % 2 === 0) {
        play('keys', 'bell', at, 8, 6, chord[2] + 12, 0.35);
        play('keys', 'bell', at, 12, 4, chord[1] + 12, 0.3);
      }
    }

    // --- the guide voice
    sung.forEach((text, li) => {
      const firstBar = start + li * BARS_PER_LINE;
      const words = text.split(/\s+/);
      const syllables = words.flatMap((w, wi) => {
        const n = clamp(syllableCount(w) || 1, 1, 8);
        return vowelsOf(w, n).map((vowel) => ({ wi, vowel }));
      });
      const slot = kind === 'hook' ? 'AABA'[li % 4] : 'ABAC'[li % 4];
      const contour = contourFor(kind, slot);
      const onsets = phraseRhythm(syllables.length, hashString(`${seed}:${kind}:${slot}:r`));
      const center = Math.floor(ladder.length / 2) + (kind === 'hook' ? 1 : -1);
      const wordTimes: ScoreWord[] = words.map((w) => ({ text: w, start: -1, end: -1 }));

      syllables.forEach((syl, i) => {
        const step = onsets[i];
        const isLast = i === syllables.length - 1;
        const len = isLast ? clamp(PHRASE_STEPS + 2 - step, 2, 8) : onsets[i + 1] - step;
        let midi = ladder[clamp(center + contour[i % contour.length], 0, ladder.length - 1)];
        if (isLast || Math.floor(step) % 8 === 0) {
          // strong beats and landings settle on the chord, so the tune agrees with the band
          const tones = chordPcs(prog[(li * BARS_PER_LINE + Math.floor(step / STEPS)) % prog.length]);
          const range = [ladder[0], ladder[ladder.length - 1]];
          let best = midi, dist = Infinity;
          for (let m = range[0]; m <= range[1]; m++) {
            if (tones.includes(m % 12) && Math.abs(m - midi) < dist) { best = m; dist = Math.abs(m - midi); }
          }
          midi = best;
        }
        const vel = kind === 'hook' ? 0.8 : 0.65;
        const at = firstBar + Math.floor(step / STEPS);
        play('voice', 'vox', at, step % STEPS, len * 0.94, midi, vel, { vowel: syl.vowel });
        if (kind === 'hook') play('voice', 'voxDouble', at, step % STEPS, len * 0.94, midi - 12, 0.4, { vowel: syl.vowel });
        const t0 = timeOf(at, step % STEPS);
        const word = wordTimes[syl.wi];
        if (word.start < 0) word.start = t0;
        word.end = t0 + len * stepSec;
      });
      lines.push({ text, section: sections.length, start: wordTimes[0].start, end: wordTimes[wordTimes.length - 1].end, words: wordTimes });
    });

    bar += bars;
    sections.push({ label: section.label, kind, start: start * barSec, end: bar * barSec, bars });
  });

  // Ring out on the home chord instead of stopping dead.
  if (sections.length) {
    hit(bar, 0, 'kick', 0.9); hit(bar, 0, 'crash', 0.6, 16);
    play('bass', bassInst, bar, 0, 14, fold(tonic, 31), 0.7);
    for (const pc of chordPcs(0, chordSize)) play('keys', chordInst, bar, 0, 16, fold(pc, 55), 0.55);
    bar += 1;
  }

  events.sort((a, b) => a.time - b.time);
  return {
    seed, bpm, groove: grooveId, grooveLabel: groove.label,
    keyName: `${NOTE_NAMES[tonic]} ${mode}`, mode, tonic,
    sections, lines, events, duration: bar * barSec,
  };
}

/** Index of the line being sung at `t` (the upcoming one before the first word), or -1. */
export function lineIndexAt(score: SongScore, t: number): number {
  let found = score.lines.length ? 0 : -1;
  for (let i = 0; i < score.lines.length; i++) {
    if (score.lines[i].start <= t + 0.05) found = i; else break;
  }
  return found;
}

const WEIGHT: Partial<Record<Instrument, number>> = { kick: 1, snare: 0.9, clap: 0.6, crash: 1, vox: 0.6, voxDouble: 0.5, pad: 0.25, saw: 0.25, piano: 0.25 };

/** `buckets` loudness-ish values (0..1) across the song — the player's waveform. */
export function energyProfile(score: SongScore, buckets: number): number[] {
  const out = new Array<number>(buckets).fill(0);
  if (!score.duration) return out;
  for (const e of score.events) {
    if (e.inst === 'vinyl' || e.inst === 'riser') continue;
    out[Math.min(buckets - 1, Math.floor((e.time / score.duration) * buckets))] += e.vel * (WEIGHT[e.inst] ?? 0.3);
  }
  const peak = Math.max(...out);
  return peak ? out.map((v) => v / peak) : out;
}

/**
 * The stretch worth posting: the song's biggest hook (or its biggest section when nothing is
 * called a hook), padded or trimmed by whole bars to land between `min` and `max` seconds.
 */
export function clipWindow(score: SongScore, min = 12, max = 30): { start: number; end: number; label: string } {
  const barSec = 240 / score.bpm;
  const sung = score.sections.filter((s) => s.kind !== 'intro' && s.kind !== 'outro');
  const hooks = sung.filter((s) => s.kind === 'hook');
  const pool = hooks.length ? hooks : sung.length ? sung : score.sections;
  if (!pool.length) return { start: 0, end: Math.min(score.duration, max), label: 'Song' };
  const power = (s: ScoreSection) =>
    score.events.reduce((n, e) => (e.time >= s.start && e.time < s.end ? n + e.vel * (WEIGHT[e.inst] ?? 0.3) : n), 0) / (s.end - s.start);
  const best = pool.reduce((a, b) => (power(b) > power(a) + 1e-9 ? b : a));
  let { start, end } = best;
  while (end - start < min && end + barSec <= score.duration + 1e-6) end += barSec;
  while (end - start < min && start - barSec >= -1e-6) start -= barSec;
  while (end - start > max && end - start > barSec * 2) end -= barSec * 2; // a lyric line is two bars
  return { start: Math.max(0, start), end: Math.min(score.duration, end), label: best.label };
}

/** m:ss for a number of seconds. */
export function clockTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Encode float channels as a 16-bit PCM WAV file. */
export function encodeWav(channels: Float32Array[], sampleRate: number): ArrayBuffer {
  const n = channels[0]?.length ?? 0;
  const ch = channels.length;
  const buf = new ArrayBuffer(44 + n * ch * 2);
  const v = new DataView(buf);
  const tag = (o: number, s: string) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * ch * 2, true);
  v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, n * ch * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) { v.setInt16(o, Math.round(clamp(channels[c][i], -1, 1) * 32767), true); o += 2; }
  }
  return buf;
}

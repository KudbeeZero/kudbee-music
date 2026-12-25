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
  | 'kick' | 'snare' | 'rim' | 'snap' | 'clap' | 'hat' | 'openhat' | 'shaker' | 'conga' | 'crash'
  | 'tomHi' | 'tomMid' | 'tomLow' | 'riser' | 'swell' | 'impact' | 'vinyl'
  | '808' | 'dist808' | 'analog' | 'ebass'
  | 'pad' | 'strings' | 'saw' | 'pluck' | 'lead' | 'piano' | 'epiano' | 'guitar' | 'power' | 'mute' | 'bell' | 'marimba'
  | 'vox' | 'voxDouble' | 'voxHarm';

/** How a sung syllable starts: a puff of air, a stop, a hum, or straight on the vowel. */
export type Onset = 'air' | 'stop' | 'hum';

export interface BandEvent {
  time: number;      // seconds from the top
  dur: number;       // seconds
  stem: Stem;
  inst: Instrument;
  vel: number;       // 0..1
  midi?: number;     // absent on unpitched hits
  glideTo?: number;  // midi pitch an 808 slides into
  vowel?: Vowel;     // shapes the guide voice
  onset?: Onset;     // how the syllable starts
  from?: number;     // midi pitch a sung note slides from, when it follows on without a breath
  pan?: number;      // -1 left .. 1 right; absent = the instrument's usual seat
  wide?: boolean;    // sung in the hook: doubled left and right
  take?: number;     // which performance of the note, so doubles and repeats differ
}

export interface ScoreWord { text: string; start: number; end: number; }
export interface ScoreLine { text: string; section: number; start: number; end: number; words: ScoreWord[]; }
export type SectionKind = 'intro' | 'verse' | 'pre' | 'hook' | 'bridge' | 'outro';
export interface ScoreSection { label: string; kind: SectionKind; start: number; end: number; bars: number; }

export type GrooveId =
  | 'trap' | 'drill' | 'boom-bap' | 'rnb' | 'soul' | 'synthwave' | 'house' | 'afro' | 'rock' | 'folk' | 'pop';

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
  arp?: Instrument;        // who plays the hook arpeggio
  bassist: Instrument;
  comp: Comp;              // how the chords are played
  riff: Instrument;        // who plays the song's tune when nobody is singing
  live: boolean;           // hands on real instruments: ghost notes, loose timing, tom fills
}

/** The chord player's part. Verses hold back so hooks have somewhere to go. */
type Comp = 'strum' | 'power' | 'rnb' | 'soul' | 'chops' | 'pop' | 'house' | 'afro' | 'dark' | 'neon';

// Digits are velocity 1–9; '.' is a rest.
const GROOVES: Record<GrooveId, Groove> = {
  trap: {
    label: 'Trap', kick: ['9.....7...8.....', '9..6......8...5.'], snare: ['........9.......', '........9.......'],
    clap: '........8.......', hat: '7.5.7.5.7.5.7.5.', openhat: '..............5.', bass: '9.....7...8.....', swing: 0, rolls: true,
    bassist: '808', comp: 'dark', riff: 'bell', live: false,
  },
  drill: {
    label: 'Drill', kick: ['9.....7.......6.', '9..7......8.....'], snare: ['........9.......', '......8.......9.'],
    hat: '7..5..6.7..5..6.', openhat: '..........4.....', perc: '......4.....5...', bass: '9.....7...8...6.', swing: 0, rolls: true,
    bassist: '808', comp: 'dark', riff: 'piano', live: false,
  },
  'boom-bap': {
    label: 'Boom-bap', kick: ['9......6..8.....', '9.5....6..8..5..'], snare: ['....9.......9...', '....9.......9..3'],
    hat: '7.5.7.5.7.5.7.5.', openhat: '..............4.', bass: '9......6..8.....', swing: 0.3,
    bassist: 'ebass', comp: 'chops', riff: 'epiano', live: true,
  },
  rnb: {
    label: 'Hip-hop R&B', kick: ['9......7.58.....', '9.7.......8..5..'], snare: ['....9.......9...', '....9.......9...'],
    clap: '....7.......7...', hat: '6.4.7.4.6.4.7.45', openhat: '..............4.', bass: '9......7..8.....', swing: 0.2, rolls: true,
    bassist: '808', comp: 'rnb', riff: 'bell', live: false,
  },
  soul: {
    label: 'Lo-fi soul', kick: ['8.........7.....', '8..5......7.....'], snare: ['....7.......7...', '....7.......7..3'],
    hat: '5.4.5.4.5.4.5.4.', perc: '...3......3.....', bass: '8.....5...7.....', swing: 0.34,
    bassist: 'ebass', comp: 'soul', riff: 'guitar', live: true,
  },
  synthwave: {
    label: 'Synthwave', kick: ['9...8...9...8...', '9...8...9...8.5.'], snare: ['....9.......9...', '....9.......9...'],
    hat: '4.6.4.6.4.6.4.6.', bass: '9.7.8.7.9.7.8.7.', swing: 0, offOctave: true, arp: 'pluck',
    bassist: 'analog', comp: 'neon', riff: 'lead', live: false,
  },
  house: {
    label: 'Four-on-the-floor', kick: ['9...9...9...9...', '9...9...9...9...'], snare: ['....5.......5...', '....5.......5...'],
    clap: '....8.......8...', hat: '3.5.3.5.3.5.3.5.', openhat: '..7...7...7...7.', perc: '3.343.343.343.34', bass: '..8...8...8..68.', swing: 0.08, arp: 'pluck',
    bassist: 'analog', comp: 'house', riff: 'lead', live: false,
  },
  afro: {
    label: 'Afro-latin bounce', kick: ['9...7...9...7...', '9...7...9...7...'], snare: ['...8..7....8..7.', '...8..7....8..7.'],
    hat: '5.4.5.4.5.4.5.4.', perc: '..5..45...5..4.4', bass: '9..6..7.8..6..7.', swing: 0.06, arp: 'marimba',
    bassist: 'ebass', comp: 'afro', riff: 'marimba', live: true,
  },
  rock: {
    label: 'Live rock', kick: ['9.....6.8.......', '9.....6.8.6.....'], snare: ['....9.......9...', '....9.......9...'],
    hat: '7.6.7.6.7.6.7.6.', bass: '9.7.8.7.9.7.8.7.', swing: 0,
    bassist: 'ebass', comp: 'power', riff: 'guitar', live: true,
  },
  folk: {
    label: 'Acoustic sway', kick: ['7.......6.......', '7.......6.4.....'], snare: ['....5.......5...', '....5.......5...'],
    hat: '................', perc: '4.234.234.234.23', bass: '8.......7.......', swing: 0.14,
    bassist: 'ebass', comp: 'strum', riff: 'guitar', live: true,
  },
  pop: {
    label: 'Pop', kick: ['9.......8.6.....', '9.....5.8.6.....'], snare: ['....8.......8...', '....8.......8...'],
    clap: '....8.......8...', hat: '6.4.6.4.6.4.6.4.', bass: '9.....6.8.6.....', swing: 0.04, arp: 'guitar',
    bassist: 'ebass', comp: 'pop', riff: 'bell', live: true,
  },
};

// Order matters: the most specific word in a genre string wins ("country-rap" is folk
// first, "soulful boom-bap" is boom-bap first, "synthwave gospel" is synthwave first).
const GENRE_RULES: [RegExp, GrooveId][] = [
  [/drill/, 'drill'],
  [/\btrap|808|melodic rap|cloud rap/, 'trap'],
  [/boom.?bap/, 'boom-bap'],
  [/hip.?hop[\s\/,&+-]*(r\s?&\s?b|rnb)|(r\s?&\s?b|rnb)[\s\/,&+-]*hip.?hop/, 'rnb'],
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

// R&B leans on two-fives and circles that never quite land.
const RNB_PROGRESSIONS = {
  minor: {
    main: [[0, 3, 0, 3], [5, 4, 0, 0], [3, 4, 0, 5], [5, 3, 0, 6]],
    lift: [[5, 4, 0, 3], [3, 4, 0, 0], [5, 6, 0, 3], [3, 6, 2, 5]],
    turn: [[3, 3, 4, 4], [5, 5, 3, 4]],
  },
  major: {
    main: [[3, 2, 1, 0], [1, 4, 0, 5], [0, 5, 1, 4], [3, 4, 2, 5]],
    lift: [[3, 2, 5, 0], [1, 2, 3, 4], [3, 4, 2, 5], [1, 4, 0, 0]],
    turn: [[1, 1, 4, 4], [5, 5, 1, 4]],
  },
} as const;

/** Major or minor. The stated mood outranks the theme; street genres stay minor unless
 *  the artist clearly asked for something bright. */
function modeFor(pkg: SongPackage, groove: GrooveId): 'major' | 'minor' {
  const mood = deriveEmotion({ ...pkg.inputs, theme: '' }).valence;
  const dark = groove === 'trap' || groove === 'drill' || groove === 'boom-bap' || groove === 'synthwave' || groove === 'rnb';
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

/** The vowel and opening consonant of each syllable: spelling-based, so approximate by design. */
function syllablesOf(word: string, count: number): { vowel: Vowel; onset?: Onset }[] {
  const parts = [...word.toLowerCase().replace(/[^a-z]/g, '').matchAll(/([^aeiouy]*)([aeiouy]+)/g)];
  const read = (g: string): Vowel => {
    if (/^(ee|ea|ie|y|i)/.test(g)) return 'i';
    if (/^(oo|u|ew)/.test(g)) return 'u';
    return g[0] as Vowel;
  };
  const start = (c: string): Onset | undefined =>
    /(s|f|h|z|x|ch|sh|th)[lrwmn]?$/.test(c) ? 'air' : /[tkpbdgcq][lrw]?$/.test(c) ? 'stop' : c ? 'hum' : undefined;
  return Array.from({ length: count }, (_, i) => {
    const p = parts[Math.min(i, parts.length - 1)];
    return p ? { vowel: read(p[2]), onset: start(i < parts.length ? p[1] : '') } : { vowel: 'a' };
  });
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

/** Sixteenth-note patter for a rapped line: it leans back off the one, then runs. */
function flowRhythm(n: number, line: number): number[] {
  const start = [0, 2, 1, 2][line % 4];
  for (const cell of [[2], [2, 1, 1], [1, 1, 2], [1]]) {
    const onsets: number[] = [];
    let at = start;
    for (let i = 0; i < n; i++) { onsets.push(at); at += cell[i % cell.length]; }
    if (at <= PHRASE_STEPS + 1) return onsets;
  }
  return Array.from({ length: n }, (_, i) => (i * PHRASE_STEPS) / n);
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
  const progs = (grooveId === 'rnb' ? RNB_PROGRESSIONS : PROGRESSIONS)[mode];
  const main = pick([...progs.main], rng);
  const lift = pick([...progs.lift], rng);
  const turn = pick([...progs.turn], rng);

  // The genre picks the players; the producer's sheet adds colour on top. (An acoustic song
  // whose sheet says "sliding 808" still gets a bass guitar.)
  const sheet = (production.instrumentation ?? []).join(' ').toLowerCase();
  const bassNote = (production.bass ?? '').toLowerCase();
  const bassInst: Instrument = groove.bassist === '808' && /distort/.test(bassNote) ? 'dist808' : groove.bassist;
  const glides = groove.bassist === '808';
  const hasStrings = grooveId !== 'rnb' && (/string|choir|pad|swell/.test(sheet) || grooveId === 'trap' || grooveId === 'pop');
  const hasBell = /bell/.test(sheet) && groove.riff !== 'bell';
  const hasVinyl = /vinyl/.test(sheet) && !['rock', 'house', 'synthwave'].includes(grooveId) || grooveId === 'soul';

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
  const chordSize = grooveId === 'soul' || grooveId === 'house' ? 4 : 3; // sevenths belong to these two
  /** What the right hand plays. An R&B keyboardist leaves the root to the bass and adds the
   *  ninth, unless that ninth would grind a half step above the root. */
  const handPcs = (degree: number): number[] => {
    if (grooveId !== 'rnb') return chordPcs(degree, chordSize);
    const [root, third, fifth, seventh, ninth] = chordPcs(degree, 5);
    return (ninth - root + 12) % 12 === 2 ? [third, fifth, seventh, ninth] : [root, third, fifth, seventh];
  };

  // Voice leading: each chord takes whichever inversion moves the fingers least, so the
  // harmony flows instead of jumping about.
  let hand: number[] = [];
  const voiceChord = (degree: number): number[] => {
    const pcs = handPcs(degree);
    let best: number[] = [], cost = Infinity;
    for (let floor = 53; floor <= 60; floor++) {
      const v = pcs.map((pc) => fold(pc, floor)).sort((x, y) => x - y);
      const move = v.reduce((n, m, i) => n + Math.abs(m - (hand[i] ?? m)), 0) + Math.abs(v[0] + v[v.length - 1] - 123) * 0.35;
      if (move < cost) { cost = move; best = v; }
    }
    hand = best;
    return best;
  };
  /** The scale note just below (or above) a pitch: how a bass player walks into the next chord. */
  const neighbour = (midi: number, dir: 1 | -1) => {
    let m = midi + dir;
    while (!(scale as readonly number[]).includes((m - tonic + 120) % 12)) m += dir;
    return m;
  };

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

  // The song's riff: the hook's own tune on an instrument, in a rhythm of its own. It opens the
  // song, answers the singer and fills the bridge, so the hook is familiar before it arrives.
  const riffSteps = pick([[0, 3, 6, 12, 16, 19, 22], [0, 4, 6, 10, 16, 20, 24], [0, 2, 6, 8, 14, 16, 22], [0, 6, 8, 12, 16, 22, 24]], makeRng(hashString(`${seed}:riff`)));
  const feel = makeRng(hashString(`${seed}:feel`)); // timing, ghost notes, fills: never the notes
  const hookCount = pkg.sections.filter((s) => sectionKind(s.label) === 'hook').length;

  let bar = 0;
  let verseNo = 0;
  let hookNo = 0;
  let lineBudget = MAX_LINES;

  const source = pkg.sections.map((s) => ({ label: s.label, lines: s.lines.map((l) => l.trim()).filter(Boolean) }));
  source.forEach((section, sIdx) => {
    const kind = sectionKind(section.label);
    if (kind === 'verse') verseNo += 1;
    if (kind === 'hook') hookNo += 1;
    const sung = section.lines.slice(0, lineBudget);
    lineBudget -= sung.length;
    if (section.lines.length && !sung.length) return; // past the cap
    const bars = Math.max(sung.length * BARS_PER_LINE, 4);
    const start = bar;
    const next = source[sIdx + 1];
    const intoHook = !!next && sectionKind(next.label) === 'hook';
    const prog = kind === 'hook' ? lift : kind === 'bridge' ? turn : main;
    const full = kind === 'hook';
    const biggest = full && hookNo > 1 && hookNo === hookCount;
    const early = kind === 'verse' && verseNo === 1;
    const drumsOn = kind === 'verse' || kind === 'hook' || kind === 'pre';
    const loud = full ? 1 : kind === 'pre' ? 0.85 : early ? 0.68 : kind === 'verse' ? 0.76 : 0.62;

    const mark = events.length;
    if (full) { hit(start, 0, 'crash', 0.75, 16); hit(start, 0, 'impact', groove.live ? 0.35 : 0.7, 16); }
    if (hasVinyl) events.push({ time: start * barSec, dur: bars * barSec, stem: 'keys', inst: 'vinyl', vel: 0.5 });

    for (let b = 0; b < bars; b++) {
      const at = start + b;
      const degree = prog[b % prog.length];
      const last = b === bars - 1;
      const dropOut = last && intoHook; // the half-bar of air that makes a hook land
      const fill = last && !dropOut && drumsOn;
      const cut = dropOut ? 8 : fill ? 12 : STEPS;

      // --- drums
      const loose = () => (groove.live ? feel() * 0.007 : feel() * 0.0015);
      const drum = (step: number, inst: Instrument, vel: number, extra: Partial<BandEvent> = {}) =>
        events.push({ time: timeOf(at, step) + loose() + (inst === 'snare' && groove.swing > 0.2 ? 0.008 : 0), dur: stepSec, stem: 'drums', inst, vel: clamp(vel, 0.02, 1), take: Math.floor(feel() * 3), ...extra });
      if (drumsOn) {
        const backbeat: Instrument = grooveId === 'rnb' && !full ? 'snap' : early && groove.live && grooveId !== 'rock' && grooveId !== 'boom-bap' || grooveId === 'afro' ? 'rim' : 'snare';
        for (let s = 0; s < cut; s++) {
          const human = (0.88 + feel() * 0.12) * (full ? 1 : early ? 0.74 : 0.82);
          const k = velAt(groove.kick[b % 2], s); if (k) drum(s, 'kick', k * human);
          const sn = velAt(groove.snare[b % 2], s);
          if (sn) drum(s, backbeat, sn * human);
          else if (groove.live && backbeat === 'snare' && s % 4 === 3 && feel() < 0.3) drum(s, 'snare', 0.13 + feel() * 0.08);
          if (sn && biggest && grooveId === 'afro') drum(s, 'snare', sn * 0.5);
          const h = velAt(groove.hat, s);
          if (h) {
            const roll = groove.rolls && (s === 6 || s === 14) && feel() < (full ? 0.5 : 0.25);
            const n = roll ? (feel() < 0.4 ? 6 : 4) : 1; // sixteenth triplets now and then
            for (let r = 0; r < n; r++) drum(s + (r * 2) / n, 'hat', h * human * (roll ? 0.5 + (r / n) * 0.45 : 1));
          }
          const p = groove.perc ? velAt(groove.perc, s) : 0;
          if (p) drum(s, grooveId === 'afro' ? 'conga' : grooveId === 'soul' || grooveId === 'drill' ? 'rim' : 'shaker', p * human * (early ? 0.7 : 1), grooveId === 'afro' ? { take: s % 3 === 2 ? 1 : 0, pan: s % 3 === 2 ? -0.4 : 0.4 } : {});
          if (full && grooveId !== 'house' && grooveId !== 'folk' && s % 2 === 0) drum(s, 'shaker', s % 4 === 2 ? 0.34 : 0.2);
          if (groove.openhat && (b % 2 === 1 || grooveId === 'house')) { const o = velAt(groove.openhat, s); if (o) drum(s, 'openhat', o * (full ? 1 : 0.6)); }
          if (grooveId === 'rock' && full && s % 4 === 0) drum(s, 'openhat', 0.6);
          if ((full || (kind === 'pre' && grooveId === 'house')) && groove.clap) { const c = velAt(groove.clap, s); if (c) drum(s, 'clap', c * 0.85); }
          if (grooveId === 'folk' && biggest && s % 8 === 4) drum(s, 'clap', 0.5);
        }
        if (b > 0 && b % 4 === 0 && full) drum(0, 'crash', 0.42, { pan: 0.45 });
        if (fill) {
          const shape = Math.floor(feel() * 3);
          if (groove.live) {
            const run: [number, Instrument][] = [
              [[12, 'snare'], [13, 'tomHi'], [14, 'tomMid'], [15, 'tomLow']],
              [[12, 'tomHi'], [12.5, 'tomHi'], [13, 'tomMid'], [14, 'tomLow'], [15, 'tomLow']],
              [[12, 'snare'], [13.5, 'snare'], [14, 'snare'], [15, 'tomLow']],
            ][shape] as [number, Instrument][];
            run.forEach(([s, inst], n) => drum(s, inst, (0.5 + n * 0.1) * (grooveId === 'folk' || grooveId === 'soul' ? 0.7 : 1)));
          } else {
            const steps = [[12, 13, 14, 15], [12, 13, 14, 14.5, 15, 15.5], [12, 13.5, 15]][shape];
            steps.forEach((s, n) => drum(s, shape === 2 ? 'clap' : 'snare', 0.35 + (n / steps.length) * 0.5));
          }
        }
        if (kind === 'pre' && b >= bars - 2) for (let s = 0; s < cut; s += last ? 1 : 2) drum(s, 'snare', 0.2 + ((b - bars + 2) * 16 + s) * 0.018);
      } else if (kind === 'intro' && b >= 2 && !dropOut) {
        for (let s = 0; s < STEPS; s += groove.live ? 4 : 2) drum(s, groove.live ? 'shaker' : 'hat', s % 4 ? 0.2 : 0.38);
      } else if (kind === 'bridge' && !dropOut) {
        for (let s = 0; s < STEPS; s += 2) drum(s, 'shaker', s % 4 === 2 ? 0.36 : 0.2);
        drum(0, 'kick', 0.5);
        if (b >= bars / 2) drum(8, 'rim', 0.5);
      }
      if (last && intoHook) {
        events.push({ time: at * barSec, dur: barSec, stem: 'drums', inst: 'riser', vel: groove.live ? 0.25 : 0.5 });
        events.push({ time: at * barSec, dur: barSec, stem: 'drums', inst: 'swell', vel: 0.55 });
      }

      // --- bass
      const root = fold(chordPcs(degree)[0], 31);
      const nextRoot = fold(chordPcs((b + 1 < bars ? prog : intoHook ? lift : main)[last ? 0 : (b + 1) % prog.length])[0], 31);
      if (drumsOn) {
        const onsets = Array.from({ length: STEPS }, (_, s) => s).filter((s) => velAt(groove.bass, s) > 0 && !(dropOut && s >= 8));
        const walks = groove.live && !dropOut && nextRoot !== root && grooveId !== 'rock' && !early;
        onsets.forEach((s, i) => {
          const end = onsets[i + 1] ?? (dropOut ? 8 : walks ? 14 : STEPS);
          const octave = groove.offOctave && i % 2 === 1 || full && grooveId === 'afro' && s === 6 ? 12 : 0;
          const slide = glides && i === onsets.length - 1 && b % 2 === 1 && nextRoot !== root;
          play('bass', bassInst, at, s, Math.max(1, end - s) * (groove.live ? 0.9 : 0.95), root + octave, velAt(groove.bass, s) * (0.4 + loud * 0.6), slide ? { glideTo: nextRoot } : {});
        });
        if (walks) play('bass', bassInst, at, 14, 1.8, neighbour(nextRoot, nextRoot > root ? -1 : 1), 0.6);
      } else if (!dropOut && (kind === 'bridge' || kind === 'outro' || b >= 2)) {
        play('bass', bassInst, at, 0, 15, root, 0.5);
      }

      // --- chords
      const chord = voiceChord(degree);
      const low = fold(chordPcs(degree)[0], 40);
      const stop = dropOut ? 8 : STEPS;
      const comp = (inst: Instrument, step: number, dur: number, vel: number, extra: Partial<BandEvent> = {}, notes = chord) => {
        if (step < stop) for (const m of notes) play('keys', inst, at, step, Math.min(dur, stop - step), m, clamp(vel * (0.94 + feel() * 0.06), 0.03, 1), extra);
      };
      /** Fingers cross the strings one after another; that is what makes it a guitar. */
      const strum = (step: number, dur: number, vel: number, up: boolean, pan: number, take: number) => {
        if (step >= stop) return;
        const strings = up ? [...chord].reverse() : [low, ...chord, chord[0] + 12];
        strings.forEach((m, n) => events.push({
          time: timeOf(at, step) + n * (up ? 0.007 : 0.011) + feel() * 0.003, dur: Math.min(dur, stop - step) * stepSec,
          stem: 'keys', inst: 'guitar', midi: m, vel: clamp(vel * (up ? 0.72 : 1) * (0.9 + feel() * 0.1), 0.03, 1), pan, take,
        }));
      };
      /** One note at a time, up and down the chord. */
      const pickOut = (inst: Instrument, every: number, vel: number, pan = 0.35) => {
        const ring = [low, chord[1], chord[2], chord[0] + 12, chord[2], chord[1], chord[2], chord[0] + 12];
        for (let s = 0, n = 0; s < stop; s += every, n++) {
          play('keys', inst, at, s, inst === 'guitar' ? every * 3 : every, ring[n % 8] + (inst === 'guitar' || n % 8 ? 0 : 12), clamp(vel * (n % 4 === 0 ? 1 : 0.78) * (0.9 + feel() * 0.1), 0.03, 1), { pan: inst === 'guitar' ? pan : n % 2 ? pan : -pan });
        }
      };

      switch (groove.comp) {
        case 'strum':
          if (full) {
            for (const [s, up] of [[0, false], [4, false], [6, true], [10, true], [12, false], [14, true]] as [number, boolean][]) {
              strum(s, 4, s % 8 === 4 ? 0.8 : 0.66, up, -0.55, 0);
              strum(s, 4, s % 8 === 4 ? 0.7 : 0.58, up, 0.55, 1);
            }
          } else {
            pickOut('guitar', 2, kind === 'intro' ? 0.5 : 0.56, early || kind === 'intro' ? -0.1 : -0.35);
            if (kind === 'verse' && !early) strum(0, 15, 0.34, false, 0.45, 1);
          }
          break;
        case 'power': {
          const deep = fold(chordPcs(degree)[0], 38);
          const sides = [[-0.8, 0], [0.8, 1]];
          if (full) for (const [pan, take] of sides) for (const [s, d] of [[0, 6], [6, 2], [8, 6], [14, 2]]) comp('power', s, d, s === 0 ? 0.85 : 0.72, { pan, take }, [deep]);
          else if (drumsOn) for (const [pan, take] of sides) for (let s = 0; s < stop; s += 2) comp('mute', s, 1.6, s % 8 === 0 ? 0.7 : 0.5, { pan, take }, [deep]);
          else pickOut('guitar', 2, 0.5, 0.2);
          if (full || kind === 'bridge') comp('strings', 0, 16, 0.34);
          break;
        }
        case 'rnb':
          // held chords that push just ahead of the beat, with air between them
          comp('epiano', 0, 6.5, 0.62 * loud);
          comp('epiano', 7, 3, 0.4 * loud);
          if (b % 2) comp('epiano', 11, 5, 0.46 * loud);
          if (full || kind === 'bridge' || kind === 'intro') comp('pad', 0, 16, 0.3);
          if (kind === 'verse' && !early) pickOut('guitar', 4, 0.3, -0.45);
          break;
        case 'soul':
          comp('epiano', 0, 6.5, 0.6 * loud);
          comp('epiano', 7, 2.5, 0.42 * loud);
          if (kind !== 'intro') comp('epiano', 10, 5.5, 0.5 * loud);
          break;
        case 'chops':
          comp('piano', 0, 5, 0.66 * loud);
          comp('piano', 6, 1.6, 0.44 * loud);
          comp('piano', b % 2 ? 11 : 10, 4, 0.55 * loud);
          break;
        case 'pop':
          if (full) for (const s of [0, 3, 6, 8, 11, 14]) comp('piano', s, 3, s % 8 === 0 ? 0.66 : 0.5);
          else for (const s of early || !drumsOn ? [0] : [0, 6, 8]) comp('piano', s, early || !drumsOn ? 15 : 5, 0.46);
          if (kind === 'verse') pickOut('guitar', 2, early ? 0.3 : 0.4, -0.45);
          break;
        case 'house':
          for (const s of full ? [0, 3, 6, 10, 13] : [2, 6, 10, 14]) comp('piano', s, 2, full ? 0.66 : 0.42);
          if (full) comp('saw', 0, 15.5, 0.42);
          break;
        case 'afro':
          for (const s of [0, 6, 12]) comp('epiano', s, 3, (s ? 0.44 : 0.56) * loud);
          break;
        case 'dark':
          comp('piano', 0, 9, 0.55 * loud);
          if (full) comp('piano', 10, 5, 0.42);
          else if (kind === 'verse' && !early) pickOut('piano', 4, 0.24);
          break;
        case 'neon':
          comp('pad', 0, 16, 0.5 * loud);
          if (full) comp('saw', 0, 15.5, 0.62);
          else if (kind === 'verse' && !early) for (let s = 0; s < stop; s += 4) comp('saw', s + 2, 1.4, 0.32);
          break;
      }
      if (hasStrings && groove.comp !== 'power' && (full || kind === 'bridge' || kind === 'intro' || kind === 'pre')) {
        comp('strings', 0, 16, full ? 0.42 : 0.34);
        if (biggest) comp('strings', 0, 16, 0.3, {}, [chord[chord.length - 1] + 12]);
      }
      if (groove.arp && (full || kind === 'bridge' || (kind === 'verse' && !early))) pickOut(groove.arp, groove.arp === 'marimba' ? 3 : 2, full ? 0.42 : 0.26);
      if (hasBell && (kind === 'intro' || full) && b % 2 === 0 && !dropOut) {
        play('keys', 'bell', at, 8, 6, chord[2] + 12, 0.35);
        play('keys', 'bell', at, 12, 4, chord[1] + 12, 0.3);
      }

      // --- the riff: where the singer isn't, and quietly under the biggest hook
      const empty = b >= sung.length * BARS_PER_LINE;
      if ((empty && !full || biggest) && !dropOut) {
        const tune = contourFor('hook', 'A');
        riffSteps.forEach((s, n) => {
          if (Math.floor(s / STEPS) !== b % 2) return;
          const strong = s % 8 === 0;
          let m = ladder[clamp(Math.floor(ladder.length / 2) + 1 + tune[n * 2], 0, ladder.length - 1)];
          if (strong) while (!chordPcs(degree).includes(m % 12)) m -= 1;
          const up = groove.riff === 'guitar' || groove.riff === 'epiano' ? 0 : 12;
          play('keys', groove.riff, at, s % STEPS, (riffSteps[n + 1] ?? 30) - s, m + up, biggest ? 0.3 : 0.55, { pan: -0.2 });
        });
      }
    }

    // Verses sit back so hooks can step forward; tension-builders keep their full swell.
    if (!full) for (const e of events.slice(mark)) if (e.inst !== 'riser' && e.inst !== 'swell') e.vel *= 0.84;

    // --- the guide voice: hip-hop R&B raps its verses and sings everything else
    const rapped = grooveId === 'rnb' && kind === 'verse';
    sung.forEach((text, li) => {
      const firstBar = start + li * BARS_PER_LINE;
      const words = text.split(/\s+/);
      const syllables = words.flatMap((w, wi) => {
        const n = clamp(syllableCount(w) || 1, 1, 8);
        return syllablesOf(w, n).map((s) => ({ wi, ...s }));
      });
      const slot = kind === 'hook' ? 'AABA'[li % 4] : 'ABAC'[li % 4];
      const contour = contourFor(kind, slot);
      const onsets = rapped ? flowRhythm(syllables.length, li) : phraseRhythm(syllables.length, hashString(`${seed}:${kind}:${slot}:r`));
      const center = Math.floor(ladder.length / 2) + (kind === 'hook' ? 1 : -1);
      const wordTimes: ScoreWord[] = words.map((w) => ({ text: w, start: -1, end: -1 }));

      let before: number | undefined; // the pitch still in the singer's throat
      syllables.forEach((syl, i) => {
        const step = onsets[i];
        const isLast = i === syllables.length - 1;
        const gap = isLast ? clamp(PHRASE_STEPS + 2 - step, 2, 8) : onsets[i + 1] - step;
        const len = rapped ? Math.min(gap, isLast ? 3 : 2) * 0.8 : gap; // rap is clipped, song is held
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
        if (rapped) {
          // a flow sits on one low note, steps up for the stress and drops to end the bar
          const home = fold(tonic, 55);
          const stress = step % 8 === 0 || syllables[i - 1]?.wi !== syl.wi && step % 4 === 2;
          midi = isLast ? (li % 2 ? home - 2 : home) : stress ? neighbour(home, 1) : home;
        }
        const vel = kind === 'hook' ? 0.8 : rapped ? (step % 4 === 0 ? 0.72 : 0.52) : 0.6;
        const at = firstBar + Math.floor(step / STEPS);
        const sing = (inst: Instrument, m: number, v: number, extra: Partial<BandEvent> = {}) =>
          play('voice', inst, at, step % STEPS, len * 0.94, m, v, { vowel: syl.vowel, onset: syl.onset, ...extra });
        sing('vox', midi, vel, { ...(before === undefined || rapped ? {} : { from: before }), ...(kind === 'hook' ? { wide: true } : {}) });
        before = midi;
        if (kind === 'hook') {
          sing('voxDouble', midi - 12, 0.4);
          if (hookNo > 1) { // harmony arrives with the second hook: the next chord note up
            const tones = chordPcs(prog[(li * BARS_PER_LINE + Math.floor(step / STEPS)) % prog.length]);
            let m = midi + 3;
            while (!tones.includes(m % 12)) m += 1;
            sing('voxHarm', m, 0.42, { pan: li % 2 ? 0.4 : -0.4 });
          }
        }
        const t0 = timeOf(at, step % STEPS);
        const word = wordTimes[syl.wi];
        if (word.start < 0) word.start = t0;
        word.end = t0 + len * stepSec;
      });
      // the ad-lib: the end of the hook line comes back from the side while the singer breathes
      if (grooveId === 'rnb' && kind === 'hook' && li % 2 === 1) {
        const tail = syllables.slice(-2);
        const home = chordPcs(prog[(li * BARS_PER_LINE + 1) % prog.length]);
        let m = fold(home[1], 67);
        tail.forEach((syl, n) => {
          play('voice', 'voxDouble', firstBar + 1, 13 + n * 1.5, 1.4, m, 0.5, { vowel: syl.vowel, onset: syl.onset, pan: li % 4 === 1 ? 0.6 : -0.6 });
          m = n ? m : neighbour(m, -1);
        });
      }
      lines.push({ text, section: sections.length, start: wordTimes[0].start, end: wordTimes[wordTimes.length - 1].end, words: wordTimes });
    });

    bar += bars;
    sections.push({ label: section.label, kind, start: start * barSec, end: bar * barSec, bars });
  });

  // Ring out on the home chord instead of stopping dead.
  if (sections.length) {
    hit(bar, 0, 'kick', 0.9); hit(bar, 0, 'crash', 0.7, 16);
    play('bass', bassInst, bar, 0, 14, fold(tonic, 31), 0.7);
    const ends: Record<Comp, Instrument> = { strum: 'guitar', power: 'power', soul: 'epiano', chops: 'piano', pop: 'piano', house: 'piano', afro: 'epiano', dark: 'piano', neon: 'pad', rnb: 'epiano' };
    const end = ends[groove.comp];
    if (end === 'power') for (const pan of [-0.8, 0.8]) play('keys', end, bar, 0, 16, fold(tonic, 38), 0.8, { pan, take: pan > 0 ? 1 : 0 });
    else voiceChord(0).forEach((m, n) => events.push({ time: bar * barSec + n * 0.018, dur: barSec, stem: 'keys', inst: end, midi: m, vel: 0.55 }));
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

const WEIGHT: Partial<Record<Instrument, number>> = {
  kick: 1, snare: 0.9, clap: 0.6, crash: 1, vox: 0.6, voxDouble: 0.4, voxHarm: 0.3, pad: 0.25, saw: 0.25, strings: 0.2,
  piano: 0.2, epiano: 0.2, guitar: 0.15, mute: 0.2, power: 0.6, shaker: 0.15,
};

/** `buckets` loudness-ish values (0..1) across the song — the player's waveform. */
export function energyProfile(score: SongScore, buckets: number): number[] {
  const out = new Array<number>(buckets).fill(0);
  if (!score.duration) return out;
  for (const e of score.events) {
    if (e.inst === 'vinyl' || e.inst === 'riser' || e.inst === 'swell') continue;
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

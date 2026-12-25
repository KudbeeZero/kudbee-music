// Swap a line — "same song, different words here". Given any line of a finished song, work out
// which lines rhyme together, and offer other hand-written couplets from the same story that
// would sit in the same place. Pure and seeded: the same song offers the same swaps.
import { hashString, makeRng, shuffle } from './text';
import { rhymeKey } from './lexicon';
import { lineSyllables, syllableFit } from './meter';
import { hasBanned } from './providers/songbookLyricsProvider';
import { endWord, linesRhyme } from './rhyme';
import { WORLDS, OCCASION_WORLDS, propsFor, worldFor, type Couplet, type Part } from './songbook';
import type { SongInputs, SongSection } from './types';

export interface SwapSpot {
  /** `hook` is the refrain (pick another hook instead); `solo` a line that rhymes with nothing. */
  kind: 'pair' | 'solo' | 'intro' | 'hook';
  section: number;
  /** Which lines of that section change together, in order. */
  lines: number[];
}

const same = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const sound = (line: string) => rhymeKey(endWord(line));
const isChorus = (s: SongSection) => /hook|chorus/i.test(s.label);
const PARTS: Part[] = ['setup', 'turn', 'bridge', 'chorus'];
const partFor = (s: SongSection): Part =>
  (isChorus(s) ? 'chorus' : /bridge/i.test(s.label) ? 'bridge' : /verse\s*[2-9]/i.test(s.label) ? 'turn' : 'setup');

const everyCouplet = (): Couplet[] =>
  [...Object.values(WORLDS), ...Object.values(OCCASION_WORLDS)].flatMap((w) => PARTS.flatMap((p) => w[p]));
let partners: Map<string, Set<string>> | null = null;
/** Songbook lines that were written as a pair. Built once, on first use. */
function writtenTogether(a: string, b: string): boolean {
  if (!partners) {
    partners = new Map();
    for (const c of everyCouplet()) {
      for (const [x, y] of [[same(c.a), same(c.b)], [same(c.b), same(c.a)]]) {
        partners.set(x, (partners.get(x) ?? new Set()).add(y));
      }
    }
  }
  return partners.get(same(a))?.has(same(b)) ?? false;
}

/** Which lines change together when someone taps this one? */
export function swapSpot(sections: SongSection[], section: number, line: number, hook?: string): SwapSpot | null {
  const s = sections[section];
  const text = s?.lines[line];
  if (!text?.trim()) return null;
  const at = (kind: SwapSpot['kind'], lines: number[]): SwapSpot => ({ kind, section, lines: lines.sort((x, y) => x - y) });
  // The refrain is whatever the chorus keeps coming back to.
  const refrain = (l: string) => isChorus(s) && ((!!hook && same(l) === same(hook)) || s.lines.filter((x) => same(x) === same(l)).length > 1);
  if (refrain(text)) return at('hook', [line]);
  if (/intro/i.test(s.label) && s.lines.length === 1) return at('intro', [line]);

  const free = s.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.trim() && !refrain(l));
  const near = [...free].filter(({ i }) => i !== line).sort((x, y) => Math.abs(x.i - line) - Math.abs(y.i - line) || y.i - x.i);
  const spokenFor = ({ l, i }: { l: string; i: number }) => free.some((o) => o.i !== i && o.i !== line && writtenTogether(o.l, l));
  const mate = near.find(({ l }) => writtenTogether(text, l))
    ?? near.find((o) => linesRhyme(text, o.l) && !spokenFor(o));
  return mate ? at('pair', [line, mate.i]) : at('solo', [line]);
}

export interface SwapOptions {
  bannedWords?: string[];
  /** Lines to keep away from: other songs in the vault, or options already turned down. */
  avoid?: string[];
  count?: number;
  seed?: number;
}

/** Other lines that would fit this spot, best first. Each option replaces `spot.lines` in order. */
export function swapOptions(sections: SongSection[], spot: SwapSpot, inputs: SongInputs, opts: SwapOptions = {}): string[][] {
  if (spot.kind === 'hook') return [];
  const { bannedWords = [], avoid = [], count = 3, seed = 0 } = opts;
  const s = sections[spot.section];
  const old = spot.lines.map((i) => s.lines[i]);
  const rng = makeRng(hashString([seed, spot.section, inputs.theme, ...old].join('|')));
  const banned = new Set(bannedWords);
  const sung = new Set(sections.flatMap((x) => x.lines).map(same));
  const stale = new Set(avoid.map(same));
  const allowed = (lines: string[]) => !lines.some((l) => sung.has(same(l))) && !hasBanned(lines.join(' '), banned);
  const story = worldFor(inputs.theme, inputs.references);
  const world = WORLDS[story ?? 'common'];
  const occasion = OCCASION_WORLDS[inputs.occasion ?? ''];

  if (spot.kind === 'intro') {
    const own = [...(occasion?.intro ?? []), ...world.intro];
    const lines = [...shuffle(own, rng), ...shuffle(WORLDS.common.intro.filter((l) => !own.includes(l)), rng)];
    return lines.filter((l) => allowed([l]) && !stale.has(same(l))).slice(0, count).map((l) => [l]);
  }

  // The rest of the section decides what sound is wanted: a verse on one rhyme has to stay on
  // it, and any other verse shouldn't fall onto a rhyme it already uses.
  const others = s.lines.filter((l, i) => !spot.lines.includes(i) && !(isChorus(s) && s.lines.indexOf(l) !== s.lines.lastIndexOf(l)));
  const taken = new Set(others.map(sound));
  const locked = taken.has(sound(old[old.length - 1])) ? sound(old[old.length - 1]) : null;
  const endings = new Set(others.map((l) => endWord(l)));
  const together = spot.lines.length === 2 && spot.lines[1] === spot.lines[0] + 1;
  const loose = inputs.rhymeTemp === 'loose';

  const part = partFor(s);
  const props = isChorus(s) || part === 'bridge' ? [] : propsFor(inputs.theme, story ?? '').flat();
  const tier = (cs: Couplet[]) => shuffle(cs, rng);
  const ranked = [
    ...tier([...(occasion?.[part] ?? []), ...props, ...(occasion && !story ? [] : world[part])]),
    ...tier(WORLDS.common[part]),
    // Holding one sound is hard, so anywhere in the story will do.
    ...(locked ? tier(PARTS.flatMap((p) => (p === part ? [] : [...world[p], ...WORLDS.common[p]]))) : []),
  ];

  const found: string[][] = [];
  for (const c of ranked) {
    if ((c.near && !loose) || (c.tied && !together)) continue;
    const tries = spot.lines.length === 2 ? [[c.a, c.b]] : locked ? [[c.b], [c.a]] : [[c.a]];
    for (const lines of tries) {
      const k = sound(lines[lines.length - 1]);
      if (locked ? k !== locked || lines.some((l) => endings.has(endWord(l))) : lines.some((l) => taken.has(sound(l)))) continue;
      if (!allowed(lines) || found.some((f) => f.some((l) => lines.includes(l)))) continue;
      found.push(lines);
    }
  }
  const target = inputs.deliveryPreferences?.syllableTarget;
  const fit = (ls: string[]) => (target ? ls.reduce((n, l) => n + syllableFit(lineSyllables(l), target), 0) : 0);
  const heard = (ls: string[]) => Number(ls.some((l) => stale.has(same(l))));
  return found.filter((ls) => !heard(ls)).sort((x, y) => fit(y) - fit(x)).slice(0, count);
}

/** Put new lines in. A chorus changes everywhere those lines are sung. */
export function applySwap(sections: SongSection[], spot: SwapSpot, lines: string[]): SongSection[] {
  const target = sections[spot.section];
  const old = spot.lines.map((i) => target.lines[i]);
  return sections.map((s, si) => {
    if (si === spot.section) return { ...s, lines: s.lines.map((l, i) => (spot.lines.includes(i) ? lines[spot.lines.indexOf(i)] : l)) };
    if (!isChorus(target) || !isChorus(s) || !old.every((l) => s.lines.includes(l))) return s;
    return { ...s, lines: s.lines.map((l) => (old.includes(l) ? lines[old.indexOf(l)] : l)) };
  });
}

// The songbook: brain/songbook.json, whole couplets written by hand and filed by the kind of
// story they belong to. A brief picks a "world" (losing someone, a new start, a night out...)
// and any "props" it names (a kitchen, a train, a winter), and the writer arranges those
// couplets into a song. Lines are never assembled from loose words, so they always scan.
import book from '../../brain/songbook.json';
import { rhymeKey } from './lexicon';
import { endWord } from './rhyme';

export interface Couplet {
  a: string;
  b: string;
  /** Line b only makes sense straight after line a. */
  tied: boolean;
  /** A near-rhyme, for the loose rhyme setting. */
  near: boolean;
  /** How the pair rhymes. */
  sound: string;
}

export type Part = 'setup' | 'turn' | 'bridge' | 'chorus';
export interface World extends Record<Part, Couplet[]> { intro: string[]; hooks: string[] }

export function parseCouplet(raw: string): Couplet {
  const near = raw.startsWith('~');
  const [a, rest = ''] = raw.slice(near ? 1 : 0).split(' / ');
  const tied = rest.startsWith('+');
  const b = tied ? rest.slice(1) : rest;
  return { a, b, tied, near, sound: rhymeKey(endWord(b)) };
}

type RawWorld = Record<Part | 'hooks', string[]> & { intro?: string[]; match?: string[] };
const load = (w: RawWorld): World => ({
  intro: w.intro ?? [], hooks: w.hooks,
  setup: w.setup.map(parseCouplet), turn: w.turn.map(parseCouplet),
  bridge: w.bridge.map(parseCouplet), chorus: w.chorus.map(parseCouplet),
});
const mapValues = (o: Record<string, RawWorld>) =>
  Object.fromEntries(Object.entries(o).map(([k, w]) => [k, load(w)])) as Record<string, World>;

export const WORLDS = mapValues(book.worlds as unknown as Record<string, RawWorld>);
export const OCCASION_WORLDS = mapValues(book.occasions as unknown as Record<string, RawWorld>);
export const THREADS = {
  setup: book.threads.setup.map(parseCouplet),
  turn: book.threads.turn.map(parseCouplet),
};
const PROPS = (book.props as { match: string[]; not?: string[]; lines: string[] }[])
  .map((p) => ({ match: p.match, not: p.not ?? [], lines: p.lines.map(parseCouplet) }));
const SIGNALS = Object.entries(book.worlds).map(([id, w]) => ({ id, match: w.match as string[] }));

/** Free text as space-padded plain words, so a whole-word search is a substring search. */
const plain = (s: string) =>
  ` ${s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/'s\b/g, '').replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;

/** Where a match term appears ('danc*' is a prefix, '?love' a weak hint), or -1. */
function find(hay: string, term: string): number {
  const t = plain(term.replace(/^\?/, '')).trimEnd();
  return hay.indexOf(term.endsWith('*') ? t : `${t} `);
}

/** Which story is this? Null when nothing in the brief says. */
export function worldFor(theme: string, references = ''): string | null {
  const score = (text: string) => {
    const hay = plain(text);
    return SIGNALS.map(({ match }) => match.reduce(
      (n, term) => n + (find(hay, term) < 0 ? 0 : term.startsWith('?') ? 1 : term.includes(' ') ? 5 : 3), 0,
    ));
  };
  // References describe a feel, so they only decide when the theme itself says nothing.
  for (const text of [theme, references]) {
    const s = score(text);
    const best = Math.max(...s);
    if (best > 0) return SIGNALS[s.indexOf(best)].id;
  }
  return null;
}

/** Couplets for the things a theme names, in the order it names them. A prop can sit out a
 *  story it would jar with (nobody wants the wedding verse in a breakup). */
export function propsFor(theme: string, world = ''): Couplet[][] {
  const hay = plain(theme);
  return PROPS
    .filter((p) => !p.not.includes(world))
    .map((p) => ({ at: Math.min(...p.match.map((t) => find(hay, t)).map((i) => (i < 0 ? Infinity : i))), lines: p.lines }))
    .filter((p) => p.at < Infinity)
    .sort((x, y) => x.at - y.at)
    .map((p) => p.lines);
}

/** Is this one of the songbook's lines for the story (or the things) this theme is about? */
export function isAbout(line: string, theme: string): boolean {
  const story = worldFor(theme);
  const w = story ? WORLDS[story] : undefined;
  const filed = [...(w ? [...w.setup, ...w.turn, ...w.bridge, ...w.chorus] : []), ...propsFor(theme, story ?? '').flat()];
  return filed.some((c) => c.a === line || c.b === line);
}

// The free local writer. Reads the brief (briefReader), finds the story it tells and the
// things it names (songbook), then arranges hand-written couplets into a song: a scene, a
// turn, a moment of reflection, and a chorus built on the visitor's own words. No network,
// no dependency, and the same brief + seed always gives the same song.
import type { LyricsProvider } from './providerTypes';
import type { SongInputs, HookOption, SongSection, RhymeSchemeId } from '../types';
import { makeRng, hashString, pick, shuffle } from '../text';
import { findOccasionPack } from '../occasionPacks';
import { DEFAULT_BANNED_WORDS } from '../bannedWords';
import { MEMORY } from '../memory';
import { isClear } from '../safety';
import { lineSyllables, syllableFit } from '../meter';
import { rhymeKey } from '../lexicon';
import { endWord } from '../rhyme';
import { clean, readPhrases, readThings, cutBefore, isPersonWord, type Phrase } from '../briefReader';
import {
  WORLDS, OCCASION_WORLDS, THREADS, worldFor, propsFor, type Couplet, type Part, type World,
} from '../songbook';

const seedOf = (i: SongInputs, salt: string, seed: number) =>
  hashString([i.title, i.theme, i.mood, i.genre, i.voice, i.occasion ?? '', salt].join('|')) ^ (seed >>> 0);
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const flat = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim()} `;

export function hasBanned(text: string, banned: Set<string>): boolean {
  const t = flat(text);
  for (const b of banned) {
    const w = flat(b).trim();
    if (w && (t.includes(` ${w} `) || t.includes(` ${w}'s `))) return true;
  }
  return false;
}

/** The stock cliché list shouldn't veto someone's own subject ("a house on fire"). Words they
 *  chose to avoid still do. */
function bannedInTheirWords(inputs: SongInputs, banned: Set<string>): Set<string> {
  const chosen = new Set([...(inputs.doNotUse ?? []), ...(MEMORY.exclusions?.words ?? [])].map((w) => w.toLowerCase().trim()));
  const stock = new Set(DEFAULT_BANNED_WORDS);
  return new Set([...banned].filter((w) => chosen.has(w) || !stock.has(w)));
}

// ---- hooks ------------------------------------------------------------------
const BRIGHT = new Set(['newlove', 'newstart', 'comeup', 'party', 'self', 'friends', 'child', 'devotion', 'family', 'work']);
const LONG_HAUL = new Set(['grief', 'hardtimes', 'road', 'work', 'distance', 'heartbreak', 'inner', 'pet']);

/** Every grammatical way to sing one phrase, given the story it belongs to. */
export function hooksFrom({ shape, text }: Phrase, world: string): string[] {
  const bright = BRIGHT.has(world);
  // A long phrase is a line already; anything stuck on the front makes it a mouthful.
  const long = lineSyllables(text) > 11;
  switch (shape) {
    case 'doing': {
      const plain = /^(not|never|finally|still|always|\w+ly|just)\b/.test(text);
      const stative = /^(having|knowing|needing|wanting|owning)\b/.test(text);
      return [
        ...(stative ? [] : [`I'm ${text}`]), text, ...(long ? [] : [`Here I am, ${text}`]),
        ...(LONG_HAUL.has(world) && !plain && !long ? [`Still ${text}`] : []),
        ...(bright && !stative && !long ? [`Look at me, ${text}`] : []),
      ];
    }
    case 'we-doing': return [`We're ${text}`, text, ...(long ? [] : [`Here we are, ${text}`])];
    case 'you-doing': return [`You're ${text}`, `Now you're ${text}`, ...(bright || world === 'letgo' ? [`Look at you, ${text}`] : [])];
    case 'did': return [`I ${text}`, `Somehow I ${text}`, ...(bright ? [`Look, I ${text}`] : [])];
    case 'says': return [text, ...(/^you were \w+ing\b/.test(text) && !long ? [`I still see you ${text.slice(9)}`] : []), ...(world !== 'grief' && !long && /^(I|we|nobody|everybody|the)\b/.test(text) ? [`I swear ${text}`] : [])];
    case 'feeling': return [`I'm ${text}`, text, ...(/^an? /.test(text) ? [] : [`Still ${text}`])];
    case 'when': return [text, `Call me ${text}`];
    case 'how': return [text, `Nobody tells you ${text}`];
    case 'place': return [`Meet me ${text}`, text];
    case 'to': return [text.startsWith('for ') ? `This one's ${text}` : `This one goes ${text}`];
    case 'order': return [text];
    case 'person': return [`This one's for ${text}`];
    default: {
      const words = text.split(' ');
      const [head] = words;
      if (/^(you|me|us)$/.test(head)) return [text, `Always ${text}`];
      const the = head === 'the';
      const single = words.length === 1;
      const mine = /^(my|our)$/.test(head);
      return [
        ...(words.length >= 2 ? [text] : []),
        ...(the || single || / and /.test(text) ? [`Nobody tells you about ${text}`] : []),
        ...(the || single || mine || /^(an?|everything)$/.test(head) ? [`I still think about ${text}`] : []),
        ...(world === 'hometown' && (the || mine) ? [`Take me back to ${text}`] : []),
        ...(bright && !long && (the || single || mine || /s$/.test(text) || /^\p{Lu}/u.test(text)) ? [`Here's to ${text}`] : []),
      ];
    }
  }
}

// ---- verses -----------------------------------------------------------------
/** Lines per rhyme scheme: letters name rhyming pairs, '.' is a line that rhymes with nothing. */
const SCHEMES: Record<RhymeSchemeId, string> = {
  AABB: 'aabb', ABAB: 'abab', ABBA: 'abba', AAAA: 'aaaa', XAXA: '.a.a', AABA: 'aa.a', AXAX: 'a.a.',
};
const syllables = (c: Couplet) => (lineSyllables(c.a) + lineSyllables(c.b)) / 2;
const closest = (cs: Couplet[], to: Couplet): Couplet | undefined =>
  // A verse sings better when its lines run to a similar length.
  cs.slice(0, 4).sort((x, y) => Math.abs(syllables(x) - syllables(to)) - Math.abs(syllables(y) - syllables(to)))[0];

/**
 * Four lines in the asked-for scheme. `first` and `second` are what should open and close the
 * verse; `rest` is everything else that would do, and `wide` a last resort for schemes that
 * need four lines on one sound. Couplets used are added to `used`.
 */
function verse(scheme: RhymeSchemeId, first: Couplet[], second: Couplet[], rest: Couplet[], wide: Couplet[], used: Set<Couplet>): string[] {
  const layout = SCHEMES[scheme];
  const take = (...cs: Couplet[]) => cs.forEach((c) => used.add(c));
  const fresh = (cs: Couplet[], loose: boolean) => cs.filter((c) => !used.has(c) && (loose || !c.tied));
  const together = scheme === 'AABB';
  const openers = fresh([...first, ...rest], together);
  const others = fresh([...second, ...rest], together);
  const ends = (c: Couplet) => [endWord(c.a), endWord(c.b)];

  if (scheme === 'AAAA' || scheme === 'AABA') {
    const more = fresh(wide, together);
    for (const c of [...openers, ...more]) {
      const mate = [...others, ...more].find((d) => d !== c && d.sound === c.sound && !d.near && !c.near && !ends(d).some((w) => ends(c).includes(w)));
      if (!mate) continue;
      if (scheme === 'AAAA') { take(c, mate); return [c.a, c.b, mate.a, mate.b]; }
      const turn = others.find((d) => d !== c && d !== mate && rhymeKey(endWord(d.a)) !== c.sound);
      if (!turn) continue;
      take(c, mate, turn);
      return [c.a, c.b, turn.a, mate.b];
    }
  }
  const a = openers[0];
  if (!a) return [];
  if (layout.includes('.')) {
    const free: Couplet[] = [];
    for (const d of others) {
      const k = rhymeKey(endWord(d.a));
      if (d !== a && k !== rhymeKey(endWord(a.a)) && k !== a.sound && !free.some((f) => rhymeKey(endWord(f.a)) === k)) free.push(d);
      if (free.length === 2) break;
    }
    if (free.length === 2) {
      take(a, ...free);
      return scheme === 'XAXA' ? [free[0].a, a.a, free[1].a, a.b] : [a.a, free[0].a, a.b, free[1].a];
    }
  }
  const differs = others.filter((d) => d !== a && d.sound !== a.sound);
  // The things a brief names keep their place; anything else is matched for length.
  const b = differs.find((d) => second.includes(d)) ?? closest(differs, a);
  take(a, ...(b ? [b] : []));
  if (!b) return [a.a, a.b];
  if (scheme === 'ABAB') return [a.a, b.a, a.b, b.b];
  if (scheme === 'ABBA') return [a.a, b.a, b.b, a.b];
  return [a.a, a.b, b.a, b.b];
}

/** One rhymed pair, preferring what hasn't been sung yet. */
function couplet(pool: Couplet[], used: Set<Couplet>): string[] {
  const c = pool.find((x) => !used.has(x)) ?? pool[0];
  if (!c) return [];
  used.add(c);
  return [c.a, c.b];
}

/** Who it's for, said the way a person would say it. */
export function dedication(inputs: SongInputs): string | null {
  const first = (inputs.audience ?? '').split(/[,;.!?()\n]/)[0].replace(/[^\p{L}\p{N}'& -]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const who = first.length > 48 ? '' : first;
  const pack = findOccasionPack(inputs.occasion);
  if (pack) {
    if (!who) return upper(pack.dedicationFrame.replace(/^\{who\},\s*|,\s*\{who\}$/g, ''));
    return upper(pack.dedicationFrame.replace('{who}', who.replace(/^the /i, '')));
  }
  if (!who) return null;
  if (/^(myself|yourself|me)$/i.test(who)) return `Note to ${/^me$/i.test(who) ? 'myself' : who.toLowerCase()}`;
  const words = who.split(' ');
  const name = words.length === 1 && (isPersonWord(who) || /^\p{Lu}/u.test(who));
  return name ? `${upper(who)}, this one's for you` : `This one's for ${/^(The|My|Our|Everyone|All|People|Anyone)\b/.test(who) ? who.charAt(0).toLowerCase() + who.slice(1) : who}`;
}

const storyOf = (inputs: SongInputs) => worldFor(inputs.theme, inputs.references);

export const songbookLyricsProvider: LyricsProvider = {
  id: 'mock-lyrics',
  live: false,

  async generateHooks(inputs, count, seed = 0, bannedWords = []) {
    const banned = new Set(bannedWords.map((w) => w.toLowerCase().trim()).filter(Boolean));
    const theirs = bannedInTheirWords(inputs, banned);
    const rng = makeRng(seedOf(inputs, 'hooks', seed));
    const world = storyOf(inputs) ?? 'common';
    const clash = (w: string) => hasBanned(w, theirs);
    const own = readPhrases(inputs.theme)
      .slice(0, 3)
      .map((p) => (clash(p.text) ? cutBefore(p, clash) : p))
      .filter((p): p is Phrase => !!p)
      .flatMap((p, i) => shuffle(hooksFrom(p, world), rng).map((text) => ({ text: upper(text), rank: i })))
      .filter((h) => !hasBanned(h.text, theirs) && isClear(h.text) && h.text.split(' ').length <= 12);
    // Their words lead. The songbook's own hooks fill the board so there's always a choice.
    const book = [...(OCCASION_WORLDS[inputs.occasion ?? '']?.hooks ?? []), ...shuffle(WORLDS[world].hooks, rng)]
      .filter((t) => !hasBanned(t, banned));
    const spare = WORLDS.common.hooks.filter((t) => !hasBanned(t, banned));
    const board: { text: string; rank: number }[] = [];
    const add = (h: { text: string; rank: number }) => {
      if (board.length < count && !board.some((x) => x.text.toLowerCase() === h.text.toLowerCase())) board.push(h);
    };
    own.slice(0, Math.max(1, count - 2)).forEach(add);
    [...book, ...spare, ...WORLDS.common.hooks].forEach((text) => add({ text, rank: 3 }));

    return board.map(({ text, rank }): HookOption => ({
      text,
      angle: rank < 3 ? pick(['your words, straight', 'your line, sung plain', 'the brief, out loud'], rng)
        : pick(['the line underneath it', 'what you’d say after', 'the quiet version'], rng),
      cadence: pick(['half-time, laid back', 'bouncy triplets', 'on-beat and punchy', 'floating melodic'], rng),
      score: Math.round((rank < 3 ? 88 - rank * 6 : 66) + (text.split(' ').length <= 8 ? 4 : 0) + rng() * 6),
    }));
  },

  async generateSections(inputs, hook, seed = 0, bannedWords = [], usedLines = []) {
    const banned = new Set(bannedWords.map((w) => w.toLowerCase().trim()).filter(Boolean));
    const theirs = bannedInTheirWords(inputs, banned);
    const rng = makeRng(seedOf(inputs, 'verse', seed));
    const scheme: RhymeSchemeId = inputs.rhymeScheme ?? 'AABB';
    const loose = inputs.rhymeTemp === 'loose';
    const target = inputs.deliveryPreferences?.syllableTarget;
    const heard = new Set(usedLines.map(flat));
    const stale = (c: Couplet) => Number(heard.has(flat(c.a)) || heard.has(flat(c.b)));

    const occasion: World | undefined = OCCASION_WORLDS[inputs.occasion ?? ''];
    const story = storyOf(inputs);
    const world = WORLDS[story ?? 'common'];

    /** Shuffled, allowed, and in the order this brief wants them. */
    const ready = (cs: Couplet[], own = banned): Couplet[] => {
      const ok = shuffle(cs.filter((c) => (loose || !c.near) && !hasBanned(`${c.a} ${c.b}`, own)), rng);
      if (loose) ok.sort((x, y) => Number(y.near) - Number(x.near));
      if (target) ok.sort((x, y) => syllableFit(syllables(y), target) - syllableFit(syllables(x), target));
      if (heard.size) ok.sort((x, y) => stale(x) - stale(y));
      return ok;
    };
    const pool = (part: Part): Couplet[] => [
      ...(occasion ? ready(occasion[part]) : []),
      ...(occasion && !story ? [] : ready(world[part])),
      ...ready(WORLDS.common[part]),
    ].sort((x, y) => stale(x) - stale(y));
    const named = propsFor(clean(inputs.theme), story ?? '').map((cs) => ready(cs).filter((c) => !stale(c))).filter((cs) => cs.length);
    const things = readThings(inputs.theme).filter((t) => !hasBanned(t, theirs) && !/([^s]s|^\w+ same .*)$/.test(t));
    // No story we know: at least sing about the thing they named.
    const thread = (part: 'setup' | 'turn'): Couplet[] => (story || occasion || named.length || !things.length ? []
      : ready(THREADS[part]).slice(0, 1).map((c) => ({ ...c, a: c.a.replace('{np}', things[0]), b: c.b.replace('{np}', things[0]) })));

    const used = new Set<Couplet>();
    const setup = pool('setup');
    const turn = pool('turn');
    const answers = pool('chorus');
    const bridges = pool('bridge');
    const wide = [...setup, ...turn, ...answers, ...bridges];
    const scene = named[0] ?? thread('setup');
    const v1 = occasion
      ? verse(scheme, setup, scene, setup, wide, used)
      : verse(scheme, scene, setup, setup, wide, used);
    const later = named[1] ?? (named.length ? named[0].filter((c) => !used.has(c)) : thread('turn'));
    const v2 = verse(scheme, turn, later, turn, wide, used);
    const bridge = couplet(bridges, used);
    const answered = (): string[] => {
      const [a, b] = couplet(answers, used);
      return a ? [hook.text, a, hook.text, b] : [hook.text, hook.text];
    };
    const chorus = answered();
    // The last chorus keeps the hook and answers it differently: same question, further along.
    const lastChorus = answered();

    const intro = dedication(inputs) ?? pick(world.intro.filter((l) => !hasBanned(l, banned)).concat(world.intro.length ? [] : ['Listen']), rng) ?? 'Listen';
    const H = 'Hook';
    const V1: SongSection = { label: 'Verse 1', lines: v1 };
    const V2: SongSection = { label: 'Verse 2', lines: v2 };
    const B: SongSection = { label: 'Bridge', lines: bridge };
    const I: SongSection = { label: 'Intro', lines: [intro] };
    const arrange = (parts: (SongSection | typeof H)[]): SongSection[] => {
      const last = parts.lastIndexOf(H);
      const many = parts.indexOf(H) !== last;
      return parts.map((p, i) => (p === H ? { label: H, lines: [...(many && i === last ? lastChorus : chorus)] } : p as SongSection));
    };

    switch (inputs.structure) {
      case 'short-form': {
        const one = couplet([...(occasion ? setup : [...scene, ...setup])], new Set());
        return arrange([H, { label: 'Verse 1', lines: one }]);
      }
      case 'radio-edit': return arrange([I, H, V1, H, V2, H]);
      case 'verse-first': return arrange([V1, H, V2, H]);
      case 'full-song': return arrange([I, H, V1, H, V2, B, H, H]);
      default: return arrange([I, H, V1, H, V2, B, H]);
    }
  },
};

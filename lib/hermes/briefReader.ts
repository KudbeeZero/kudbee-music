// Reads the one thing a visitor actually types. "quitting my job to open a bakery" is already
// a good hook, as long as the grammar around it is right, so this works out what SHAPE the
// words are (something they're doing, something that happened, a thing) and how to sing them.
// Small word lists and rules, no model: when it isn't sure, it says so and the writer falls
// back to its own lines instead of guessing.
import { lineSyllables } from './meter';

export type Shape =
  | 'doing'      // driving home after the funeral      → I'm driving home after the funeral
  | 'we-doing'   // growing old together               → We're growing old together
  | 'you-doing'  // my daughter leaving for college     → You're leaving for college
  | 'did'        // made it out the struggle            → I made it out the struggle
  | 'says'       // nobody believed in me               → as it is
  | 'feeling'    // broke but happy                     → I'm broke but happy
  | 'when'       // when the lights go out
  | 'how'        // how it feels to be alone
  | 'place'      // in the rain                         → Meet me in the rain
  | 'to'         // for my younger self
  | 'order'      // don't give up
  | 'person'     // my best friend
  | 'thing';     // the long road home

export interface Phrase { shape: Shape; text: string }

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean));
const DET = set('the a an my our your his her their this that these those');
const SUBJECT = set("i i'm i've i'll i'd we we're we've we'll you you're you've he he's she she's they they're it it's there's that's nobody everybody somebody someone everyone no-one im ive");
const PREP = set('in on at by under after before behind beside down outside inside between beyond through during without against with from over across around near');
const PLACE = set('in on at by under after before behind down outside inside between');
const RELATIVE = set('that who which where');
const BREAK = set('while that who which where because when until till and but so to for with after before in on at of from into through without about like as by over under than if across out around');
const DANGLING = new Set([...BREAK, ...DET, ...set('up down away back just very really not no is was are were be been be')]);
const NOT_GERUND = set('king ring thing spring string nothing something everything anything evening morning wing during being sting bling ceiling wedding darling sibling lightning');
const STATIVE = set('having knowing needing wanting being owning');
const ADVERB = set('finally still always slowly secretly just barely nearly almost quietly never');
const PAST = set('made lost found left got came grew fell met lived went took gave told said thought knew kept built broke stood ran sang won wrote drove slept spent sold bought taught fought felt held heard had was were woke threw drank chose began forgot raised died passed cheated worked loved moved called walked stayed saved survived tried started changed promised quit');
const ADJ = set('broke alone lost young tired lonely happy sad scared free proud sober drunk home-sick homesick stuck awake afraid sorry grateful ready numb angry hopeful restless in-love heartbroken broken rich poor hungry homeless jealous');
const VERB = set("don't never let let's stay hold keep give take come go run wait dance stand fight remember forget believe trust leave turn stop start call bring show tell pray breathe rise climb live love-me");
const FINITE = set("is isn't was wasn't are aren't were weren't will won't can can't could couldn't would wouldn't has hasn't have had did didn't do don't does doesn't never always keeps sleeps burns falls hurts goes comes says makes takes gives feels knows calls breaks turns pulls ain't");
const PERSON = set('mother mom mama momma mum father dad daddy papa pops daughter son kid kids child children baby boy girl brother sister brothers sisters twin cousin grandma grandmother grandpa grandfather nana granny abuela abuelo wife husband girlfriend boyfriend partner friend friends ex man woman love aunt uncle family crew boys girls people parents');
const VAGUE = set('way one same most best first last other lot little bit kind thing things fact time day place end song part people someone hard world future light lights');
const CALENDAR = set('monday tuesday wednesday thursday friday saturday sunday january february april june july august september october november december christmas');
const DEATH = set('died passed dead');

const lower = (w: string) => w.toLowerCase();
const isGerund = (w = '') => /^[a-z]{2,}ing$/i.test(w) && !NOT_GERUND.has(lower(w));
const isPast = (w = '') => PAST.has(lower(w)) || /^[a-z]{3,}ed$/i.test(w);
export const isPersonWord = (w = '') => PERSON.has(lower(w).replace(/'s$/, ''));

/** Long briefs are cut where a singer would breathe; null when there is no clean place. */
function fit(words: string[], max = 9, syllables = 15): string[] | null {
  const ok = (w: string[]) => w.length <= max && lineSyllables(w.join(' ')) <= syllables;
  if (ok(words)) return words;
  for (let n = Math.min(words.length - 1, max); n >= 2; n--) {
    const next = lower(words[n]);
    if (BREAK.has(next) && !RELATIVE.has(next) && !DANGLING.has(lower(words[n - 1])) && ok(words.slice(0, n))) {
      return words.slice(0, n);
    }
  }
  return null;
}

/** The part of a phrase before `stop`, cut at a breath: for phrases with a word we can't sing. */
export function cutBefore(p: Phrase, bad: (word: string) => boolean): Phrase | null {
  const words = p.text.split(' ');
  const stop = words.findIndex(bad);
  for (let n = stop; n >= 2; n--) {
    if (BREAK.has(lower(words[n])) && !DANGLING.has(lower(words[n - 1]))) return { ...p, text: words.slice(0, n).join(' ') };
  }
  return null;
}

/** People write briefs about themselves as "you": "the town that raised you". */
function firstPerson(words: string[]): string[] {
  const rel = words.findIndex((w) => /^(that|who)$/i.test(w));
  return words.map((w, i) => {
    const l = lower(w);
    if (l === 'yourself') return 'myself';
    if (l === 'your' && lower(words[i + 1] ?? '') === 'own') return 'my';
    if (rel >= 0 && i > rel) return l === 'you' ? 'me' : l === 'your' ? 'my' : w;
    return w;
  });
}

/** "worked two jobs to feed her kids" → said to the person instead of about them. */
const secondPerson = (words: string[]) => words.map((w) => {
  const l = lower(w);
  if (l === 'her' || l === 'his') return 'your';
  if (l === 'he' || l === 'she' || l === 'him') return 'you';
  if (l === 'herself' || l === 'himself') return 'yourself';
  return l === 'was' ? 'were' : w;
});

const tidyWord = (w: string) => {
  const l = lower(w);
  if (l === 'i') return 'I';
  if (/^i'(m|ve|ll|d)$/.test(l)) return 'I' + l.slice(1);
  // The calendar is always capitalised, however fast someone typed.
  if (CALENDAR.has(l)) return w.charAt(0).toUpperCase() + w.slice(1);
  return { im: "I'm", ive: "I've", dont: "don't", cant: "can't", wont: "won't", didnt: "didn't", aint: "ain't" }[l] ?? w;
};

function readSegment(raw: string): Phrase | null {
  let words = raw.split(' ').filter(Boolean).map(tidyWord);
  while (words.length > 1 && /^(and|but|so|then|also|maybe|about|like)$/i.test(words[0])) words = words.slice(1);
  if (!words.length || words.some((w) => w.length > 20)) return null;
  // sentence case is the user's; mid-line it reads as a mistake, unless it's a name
  const first = lower(words[0]);
  if (words[0] !== 'I' && !/^I'/.test(words[0])
    && (words.length === 1 || isGerund(first) || [DET, SUBJECT, PREP, ADVERB, PAST, ADJ, VERB].some((s) => s.has(first)) || /^(when|how|what|why|where|to|for|not|being|feeling|\w+ly)$/.test(first))) {
    words[0] = first;
  }
  const make = (shape: Shape, w: string[] | null): Phrase | null => (w && w.length ? { shape, text: w.join(' ') } : null);
  const rest = words.slice(1);

  if (first === 'being' && rest.length) return make('feeling', fit(rest));
  if (isGerund(first)) return make(/\b(together|each other|one another)\b/i.test(raw) ? 'we-doing' : 'doing', fit(firstPerson(words)));
  if ((first === 'not' || ADVERB.has(first)) && isGerund(rest[0])) return make('doing', fit(firstPerson(words)));

  // "my daughter leaving…", "my dad's coming home", "my mom worked two jobs…"
  if (first === 'my' || first === 'our') {
    const p = words.findIndex((w, i) => i > 0 && i < 4 && isPersonWord(w));
    if (p > 0) {
      let v = p + 1;
      if (/^(is|was)$/i.test(words[v] ?? '') && isGerund(words[v + 1])) v += 1;
      if (isGerund(words[v])) {
        const said = secondPerson(words.slice(v));
        // "my grandmother singing while she cooked" is a memory, so it stays in the past
        return said.some(isPast) ? make('says', fit(['you', 'were', ...said])) : make('you-doing', fit(said));
      }
      if (isPast(words[v]) && !DEATH.has(lower(words[v]))) return make('says', fit(['you', ...secondPerson(words.slice(v))]));
      if (p === words.length - 1 || /^(of|and|in|from)$/i.test(words[p + 1])) return make('person', fit(words, 7));
    }
  }
  if (/^(you|me|us)$/.test(first) && /^and$/i.test(rest[0] ?? '')) return make('thing', fit(words));
  if (SUBJECT.has(first)) return make('says', fit(words));
  if (first === 'when') return make('when', fit(words));
  if (/^(how|what|why|where)$/.test(first)) return make('how', fit(words));
  if (first === 'to' || first === 'for') return make('to', fit(words, 7));
  if (PREP.has(first)) return make('place', PLACE.has(first) && !isGerund(rest[0]) && !SUBJECT.has(lower(rest[0] ?? '')) ? fit(words, 7) : null);
  if (VERB.has(first)) return make('order', rest.length ? fit(words) : null);
  // "broke but happy" is how they feel; "broken heart" is a thing they have
  const mood = (w = 'and') => /^(but|and|or|again|still|enough|together|now)$/i.test(w) || BREAK.has(lower(w)) || ADJ.has(lower(w));
  if ((ADJ.has(first) && mood(words[1])) || (first === 'too' && rest.length)) return make('feeling', fit(words));
  if (isPast(first) && rest.length) return make('did', fit(firstPerson(words)));

  // a thing, unless a verb turns up after it: "the city never sleeps"
  const verb = words.findIndex((w, i) => i > 0 && !DET.has(lower(words[i - 1])) && (FINITE.has(lower(w)) || isPast(w)));
  const relative = words.findIndex((w) => RELATIVE.has(lower(w)) || SUBJECT.has(lower(w)));
  if (verb > 0 && (relative < 0 || relative > verb)) return make('says', fit(words));
  const thing = fit(firstPerson(words), 8, 13);
  // "everything she gave" is one thing; a bare list of moods is not a sentence we can sing
  return make('thing', thing);
}

/** "write me a sad song about…" → "…" */
const LEAD_IN = /^\s*(?:(?:please|can you|could you|i want|i need|i'd like)\s+)*(?:(?:write|make|create|give|sing)\s+)?(?:me\s+)?(?:[\w'-]+\s+){0,4}?(?:song|track|anthem|ballad|record|rap|banger|tune)\s+(?:that(?:'s| is)\s+)?(?:about|for|to)\s+/i;

/** The brief without the request around it. */
export const clean = (theme: string): string => {
  let t = theme.replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d"]/g, ' ').replace(LEAD_IN, '');
  if (t.length > 3 && t === t.toUpperCase()) t = t.toLowerCase();
  return t;
};

/** Everything in the brief that can be sung, best first. */
export function readPhrases(theme: string): Phrase[] {
  const WEIGHT: Record<Shape, number> = {
    'you-doing': 6, 'we-doing': 6, doing: 6, did: 5, says: 5, order: 4, when: 4, how: 4, feeling: 4, place: 3, to: 3, thing: 3, person: 1,
  };
  return clean(theme).slice(0, 600)
    .split(/[.,;:!?()[\]{}/\\|\n\r\u2013\u2014]+|\s-+\s/)
    .slice(0, 8)
    .map((s) => s.replace(/[^\p{L}\p{N}'& -]+/gu, ' ').replace(/\s+/g, ' ').trim())
    .map(readSegment)
    .map((p, i) => ({ p, w: p ? WEIGHT[p.shape] + (p.text.includes(' ') ? 1 : 0) - i : -99 }))
    .filter((x): x is { p: Phrase; w: number } => !!x.p && x.p.text.length > 2)
    .sort((x, y) => y.w - x.w)
    .map((x) => x.p);
}

/** Things the brief names outright ("the harbor", "my job"), safe to drop into a line. */
export function readThings(text: string): string[] {
  const words = clean(text).slice(0, 600).replace(/[^\p{L}\p{N}'\s,.;:!?-]+/gu, ' ').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const det = lower(words[i]);
    if (!/^(the|a|an|my|our)$/.test(det)) continue;
    const np: string[] = [];
    let ended = false;
    for (let j = i + 1; j < words.length && np.length < 4; j++) {
      const bare = words[j].replace(/[^\p{L}\p{N}'-]+$/u, '');
      const l = lower(bare);
      if (!bare || BREAK.has(l) || SUBJECT.has(l) || DET.has(l) || FINITE.has(l) || /^(me|us|him|them|you|up|down|away|back|go|today|tonight|tomorrow|yesterday)$/.test(l)
        || (np.length > 0 && (isGerund(bare) || isPast(bare)))) { ended = true; break; }
      np.push(bare);
      if (bare !== words[j] || j === words.length - 1) { ended = true; break; }
    }
    const last = lower(np[np.length - 1] ?? '');
    if (!ended || !np.length || np.length > 3 || VAGUE.has(last) || /ly$/.test(last) || np.some(isPersonWord) || np.join(' ').length > 28) continue;
    const thing = `${/^an?$/.test(det) ? 'the' : det} ${np.join(' ')}`;
    if (!out.includes(thing)) out.push(thing);
  }
  return out;
}

const SMALL = set('a an the and but or for nor to of in on at by from with into');
/** A working title from the hook, for songs whose writer never named them. */
export function titleFromHook(hook: string): string {
  const all = hook.replace(/[.,!?;:\s]+$/, '').split(/\s+/).filter(Boolean);
  const words = fit(all, 8, 14) ?? all.slice(0, 6);
  return words.map((w, i) => (i > 0 && i < words.length - 1 && SMALL.has(lower(w)) ? lower(w) : w.charAt(0).toUpperCase() + w.slice(1))).join(' ').replace(/,$/, '');
}

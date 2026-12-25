import { describe, it, expect } from 'vitest';
import book from '../../../brain/songbook.json';
import { OCCASION_WORLDS, WORLDS, propsFor, worldFor } from '../songbook';
import { OCCASION_PACKS } from '../occasionPacks';
import { doesRhyme, slantKey } from '../lexicon';
import { endWord } from '../rhyme';
import { allAvoidWords } from '../memory';
import { screenFamousPhrases } from '../safety';
import { normalizeLine } from '../text';
import { lineSyllables } from '../meter';

type Raw = { where: string; text: string };
/** Every raw couplet, with where it lives. */
const couplets: Raw[] = [];
/** Every single line that can end up in a song on its own. */
const singles: Raw[] = [];
for (const [group, worlds] of Object.entries({ worlds: book.worlds, occasions: book.occasions })) {
  for (const [id, w] of Object.entries(worlds as Record<string, Record<string, string[]>>)) {
    for (const [part, list] of Object.entries(w)) {
      if (part === 'match') continue;
      const into = part === 'hooks' || part === 'intro' ? singles : couplets;
      list.forEach((text) => into.push({ where: `${group}/${id}/${part}`, text }));
    }
  }
}
book.props.forEach((p, i) => p.lines.forEach((text) => couplets.push({ where: `props/${i}`, text })));
Object.entries(book.threads).forEach(([part, list]) => list.forEach((text) => couplets.push({ where: `threads/${part}`, text })));

const lines = [
  ...singles,
  ...couplets.flatMap(({ where, text }) => text.replace(/^~/, '').split(' / ').map((t) => ({ where, text: t.replace(/^\+/, '') }))),
];

describe('the songbook — every line is sung as written, so every line has to be right', () => {
  it('is made of two-line couplets of singable length', () => {
    expect(couplets.length).toBeGreaterThan(600);
    for (const { where, text } of couplets) expect(text.split(' / '), `${where}: ${text}`).toHaveLength(2);
    for (const { where, text } of lines) {
      expect(text, where).toBe(text.trim());
      expect(lineSyllables(text), `${where}: ${text}`).toBeLessThanOrEqual(16);
    }
  });

  it('rhymes, truly or (when marked ~) nearly, and never a word with itself', () => {
    const wrong = couplets.filter(({ text }) => {
      const [a, b] = text.replace(/^~/, '').split(' / ').map(endWord);
      return a === b || doesRhyme(a, b) === text.startsWith('~');
    });
    expect(wrong).toEqual([]);
    expect(slantKey('time')).toBe(slantKey('mine'));
  });

  it('keeps clear of the avoid-list and of famous lines', () => {
    const avoid = allAvoidWords([]).map(normalizeLine).filter(Boolean);
    const bad = lines.filter(({ text }) => {
      const t = ` ${normalizeLine(text)} `;
      return avoid.some((w) => t.includes(` ${w} `)) || screenFamousPhrases(text).length > 0;
    });
    expect(bad).toEqual([]);
  });

  it('never repeats a line', () => {
    const seen = new Map<string, string>();
    const twice = lines.filter(({ where, text }) => {
      const k = normalizeLine(text);
      if (seen.has(k)) return true;
      seen.set(k, where);
      return false;
    });
    expect(twice).toEqual([]);
  });

  it('has enough of each part to write a whole song in every story', () => {
    for (const [id, w] of Object.entries(WORLDS)) {
      const clean = (cs: { near: boolean }[]) => cs.filter((c) => !c.near).length;
      expect(clean(w.setup), id).toBeGreaterThanOrEqual(4);
      expect(clean(w.turn), id).toBeGreaterThanOrEqual(4);
      expect(clean(w.bridge), id).toBeGreaterThanOrEqual(2);
      expect(clean(w.chorus), id).toBeGreaterThanOrEqual(3);
      expect(w.intro.length, id).toBeGreaterThan(0);
      expect(w.hooks.length, id).toBeGreaterThanOrEqual(3);
    }
    expect(Object.keys(OCCASION_WORLDS).sort()).toEqual(OCCASION_PACKS.map((p) => p.id).sort());
  });
});

describe('worldFor / propsFor — finding the story in a brief', () => {
  it.each([
    ['driving home after the funeral', 'grief'],
    ['write me a sad song about losing my dog', 'pet'],
    ['my daughter leaving for college', 'letgo'],
    ['falling for my best friend', 'newlove'],
    ['my husband cheated on me', 'heartbreak'],
    ['my wife of 30 years', 'devotion'],
    ['made it out the struggle', 'comeup'],
    ['lost my job today', 'hardtimes'],
    ["my best friend's wedding", 'friends'],
    ['quitting my job to open a bakery', 'newstart'],
    ['surviving the winter with no heat', 'hardtimes'],
    ['dancing in the kitchen at 2am', 'party'],
    ['a song about my mom', 'family'],
    ['coming back to the town that raised you', 'hometown'],
    ['loving someone across distance', 'distance'],
    ['working the graveyard shift', 'work'],
    ['friday night with the boys', 'friends'],
    ['growing something beautiful out of a place that was supposed to break you', 'inner'],
  ])('%s → %s', (theme, world) => expect(worldFor(theme)).toBe(world));

  it('says so when it cannot tell, and lets references break the tie only then', () => {
    expect(worldFor('purple')).toBeNull();
    expect(worldFor('purple', 'a funeral hymn')).toBe('grief');
    expect(worldFor('dancing all night', 'a funeral hymn')).toBe('party');
  });

  it('matches whole words, not letters inside them', () => {
    expect(worldFor('the carpet')).toBeNull();
    expect(propsFor('scarred')).toEqual([]);
  });

  it('keeps the wedding out of the breakup', () => {
    expect(propsFor('my husband').length).toBe(1);
    expect(propsFor('my husband', 'heartbreak')).toEqual([]);
  });
});

import { describe, it, expect } from 'vitest';
import { runPipeline } from '../pipeline';
import { renderSections } from '../edits';
import { singHook } from '../rescore';
import { rhymeScheme, endWord } from '../rhyme';
import { doesRhyme } from '../lexicon';
import { lineSyllables } from '../meter';
import { normalizeLine } from '../text';
import type { SongInputs, RhymeSchemeId } from '../types';
import { GOLDEN_BRIEFS } from './writerGolden';

const base: SongInputs = {
  title: '', theme: 'driving home after the funeral', mood: '', genre: 'soul', tempoMin: 80, tempoMax: 96,
  voice: '', audience: '', doNotUse: [], references: '', structure: 'full-song',
};
const make = async (over: Partial<SongInputs> = {}, opts = {}) =>
  (await runPipeline({ ...base, ...over }, { id: 't', now: '2026-01-01T00:00:00Z', seed: 11, ...opts })).pkg;
const part = (p: { sections: { label: string; lines: string[] }[] }, label: string) => p.sections.find((s) => s.label === label)!.lines;

describe('the songbook writer', () => {
  it('is deterministic, and a new seed is a new song', async () => {
    expect(await make()).toEqual(await make());
    const takes = new Set(await Promise.all([1, 2, 3, 4, 5].map(async (seed) => (await make({}, { seed })).finalLyrics)));
    expect(takes.size).toBe(5);
  });

  it("sings the visitor's own words, every time the hook comes round", async () => {
    for (let seed = 0; seed < 12; seed++) {
      const p = await make({}, { seed });
      expect(p.chosenHook!.text).toMatch(/driving home after the funeral/i);
      for (const s of p.sections.filter((x) => x.label === 'Hook')) {
        expect(s.lines.filter((l) => l === p.chosenHook!.text)).toHaveLength(2);
      }
      expect(p.hookOptions.length).toBeGreaterThanOrEqual(3);
      expect(new Set(p.hookOptions.map((h) => h.text.toLowerCase())).size).toBe(p.hookOptions.length);
    }
  });

  it('never repeats a verse line, and never leaves a section empty', async () => {
    for (const [i, b] of GOLDEN_BRIEFS.entries()) {
      const p = await make(b, { seed: i * 31 });
      const sung = p.sections.filter((s) => s.label !== 'Hook').flatMap((s) => s.lines).map(normalizeLine);
      expect(new Set(sung).size, renderSections(p.sections)).toBe(sung.length);
      for (const s of p.sections) {
        expect(s.lines.length, `${b.theme} ${s.label}`).toBeGreaterThan(0);
        for (const l of s.lines) { expect(l).toBeTruthy(); expect(l).not.toMatch(/[{}~+/]|undefined/); }
      }
    }
  });

  it.each<[RhymeSchemeId, string]>([
    ['AABB', 'AABB'], ['ABAB', 'ABAB'], ['ABBA', 'ABBA'], ['AAAA', 'AAAA'], ['XAXA', 'ABCB'], ['AABA', 'AABA'], ['AXAX', 'ABAC'],
  ])('writes %s verses', async (scheme, letters) => {
    for (const theme of ['driving home after the funeral', 'friday night with the boys', 'purple']) {
      for (let seed = 0; seed < 8; seed++) {
        const p = await make({ theme, rhymeScheme: scheme }, { seed });
        for (const v of ['Verse 1', 'Verse 2']) {
          expect(rhymeScheme(part(p, v)), `${theme} #${seed} ${v}\n${part(p, v).join('\n')}`).toBe(letters);
        }
      }
    }
  });

  it('rhymes tightly unless asked to loosen up', async () => {
    const pairs = (ls: string[]) => [[ls[0], ls[1]], [ls[2], ls[3]]];
    let near = 0;
    for (let seed = 0; seed < 10; seed++) {
      for (const [x, y] of pairs(part(await make({ rhymeTemp: 'tight' }, { seed }), 'Verse 1'))) expect(doesRhyme(endWord(x), endWord(y))).toBe(true);
      for (const [x, y] of pairs(part(await make({ rhymeTemp: 'loose' }, { seed }), 'Verse 1'))) near += Number(!doesRhyme(endWord(x), endWord(y)));
    }
    expect(near).toBeGreaterThan(0);
  });

  it('drops any couplet with a word the artist avoids, even their own hook', async () => {
    const p = await make({ doNotUse: ['funeral', 'you', 'your', 'the'] });
    expect(` ${normalizeLine(renderSections(p.sections))} `).not.toMatch(/ (funeral|you|your|the) /);
    expect(p.sections.every((s) => s.lines.length > 0)).toBe(true);
  });

  it('leans short or long with the syllable dial', async () => {
    const mean = async (syllableTarget: [number, number]) => {
      let n = 0, total = 0;
      for (let seed = 0; seed < 8; seed++) {
        const p = await make({ deliveryPreferences: { syllableTarget } }, { seed });
        for (const l of [...part(p, 'Verse 1'), ...part(p, 'Verse 2')]) { total += lineSyllables(l); n++; }
      }
      return total / n;
    };
    expect(await mean([5, 8])).toBeLessThan(await mean([11, 14]) - 1);
  });

  it('reaches for lines the artist has not already used', async () => {
    const repeats = async (songs: number, remember: boolean) => {
      const used: string[] = [];
      let n = 0;
      for (let seed = 0; seed < songs; seed++) {
        const p = await make({}, { seed, usedLines: remember ? used : [] });
        n += [...part(p, 'Verse 1'), ...part(p, 'Verse 2')].filter((l) => used.includes(l)).length;
        used.push(...p.finalLyrics.split('\n'));
      }
      return n;
    };
    expect(await repeats(2, true)).toBe(0);
    expect(await repeats(5, true)).toBeLessThan(await repeats(5, false) / 2);
  });

  it('names an untitled song after its hook, and leaves a given title alone', async () => {
    expect((await make()).title).toMatch(/Driving Home/);
    expect((await make({ title: 'Black Tie' })).title).toBe('Black Tie');
  });

  it('builds a gift song out of its occasion', async () => {
    const p = await make({ theme: 'my mom', occasion: 'christmas', audience: 'Mom' });
    expect(part(p, 'Intro')).toEqual(['Merry Christmas, Mom']);
    expect(p.finalLyrics).toMatch(/tree|snow|lights|stocking|carol|present|kettle|december|christmas/i);
  });
});

describe('singHook — the hook you pick is the hook you hear', () => {
  it('swaps every chorus, follows the title, and leaves the verses alone', async () => {
    const p = await make();
    const other = p.hookOptions.find((h) => h.text !== p.chosenHook!.text)!;
    const q = singHook(p, other, { bannedWords: [], priorSongs: [] });
    expect(q.finalLyrics).not.toContain(p.chosenHook!.text);
    expect(part(q, 'Hook').filter((l) => l === other.text)).toHaveLength(2);
    expect(part(q, 'Verse 1')).toEqual(part(p, 'Verse 1'));
    expect(q.title).not.toBe(p.title);
    expect(singHook({ ...p, title: 'Mine' }, other, { bannedWords: [], priorSongs: [] }).title).toBe('Mine');
  });
});

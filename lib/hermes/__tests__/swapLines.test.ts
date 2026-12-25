import { describe, it, expect } from 'vitest';
import { applySwap, swapOptions, swapSpot } from '../swapLines';
import { runPipeline } from '../pipeline';
import { demoSong } from '../exampleSong';
import { linesRhyme, rhymeScheme } from '../rhyme';
import { isClear } from '../safety';
import { renderSections, parseSections } from '../edits';
import { withLyrics, singHook } from '../rescore';
import { openShared, shareTokenFor } from '../sharedSong';
import { decodeShare } from '../shareLink';
import { arrangeSong } from '../band';
import { GOLDEN_BRIEFS } from './writerGolden';
import type { RhymeSchemeId, SongInputs, SongSection } from '../types';

const BASE = demoSong().inputs;
const write = async (over: Partial<SongInputs>, seed = 5, writer?: 1 | 2) =>
  (await runPipeline({ ...BASE, title: '', theme: 'my dad teaching me to drive', references: '', ...over }, { id: 's', now: '2026-01-01T00:00:00Z', seed, writer })).pkg;
const at = (ss: SongSection[], label: RegExp) => ss.findIndex((s) => label.test(s.label));

describe('swapping a line', () => {
  it('changes a line together with the one it rhymes with', async () => {
    const { sections } = await write({});
    const v = at(sections, /Verse 1/);
    expect(swapSpot(sections, v, 0)).toEqual({ kind: 'pair', section: v, lines: [0, 1] });
    expect(swapSpot(sections, v, 3)).toEqual({ kind: 'pair', section: v, lines: [2, 3] });
  });

  it('finds the partner in every rhyme scheme, and keeps the scheme', async () => {
    const pairs: Partial<Record<RhymeSchemeId, number[]>> = { ABAB: [0, 2], ABBA: [0, 3], AABB: [0, 1] };
    for (const [scheme, lines] of Object.entries(pairs) as [RhymeSchemeId, number[]][]) {
      const { sections, inputs } = await write({ rhymeScheme: scheme });
      const v = at(sections, /Verse 1/);
      const spot = swapSpot(sections, v, 0)!;
      expect(spot.lines, scheme).toEqual(lines);
      const options = swapOptions(sections, spot, inputs);
      expect(options).toHaveLength(3);
      for (const o of options) expect(rhymeScheme(applySwap(sections, spot, o)[v].lines)).toEqual(rhymeScheme(sections[v].lines));
    }
  });

  it('every option rhymes, is new to the song, and is clear of famous and avoided words', async () => {
    let empty = 0, spots = 0;
    for (const [i, b] of GOLDEN_BRIEFS.entries()) {
      const { sections, inputs } = (await runPipeline(b, { id: 's', now: '2026-01-01T00:00:00Z', seed: 40 + i })).pkg;
      const sung = sections.flatMap((s) => s.lines);
      for (const [si, s] of sections.entries()) for (const li of s.lines.keys()) {
        const spot = swapSpot(sections, si, li)!;
        const options = swapOptions(sections, spot, inputs, { bannedWords: ['road', 'door'] });
        if (spot.kind === 'hook') { expect(options).toEqual([]); continue; }
        spots++; if (!options.length) empty++;
        for (const o of options) {
          expect(o).toHaveLength(spot.lines.length);
          expect(o.some((l) => sung.includes(l))).toBe(false);
          expect(/\b(road|door)\b/i.test(o.join(' '))).toBe(false);
          expect(isClear(o.join(' '))).toBe(true);
          if (o.length === 2 && inputs.rhymeTemp !== 'loose') expect(linesRhyme(o[0], o[1]), o.join(' / ')).toBe(true);
        }
      }
    }
    // A verse all on one rhyme can run dry; almost nothing else should.
    expect(empty / spots).toBeLessThan(0.08);
  });

  it('is deterministic, and turned-down lines stay down', async () => {
    const { sections, inputs } = await write({});
    const spot = swapSpot(sections, at(sections, /Verse 2/), 0)!;
    const first = swapOptions(sections, spot, inputs, { seed: 5 });
    expect(swapOptions(sections, spot, inputs, { seed: 5 })).toEqual(first);
    const second = swapOptions(sections, spot, inputs, { seed: 5, avoid: first.flat() });
    expect(second).toHaveLength(3);
    expect(second.flat().some((l) => first.flat().includes(l))).toBe(false);
  });

  it('changes a chorus everywhere it is sung, and leaves the hook alone', async () => {
    const pkg = await write({ structure: 'radio-edit' });
    const { sections } = pkg;
    const h = at(sections, /Hook/);
    expect(swapSpot(sections, h, 0, pkg.chosenHook!.text)!.kind).toBe('hook');
    const spot = swapSpot(sections, h, 1)!;
    expect(spot.lines).toEqual([1, 3]);
    const old = spot.lines.map((l) => sections[h].lines[l]);
    const next = applySwap(sections, spot, ['One', 'Two']);
    expect(next.flatMap((s) => s.lines).some((l) => old.includes(l))).toBe(false);
    expect(next.filter((s) => s.lines.includes('One')).length).toBe(sections.filter((s) => s.lines.includes(old[0])).length);
    expect(next[h].lines[0]).toBe(sections[h].lines[0]);
  });

  it('works on songs from the first writer and on hand-edited ones', async () => {
    const old = await write({}, 5, 1);
    const v = at(old.sections, /Verse 1/);
    expect(swapOptions(old.sections, swapSpot(old.sections, v, 0)!, old.inputs).length).toBeGreaterThan(0);
    const mine = [{ label: 'Verse 1', lines: ['Purple submarines', 'A hat', 'Nothing here agrees', 'Zigzag'] }];
    expect(swapSpot(mine, 0, 1)).toEqual({ kind: 'solo', section: 0, lines: [1] });
    expect(swapOptions(mine, swapSpot(mine, 0, 1)!, old.inputs)).toHaveLength(3);
    expect(swapSpot(mine, 0, 9)).toBeNull();
  });

  it('a swapped song shares as it stands, with a hook the artist wrote', async () => {
    let pkg = await write({});
    const spot = swapSpot(pkg.sections, at(pkg.sections, /Verse 1/), 0)!;
    const [pick] = swapOptions(pkg.sections, spot, pkg.inputs);
    pkg = withLyrics(pkg, renderSections(applySwap(pkg.sections, spot, pick)), { bannedWords: [], priorSongs: [] });
    pkg = singHook(pkg, { text: 'Left hand on the wheel', angle: 'yours', cadence: '', score: 80 }, { bannedWords: [], priorSongs: [] });
    const back = await openShared(decodeShare((await shareTokenFor(pkg))!)!);
    expect(renderSections(back.sections)).toBe(renderSections(pkg.sections));
    expect(back.finalLyrics).toContain(pick[0]);
    expect([back.title, back.chosenHook!.text]).toEqual(['Left Hand on the Wheel', 'Left hand on the wheel']);
  });

  it('the player can find any line to start from', async () => {
    const pkg = await write({ structure: 'full-song' });
    const { lines } = arrangeSong(pkg);
    parseSections(renderSections(pkg.sections)).forEach((s, si) => s.lines.forEach((l, li) => {
      expect(lines.filter((x) => x.section === si)[li].text).toBe(l);
    }));
  });
});

describe('an untitled song', () => {
  it('is never told to add a title, or called Untitled', async () => {
    const pkg = await write({});
    expect(pkg.release.find((r) => r.label === 'Title set')).toEqual({ label: 'Title set', ok: true, note: undefined });
    expect(pkg.brief).not.toContain('Untitled');
    expect(pkg.uniqueness.flags.filter((f) => f.kind === 'repeated-hook')).toEqual([]);
  });
});

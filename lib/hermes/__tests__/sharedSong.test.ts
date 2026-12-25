import { describe, it, expect } from 'vitest';
import { runPipeline } from '../pipeline';
import { decodeShare, encodeShare } from '../shareLink';
import { openShared, shareTokenFor } from '../sharedSong';
import { withChosenHook, withLyrics } from '../rescore';
import { arrangeSong } from '../band';
import { renderSections } from '../edits';
import { demoSong } from '../exampleSong';
import type { SongInputs } from '../types';

const INPUTS: SongInputs = {
  title: 'Kitchen Light', theme: 'my grandmother singing while she cooked', mood: 'warm, nostalgic',
  genre: 'soul', tempoMin: 80, tempoMax: 96, voice: 'warm', audience: 'Rosa', doNotUse: [],
  references: '', structure: 'full-song',
};
const FIX = { id: 'x', now: '2026-01-01T00:00:00Z' };
const make = async (opts = {}) => (await runPipeline(INPUTS, { ...FIX, seed: 77, ...opts })).pkg;
const open = async (token: string | null) => openShared(decodeShare(token!)!, FIX);

describe('sharedSong — the recipient gets the song as it stands, not the first draft', () => {
  it('an untouched song travels as inputs + seed + its hook, and comes back identical', async () => {
    const pkg = await make();
    const token = await shareTokenFor(pkg);
    expect(token).toBe(encodeShare(INPUTS, 77, { hook: pkg.chosenHook!.text }));
    expect(await open(token)).toEqual(pkg);
    // links made before the hook travelled still open the same song
    expect(await open(encodeShare(INPUTS, 77))).toEqual(pkg);
  });

  it('carries edited lyrics, the chosen hook and a new title, playing the same music', async () => {
    let pkg = await make();
    pkg = withChosenHook(pkg, pkg.hookOptions.find((h) => h.text !== pkg.chosenHook?.text)!);
    const lines = renderSections(pkg.sections).split('\n');
    lines[1] = 'Flour on the radio, señora sang it wrong';
    pkg = { ...withLyrics(pkg, lines.join('\n'), { bannedWords: [], priorSongs: [] }), title: 'Rosa’s Kitchen' };
    const got = await open(await shareTokenFor(pkg));
    expect(got.title).toBe('Rosa’s Kitchen');
    expect(got.chosenHook?.text).toBe(pkg.chosenHook?.text);
    expect(got.sections).toEqual(pkg.sections);
    expect(arrangeSong(got)).toEqual(arrangeSong(pkg));
  });

  it('carries a song shaped by a personal avoid-list or a forced hook', async () => {
    const base = await make();
    const word = base.sections[1].lines.join(' ').toLowerCase().match(/[a-z]{5,}/)![0];
    for (const pkg of [await make({ bannedWords: [word] }), await make({ forcedHook: 'Leave the kitchen light on' })]) {
      const got = await open(await shareTokenFor(pkg));
      expect(got.sections).toEqual(pkg.sections);
      expect(got.chosenHook?.text).toBe(pkg.chosenHook?.text);
    }
  });

  it('refuses rather than sending a different song', async () => {
    expect(await shareTokenFor({ ...demoSong(), seed: undefined })).toBeNull(); // hand-written or imported
    const pkg = await make();
    const huge = `[Verse]\n${'a very long line of words\n'.repeat(900)}`;
    expect(await shareTokenFor(withLyrics(pkg, huge, { bannedWords: [], priorSongs: [] }))).toBeNull();
  });

  it('neutralizes hostile edits', async () => {
    const token = (e: unknown) => Buffer.from(JSON.stringify({ v: 1, i: INPUTS, s: 1, e })).toString('base64url');
    expect(decodeShare(token({ t: 5, h: {}, l: [] }))!.edits).toBeUndefined();
    expect(decodeShare(token('x'))!.edits).toBeUndefined();
    const e = decodeShare(token({ t: 'a\u0000\u202eb\nc', h: 'h'.repeat(900), l: '[V]\r\nhi\u0007 there' }))!.edits!;
    expect(e.title).toBe('a  b c');
    expect(e.hook).toHaveLength(300);
    expect(e.lyrics).toBe('[V]\nhi  there');
    await expect(open(token({ l: '[]\n[[\n]' }))).resolves.toBeTruthy();
  });
});

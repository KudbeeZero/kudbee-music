// Both ends of a share link. shareLink.ts is the wire format; this is what it MEANS:
// rebuild the sender's song from a token, and mint a token that provably rebuilds it.
// Reproduction never reads this browser's vault, avoid-words or engine keys, so everyone
// who opens a link hears the same song.
import type { SongPackage } from './types';
import { runPipeline } from './pipeline';
import { allAvoidWords } from './memory';
import { renderSections } from './edits';
import { withChosenHook, withLyrics } from './rescore';
import { decodeShare, encodeShare, MAX_TOKEN_LEN, type ShareEdits, type SharedSong } from './shareLink';

/** Lay the sender's changes over the reproduced first draft. */
export function applyShareEdits(pkg: SongPackage, edits: ShareEdits): SongPackage {
  let out = pkg;
  if (edits.hook && edits.hook !== out.chosenHook?.text) {
    const known = out.hookOptions.find((h) => h.text === edits.hook);
    out = withChosenHook(out, known ?? { text: edits.hook, angle: 'Chosen by the artist', cadence: '', score: out.chosenHook?.score ?? 0 });
  }
  if (edits.lyrics) {
    out = withLyrics(out, edits.lyrics, { bannedWords: allAvoidWords(out.inputs.doNotUse ?? []), priorSongs: [] });
  }
  return { ...out, title: edits.title ?? pkg.title, version: pkg.version };
}

/** Rebuild the song a decoded link describes. */
export async function openShared(song: SharedSong, opts: { id?: string; now?: string } = {}): Promise<SongPackage> {
  const { pkg } = await runPipeline(song.inputs, {
    ...opts, seed: song.seed, writer: song.writer, priorSongs: [], bannedWords: allAvoidWords(song.inputs.doNotUse ?? []),
  });
  return song.edits ? applyShareEdits(pkg, song.edits) : pkg;
}

const same = (a: SongPackage, b: SongPackage) =>
  a.title === b.title && a.chosenHook?.text === b.chosenHook?.text
  && renderSections(a.sections) === renderSections(b.sections);

/**
 * A token that reproduces the song as it stands NOW. Rebuilds the first draft, carries only
 * what differs, then opens its own token to check. The lead hook always travels (reopening
 * ignores it when it's unchanged) so a chat preview can quote it without running the brain.
 * Null when no link can be faithful: the
 * song has no seed (hand-written example, old import) or the lyrics are too long for a URL.
 */
export async function shareTokenFor(pkg: SongPackage): Promise<string | null> {
  if (typeof pkg.seed !== 'number') return null;
  const draft = await openShared({ inputs: pkg.inputs, seed: pkg.seed });
  const lyrics = renderSections(pkg.sections);
  const hook = pkg.chosenHook?.text;
  const mint = (withHook: boolean) => encodeShare(pkg.inputs, pkg.seed!, {
    title: pkg.title === draft.title ? undefined : pkg.title,
    hook: withHook ? hook : undefined,
    lyrics: lyrics === renderSections(draft.sections) ? undefined : lyrics,
  });
  // An unchanged hook is only a courtesy: if carrying it is what breaks the link, leave it out.
  for (const token of hook === draft.chosenHook?.text ? [mint(true), mint(false)] : [mint(true)]) {
    const back = token.length <= MAX_TOKEN_LEN ? decodeShare(token) : null;
    if (back && same(await openShared(back), pkg)) return token;
  }
  return null;
}

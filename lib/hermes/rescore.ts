// Re-choosing the lead hook, honestly. When the artist picks a different hook from
// the options, the decision has to ripple: the A&R banger score depends on the chosen
// hook, so we recompute it (deterministically, same as the pipeline) rather than leave
// a stale number. Everything else in the package is unchanged, so this is a faithful
// re-score — not a regeneration. Local, $0.
import type { HookOption, SongPackage } from './types';
import { scoreSong } from './scoring';
import { buildClips } from './pipeline';
import { checkOriginality, type PriorSong } from './originality';
import { parseSections } from './edits';
import { emotionClarity } from './emotion';

/** Return a copy of the package with `hook` set as the lead, and the score rebuilt. */
export function withChosenHook(pkg: SongPackage, hook: HookOption): SongPackage {
  const clarity = emotionClarity(pkg.inputs, pkg.sections);
  const score = scoreSong({
    inputs: pkg.inputs,
    chosenHook: hook,
    sections: pkg.sections,
    uniqueness: pkg.uniqueness,
    visuals: pkg.visuals,
    viralClips: pkg.viralClips,
    emotionClarity: clarity,
  });
  return { ...pkg, chosenHook: hook, score, version: pkg.version + 1 };
}

/** Return a copy with rewritten lyrics and everything downstream of them re-derived with
 *  the pipeline's own pure functions, so an edit never leaves a stale score or clip. */
export function withLyrics(
  pkg: SongPackage, text: string, opts: { bannedWords: string[]; priorSongs: PriorSong[] },
): SongPackage {
  const sections = parseSections(text);
  const uniqueness = checkOriginality(text, opts);
  const viralClips = buildClips(sections, pkg.chosenHook);
  const score = scoreSong({
    inputs: pkg.inputs, chosenHook: pkg.chosenHook, sections, uniqueness,
    visuals: pkg.visuals, viralClips, emotionClarity: emotionClarity(pkg.inputs, sections),
  });
  return { ...pkg, finalLyrics: text, sections, uniqueness, viralClips, score };
}

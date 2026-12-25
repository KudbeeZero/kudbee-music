// Re-choosing the lead hook, honestly. When the artist picks a different hook from
// the options, the decision has to ripple: the A&R banger score depends on the chosen
// hook, so we recompute it (deterministically, same as the pipeline) rather than leave
// a stale number. Everything else in the package is unchanged, so this is a faithful
// re-score — not a regeneration. Local, $0.
import type { HookOption, SongPackage } from './types';
import { scoreSong } from './scoring';
import { buildClips } from './pipeline';
import { checkOriginality, type PriorSong } from './originality';
import { parseSections, renderSections } from './edits';
import { titleFromHook } from './briefReader';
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

/** Make `hook` the hook that's actually sung: every chorus line that was the old hook becomes
 *  the new one, and a title that came from the old hook follows it. Hand-edited lines stay. */
export function singHook(
  pkg: SongPackage, hook: HookOption, opts: { bannedWords: string[]; priorSongs: PriorSong[] },
): SongPackage {
  const old = pkg.chosenHook?.text;
  const next = withChosenHook(pkg, hook);
  if (!old || !pkg.sections.some((s) => /hook|chorus/i.test(s.label) && s.lines.includes(old))) return next;
  const sections = pkg.sections.map((s) => (/hook|chorus/i.test(s.label)
    ? { ...s, lines: s.lines.map((l) => (l === old ? hook.text : l)) } : s));
  const sung = withLyrics(next, renderSections(sections), opts);
  const named = !pkg.inputs.title && pkg.title === titleFromHook(old);
  return { ...sung, title: named ? titleFromHook(hook.text) : pkg.title, version: pkg.version + 1 };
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

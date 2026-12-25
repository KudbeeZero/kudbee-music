# The songbook — how the free writer writes

The free local writer turns one line from a visitor into a whole song without a model, a key or
a network call. This page is for anyone changing the lyrics it can write.

## How a brief becomes a song

1. **Read the brief** (`lib/hermes/briefReader.ts`). Works out what shape the words are, so they
   can be sung as they stand: "my daughter leaving for college" → *You're leaving for college*;
   "made it out the struggle" → *I made it out the struggle*. Long briefs are cut where a singer
   would breathe. When it isn't sure, it says nothing, and the hook comes from the songbook.
2. **Find the story** (`worldFor` in `lib/hermes/songbook.ts`). Each world in
   `brain/songbook.json` lists the words that point to it: grief, a new start, a night out, long
   distance and so on. `?word` is a weak hint, `word*` a prefix. No match → `common`.
3. **Find the props** (`propsFor`). Things the brief names, such as a kitchen, a train or a
   winter, bring their own couplets. A prop can sit out a story it would jar with (`not`).
4. **Arrange** (`lib/hermes/providers/songbookLyricsProvider.ts`). Verse 1 sets the scene, verse 2
   turns it, the bridge steps back, and the chorus is the visitor's own words answered by a
   rhyming couplet. The last chorus answers differently. The rhyme scheme, rhyme tightness,
   syllable dial, avoid-words and occasion packs all choose *which* couplets, never edit them.

In the studio the writer is also told which lines are already in the artist's vault, and reaches
for others first.

## Swapping a line afterwards

Tapping a lyric in the studio (`components/hermes/SongWords.tsx`) asks `lib/hermes/swapLines.ts` for
other couplets that fit. `swapSpot` finds what changes together: a line and the one it rhymes with
(wherever the scheme put it), a chorus pair in every chorus, or an intro. `swapOptions` looks in the
same story first, then the general-purpose set, and keeps the section's rhyme scheme, so a verse all
on one rhyme can run out of options. It never offers a line the song already sings, or one with an
avoid-word, and leaves lines from other songs in the vault until last.

A swapped song is shared as edited lyrics, so which options come up isn't frozen and can change
freely. A swap doesn't train the artist's taste either: neither wording was theirs. "Write my own" does.

## The rule: shipped lines are frozen

A share link stores the brief and a seed, not the words, so opening one runs the writer again.
Changing a shipped couplet, its order or how they're arranged would change songs people have
already sent. `lib/hermes/writers.ts` numbers the writers, links carry the number (`w`), and
`writerVersions.test.ts` pins 48 songs from each by hash. Writer 1 is the original
word-combining writer (`mockLyricsProvider.ts`), kept only so links from before the songbook
still open the same song.

**To add lines:** put them in a new file, add writer 3 in `writers.ts`, use the new lines only
when that number is asked for, and pin it in the test. Never update an existing hash.

## What a couplet has to do

`songbook.test.ts` checks every line: two lines that truly rhyme (or are marked `~` as a
near-rhyme, used when Rhyme is set to loose), no repeated line, nothing on the avoid-list, no
famous phrase, at most 16 syllables. What it can't check is whether the line is any good: write
things a person would say about something you could see.

Rhyme detection goes by sound: `brain/lexicon/sounds.json` maps spellings to sounds (derived
from the CMU Pronouncing Dictionary) so "door / more" rhymes and "love / move" doesn't.

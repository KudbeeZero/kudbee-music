'use client';

// The words, right under the player. Tap a line you'd change and the pair it rhymes with
// lights up, with other lines that fit the same spot (lib/hermes/swapLines.ts), your own
// version, or a different hook. The full line editor and raw text are one tap further.
import { useMemo, useState } from 'react';
import type { HookOption, SongPackage } from '@/lib/hermes/types';
import { arrangeSong, clockTime } from '@/lib/hermes/band';
import { renderSections } from '@/lib/hermes/edits';
import { rhymesWith } from '@/lib/hermes/lexicon';
import { endWord } from '@/lib/hermes/rhyme';
import { applySwap, swapOptions, swapSpot, type SwapSpot } from '@/lib/hermes/swapLines';
import ScribeEditor from './ScribeEditor';
import styles from './words.module.css';

/** A line someone typed: one line, and never mistaken for a [Section] marker. */
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/^\[+|\]+$/g, '').trim();

export default function SongWords({ pkg, bannedWords, heard, active, onSwap, onSaveEdit, onChooseHook, onHear }: {
  pkg: SongPackage;
  bannedWords: string[];
  /** Lines from the artist's other songs, kept out of the suggestions. */
  heard: string[];
  active?: boolean;
  /** A line taken from the songbook. */
  onSwap: (lyrics: string) => void;
  /** Words the artist wrote, which also teach the brain their voice. */
  onSaveEdit: (lyrics: string) => void;
  onChooseHook: (h: HookOption) => void;
  onHear: (section: number, line: number) => void;
}) {
  const { sections } = pkg;
  const hook = pkg.chosenHook?.text;
  const lyrics = renderSections(sections);
  const [spot, setSpot] = useState<SwapSpot | null>(null);
  const [passed, setPassed] = useState<string[]>([]);
  const [own, setOwn] = useState<string[] | null>(null);
  const [undo, setUndo] = useState<string[]>([]);
  const [mode, setMode] = useState<'read' | 'lines' | 'raw'>('read');
  const [draft, setDraft] = useState('');
  const runtime = useMemo(() => clockTime(arrangeSong(pkg).duration), [pkg]);

  const options = useMemo(() => {
    if (!spot) return [];
    const ask = (avoid: string[]) => swapOptions(sections, spot, pkg.inputs, { bannedWords, avoid, seed: pkg.seed });
    const fresh = ask([...heard, ...passed]);
    return fresh.length ? fresh : ask([]); // been through them all: start again
  }, [spot, sections, pkg.inputs, pkg.seed, bannedWords, heard, passed]);

  function open(section: number, line: number) {
    const next = swapSpot(sections, section, line, hook);
    const again = next && spot && next.section === spot.section && next.lines.join() === spot.lines.join();
    setSpot(again ? null : next);
    setPassed([]);
    setOwn(null);
  }

  function put(lines: string[], mine: boolean) {
    if (!spot) return;
    const next = renderSections(applySwap(sections, spot, lines));
    if (next === lyrics) return;
    setUndo((u) => [...u, lyrics]);
    (mine ? onSaveEdit : onSwap)(next);
    setOwn(null);
  }

  function pickHook(h: HookOption) {
    setUndo([]); // older versions still have the old hook in them
    setOwn(null);
    onChooseHook(h);
  }

  function saveOwn() {
    const lines = (own ?? []).map(tidy);
    if (!spot || lines.some((l) => !l)) return;
    if (spot.kind === 'hook') pickHook({ text: lines[0], angle: 'yours', cadence: '', score: pkg.chosenHook?.score ?? 0 });
    else put(lines, true);
  }

  function saveAll(text: string) {
    setUndo((u) => [...u, lyrics]);
    onSaveEdit(text);
    setMode('read');
  }

  const rhymes = own && spot?.kind === 'pair' ? rhymesWith(endWord(own[0]), { max: 8 }) : [];
  const current = spot ? spot.lines.map((i) => sections[spot.section]?.lines[i] ?? '') : [];
  const hooks = pkg.hookOptions.filter((h) => h.text !== hook);
  const prompt = !spot ? '' : spot.kind === 'hook' ? 'Sing a different hook' : spot.kind === 'pair' ? 'Swap these two lines' : 'Swap this line';

  const panel = spot && (
    <div className={styles.swap} role="group" aria-label={prompt}>
      <div className={styles.swapHead}>
        <h4>{prompt}</h4>
        <button type="button" className={styles.close} onClick={() => setSpot(null)} aria-label="Close">✕</button>
      </div>
      {own ? (
        <form onSubmit={(e) => { e.preventDefault(); saveOwn(); }}>
          {own.map((v, i) => (
            <input
              key={i}
              className={styles.own}
              value={v}
              maxLength={160}
              autoFocus={i === 0}
              aria-label={spot.kind === 'hook' ? 'Your hook' : `Your line ${i + 1}`}
              onChange={(e) => setOwn(own.map((o, j) => (j === i ? e.target.value : o)))}
            />
          ))}
          {rhymes.length > 0 && <p className={styles.tip}>Rhymes with “{endWord(own[0])}”: {rhymes.map((r) => r.w).join(', ')}</p>}
          <div className={styles.row}>
            <button type="submit" className={styles.primary} disabled={own.some((l) => !tidy(l))}>Use my words</button>
            <button type="button" className={styles.second} onClick={() => setOwn(null)}>Back</button>
          </div>
        </form>
      ) : (
        <>
          {spot.kind === 'hook'
            ? hooks.map((h) => (
              <button key={h.text} type="button" className={styles.option} onClick={() => pickHook(h)}><span>{h.text}</span></button>
            ))
            : options.map((o) => (
              <button key={o.join('|')} type="button" className={styles.option} onClick={() => put(o, false)}>
                {o.map((l) => <span key={l}>{l}</span>)}
              </button>
            ))}
          {spot.kind !== 'hook' && !options.length && <p className={styles.tip}>Nothing else in the songbook fits this spot. Try your own words.</p>}
          <div className={styles.row}>
            {spot.kind !== 'hook' && options.length > 0 && (
              <button type="button" className={styles.second} onClick={() => setPassed((p) => [...p, ...options.flat()])}>🎲 Show others</button>
            )}
            <button type="button" className={styles.second} onClick={() => setOwn(current)}>✏️ Write my own</button>
            <button type="button" className={styles.hear} onClick={() => onHear(spot.section, spot.lines[0])}>▶ Hear it from here</button>
          </div>
        </>
      )}
    </div>
  );

  return (
    <section id="song-lyrics" className={styles.words} data-active={active || undefined} aria-label="The words">
      <div className={styles.head}>
        <div>
          <h3>The words</h3>
          <p>{mode === 'read' ? 'Tap any line to try another one.' : 'Change anything you like.'} <span>{runtime} long</span></p>
        </div>
        {undo.length > 0 && mode === 'read' && (
          <button type="button" className={styles.second} onClick={() => { onSwap(undo[undo.length - 1]); setUndo(undo.slice(0, -1)); }}>↩ Undo</button>
        )}
        {mode === 'read'
          ? <button type="button" className={styles.second} onClick={() => { setSpot(null); setDraft(lyrics); setMode('lines'); }}>Edit all</button>
          : <button type="button" className={styles.second} onClick={() => setMode(mode === 'raw' ? 'lines' : 'raw')}>{mode === 'raw' ? 'Edit line by line' : 'Edit as plain text'}</button>}
      </div>

      {mode === 'lines' && (
        <ScribeEditor sections={sections} inputs={pkg.inputs} hook={hook} bannedWords={bannedWords} onSave={saveAll} onCancel={() => setMode('read')} />
      )}
      {mode === 'raw' && (
        <>
          <textarea className={styles.raw} value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Edit lyrics as raw text" />
          <div className={styles.row}>
            <button type="button" className={styles.primary} onClick={() => saveAll(draft)}>Save — teach the brain</button>
            <button type="button" className={styles.second} onClick={() => setMode('read')}>Cancel</button>
          </div>
        </>
      )}
      {mode === 'read' && (
        <div className={styles.sheet}>
          {sections.map((s, si) => {
            const first = sections.findIndex((x) => x.lines.length > 1 && x.label === s.label && x.lines.join('\n') === s.lines.join('\n'));
            const chorus = /hook|chorus/i.test(s.label);
            return (
              <div key={si} className={styles.part} data-kind={chorus ? 'hook' : undefined}>
                <h4>{s.label}</h4>
                {first >= 0 && first < si ? (
                  <p className={styles.again}>Same again: “{s.lines[0]}”</p>
                ) : s.lines.map((l, li) => (
                  <button
                    key={li}
                    type="button"
                    className={styles.line}
                    aria-expanded={spot?.section === si && spot.lines.includes(li)}
                    onClick={() => open(si, li)}
                  >
                    {l}
                  </button>
                ))}
                {spot?.section === si && panel}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

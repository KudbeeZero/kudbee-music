'use client';

// The Stage — press play and hear the song. The band (lib/hermes/band.ts) works out a
// deterministic arrangement from the finished package; this plays it with the lyrics lit
// word by word, a seekable waveform, per-stem mutes, a share link, a hook video and a WAV.
// `compact` is the landing-page cut (play, words, waveform); `listener` is what someone who
// was sent the song gets: the same stage without the maker's tools.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SongPackage } from '@/lib/hermes/types';
import { arrangeSong, clockTime, energyProfile, lineIndexAt, type Stem } from '@/lib/hermes/band';
import { BandPlayer, FULL_MIX, renderSongWav, type StemMix } from '@/lib/hermes/bandPlayer';
import { clipFormat } from '@/lib/hermes/clipVideo';
import ClipMaker from './ClipMaker';
import { useShareLink } from './useShareLink';
import styles from './stage.module.css';

const STEM_CHIPS: { id: Stem; label: string }[] = [
  { id: 'drums', label: '🥁 Drums' },
  { id: 'bass', label: '🔊 Bass' },
  { id: 'keys', label: '🎹 Keys' },
  { id: 'voice', label: '🎤 Guide vocal' },
];

export default function SongStage({ pkg, variant = 'studio', autoPlay = false, animate = true, dock = false, from }: {
  pkg: SongPackage;
  variant?: 'studio' | 'listener' | 'compact';
  /** Start as soon as it mounts — only pass this from a click that promised sound. */
  autoPlay?: boolean;
  /** False on low-power / reduced-motion devices: the waveform stops bouncing. */
  animate?: boolean;
  /** True when the phone bottom nav is showing, so the mini-player sits above it. */
  dock?: boolean;
  /** Play from this lyric line. Bump `n` to ask again. */
  from?: { section: number; line: number; n: number } | null;
}) {
  const compact = variant === 'compact';
  // Keyed on what the band reads, so picking a hook or saving to the vault (new object,
  // same music) doesn't cut the song off mid-line.
  const chart = JSON.stringify([pkg.id, pkg.sections, pkg.inputs, pkg.production, pkg.seed]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const score = useMemo(() => arrangeSong(pkg), [chart]);

  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [cue, setCue] = useState({ line: 0, word: -1 });
  const [mix, setMix] = useState<StemMix>(FULL_MIX);
  const [bounce, setBounce] = useState<'idle' | 'busy' | 'error'>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const [offscreen, setOffscreen] = useState(false);
  const [clipOpen, setClipOpen] = useState(false);

  const playerRef = useRef<BandPlayer | null>(null);
  const rootRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const seekRef = useRef<HTMLInputElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const autoPlayed = useRef(false);
  const energyRef = useRef<{ score: unknown; bars: number[] }>({ score: null, bars: [] });

  /** Paint everything that moves every frame straight to the DOM; React only sees cue changes. */
  const paint = useCallback(() => {
    const player = playerRef.current;
    const t = player?.time ?? 0;
    if (seekRef.current && document.activeElement !== seekRef.current) seekRef.current.value = String(t);
    if (clockRef.current) clockRef.current.textContent = clockTime(t);

    const line = lineIndexAt(score, t);
    const words = score.lines[line]?.words ?? [];
    let word = -1;
    for (let i = 0; i < words.length && words[i].start <= t; i++) word = i;
    setCue((c) => (c.line === line && c.word === word ? c : { line, word }));

    let level = 0;
    if (player?.playing && player.analyser && animate) {
      const bins = new Uint8Array(player.analyser.frequencyBinCount);
      player.analyser.getByteFrequencyData(bins);
      level = (bins[0] + bins[1] + bins[2]) / 765;
    }
    rootRef.current?.style.setProperty('--pulse', level.toFixed(3));

    const canvas = canvasRef.current;
    const g = canvas?.getContext('2d');
    if (!canvas || !g) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const bars = Math.max(24, Math.floor(w / 6));
    if (energyRef.current.score !== score || energyRef.current.bars.length !== bars) {
      energyRef.current = { score, bars: energyProfile(score, bars) };
    }
    const energy = energyRef.current.bars;
    const head = score.duration ? (t / score.duration) * bars : 0;
    const css = getComputedStyle(canvas);
    const played = g.createLinearGradient(0, 0, w, 0);
    played.addColorStop(0, css.getPropertyValue('--amber').trim() || '#ffb14e');
    played.addColorStop(0.55, css.getPropertyValue('--magenta').trim() || '#d24bff');
    played.addColorStop(1, css.getPropertyValue('--cyan').trim() || '#36e0d4');
    for (let i = 0; i < bars; i++) {
      const near = Math.max(0, 1 - Math.abs(i - head) / 7) * level; // bars dance at the playhead
      const bh = Math.max(3, Math.min(h, (0.12 + energy[i] * 0.72 + near * 0.35) * h));
      g.globalAlpha = i < head ? 1 : 0.34;
      g.fillStyle = played;
      g.fillRect((i / bars) * w, (h - bh) / 2, Math.max(2, w / bars - 2), bh);
    }
    g.globalAlpha = 1;
  }, [score, animate]);

  // A different chart means a different band: stop and rebuild.
  useEffect(() => {
    const player = new BandPlayer(score, () => setPlaying(false));
    playerRef.current = player;
    setPlaying(false); setStarted(false); setProblem(null); setMix(FULL_MIX);
    return () => { player.dispose(); autoPlayed.current = false; };
  }, [score]);

  useEffect(() => {
    paint();
    window.addEventListener('resize', paint);
    if (!playing) return () => window.removeEventListener('resize', paint);
    let raf = requestAnimationFrame(function tick() { paint(); raf = requestAnimationFrame(tick); });
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', paint); };
  }, [playing, paint]);

  // Once the stage scrolls away mid-song, a mini-player keeps pause (and the words) in reach.
  useEffect(() => {
    if (compact || !rootRef.current) return;
    const io = new IntersectionObserver(([e]) => setOffscreen(!e.isIntersecting));
    io.observe(rootRef.current);
    return () => io.disconnect();
  }, [compact]);

  const toggle = useCallback(async () => {
    const player = playerRef.current;
    if (!player) return;
    if (player.playing) { player.pause(); setPlaying(false); return; }
    if (!BandPlayer.supported()) { setProblem('This browser can’t play audio — try a current Chrome, Safari or Firefox.'); return; }
    setProblem(null); setStarted(true); setPlaying(true);
    try {
      await player.play();
    } catch {
      player.pause();
      setPlaying(false);
      setProblem('The browser blocked audio. Tap play again.');
    }
  }, []);

  useEffect(() => {
    if (!autoPlay || autoPlayed.current) return;
    autoPlayed.current = true;
    void toggle();
  }, [autoPlay, toggle]);

  const asked = useRef(from?.n);
  useEffect(() => {
    if (!from || asked.current === from.n) return;
    asked.current = from.n;
    const at = score.lines.filter((l) => l.section === from.section)[from.line];
    playerRef.current?.seek(at?.start ?? score.sections[from.section]?.start ?? 0);
    paint();
    if (!playerRef.current?.playing) void toggle();
  }, [from, score, paint, toggle]);

  function seek(t: number) {
    playerRef.current?.seek(t);
    setStarted(true);
    paint();
  }

  function toggleStem(id: Stem) {
    const next = { ...mix, [id]: !mix[id] };
    setMix(next);
    playerRef.current?.setMix(next);
  }

  function makeClip() {
    playerRef.current?.pause();
    setPlaying(false);
    if (!clipFormat()) { setProblem('This browser can’t record video. Try the current Chrome or Safari.'); return; }
    setProblem(null);
    setClipOpen(true);
  }

  async function download() {
    if (bounce === 'busy') return;
    setBounce('busy');
    try {
      const wav = await renderSongWav(score, mix);
      const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${fileName}.wav`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setBounce('idle');
    } catch (e) {
      console.warn('WAV bounce failed', e);
      setBounce('error');
    }
  }

  const line = score.lines[cue.line];
  const section = line && score.sections[line.section];
  const next = score.lines[cue.line + 1];
  const playLabel = playing ? 'Pause' : started ? 'Resume' : 'Play the song';
  const hook = pkg.chosenHook?.text;
  const fileName = pkg.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'hermes-song';

  return (
    <section
      ref={rootRef}
      className={styles.stage}
      data-compact={compact || undefined}
      data-playing={playing || undefined}
      aria-label={`Listen to ${pkg.title || 'your song'}`}
    >
      {!compact && (
        <div className={styles.top}>
          <div className={styles.titles}>
            <h2 className={styles.songTitle}>{pkg.title || 'Untitled'}</h2>
            <p className={styles.meta}>{score.grooveLabel} · {score.keyName} · {score.bpm} BPM</p>
          </div>
          {variant === 'studio' && (
            <div className={styles.score} title={pkg.score.verdict}>
              <b>{pkg.score.total}</b><span>banger score</span>
            </div>
          )}
        </div>
      )}

      <div className={styles.words} aria-live="off">
        {started && line ? (
          <>
            <p className={styles.sectionTag}>{section?.label}</p>
            <p className={styles.now}>
              {line.words.map((w, i) => (
                <span key={i} data-sung={i <= cue.word || undefined} data-live={i === cue.word || undefined}>{w.text} </span>
              ))}
            </p>
            <p className={styles.next}>{next?.text ?? ' '}</p>
          </>
        ) : (
          <>
            <p className={styles.sectionTag}>{compact ? 'Hear it' : 'Lead hook'}</p>
            <p className={styles.now}><span data-sung>{compact ? 'The band already worked out the parts.' : hook ? `“${hook}”` : 'Ready when you are.'}</span></p>
            <p className={styles.next}>{compact ? `${score.grooveLabel} · ${score.keyName} · ${score.bpm} BPM` : variant === 'listener' ? 'Press play, and turn it up.' : 'Press play. The band has worked out the parts.'}</p>
          </>
        )}
      </div>

      <div className={styles.transport}>
        <button type="button" className={styles.play} onClick={() => void toggle()} aria-label={playLabel}>
          <span aria-hidden="true">{playing ? '❚❚' : '▶'}</span>
        </button>
        <div className={styles.track}>
          <div className={styles.wave}>
            <canvas ref={canvasRef} aria-hidden="true" />
            <input
              ref={seekRef}
              type="range"
              min={0}
              max={score.duration}
              step={0.1}
              defaultValue={0}
              aria-label="Seek"
              onChange={(e) => seek(Number(e.target.value))}
              onPointerUp={(e) => e.currentTarget.blur()}
            />
          </div>
          <div className={styles.clock}>
            <span ref={clockRef}>0:00</span>
            <span>{clockTime(score.duration)}</span>
          </div>
        </div>
      </div>

      {!compact && (
        <>
          <div className={styles.sections} role="group" aria-label="Jump to a section">
            {score.sections.map((s, i) => (
              <button
                key={i}
                type="button"
                className={styles.sectionBtn}
                data-kind={s.kind}
                data-on={(started && line?.section === i) || undefined}
                onClick={() => seek(s.start)}
              >
                {s.label}
              </button>
            ))}
          </div>
          {variant === 'studio' && <div className={styles.sendRow}>
            <SendButton pkg={pkg} />
            <button type="button" className={styles.video} onClick={makeClip}>🎬 Make a hook video</button>
          </div>}
          {variant === 'studio' && <div className={styles.mixer}>
            <div className={styles.stems} role="group" aria-label="Mixer">
              {STEM_CHIPS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={styles.stem}
                  data-stem={c.id}
                  aria-pressed={mix[c.id]}
                  onClick={() => toggleStem(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <button type="button" className={styles.wav} onClick={() => void download()} disabled={bounce === 'busy'}>
              {bounce === 'busy' ? 'Bouncing…' : bounce === 'error' ? 'Couldn’t bounce. Retry' : '⬇ Download WAV'}
            </button>
          </div>}
          <p className={styles.note}>
            A demo sketch, synthesized in your browser: the guide vocal hums the tune, it doesn’t
            pronounce the words.{variant === 'studio' && ' The WAV and the video match the mixer.'}
          </p>
        </>
      )}

      {problem && <p className={styles.problem} role="alert">{problem}</p>}

      {clipOpen && (
        <ClipMaker score={score} mix={mix} title={pkg.title || 'Untitled'} fileName={fileName} onClose={() => setClipOpen(false)} />
      )}

      {!compact && playing && offscreen && (
        <div className={styles.mini} data-dock={dock || undefined}>
          <button type="button" className={styles.miniPlay} onClick={() => void toggle()} aria-label="Pause">❚❚</button>
          <button
            type="button"
            className={styles.miniText}
            onClick={() => rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
            title="Back to the stage"
          >
            {line?.text ?? pkg.title}
          </button>
        </div>
      )}
    </section>
  );
}

function SendButton({ pkg }: { pkg: SongPackage }) {
  const link = useShareLink(pkg);
  if (link.ready && !link.token && !link.tooLong) return null; // the built-in example has no link
  const label = link.state === 'copied' ? '✓ Link copied' : link.state === 'failed' ? 'Couldn’t copy. Try again'
    : link.tooLong ? 'Too long for a link' : link.gift ? `${link.gift.pack.emoji} Send it to ${link.gift.who}` : '🔗 Send this song';
  return (
    <button type="button" className={styles.send} onClick={() => void link.share()} disabled={!link.token}>
      {label}
    </button>
  );
}

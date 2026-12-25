'use client';

// "Make a video" — records the hook as a vertical karaoke clip while the artist watches it
// play, then hands it to the phone's share sheet or a download. Opening it IS the gesture
// that starts the recording, so there's no second button to find.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SongScore } from '@/lib/hermes/band';
import type { StemMix } from '@/lib/hermes/bandPlayer';
import { CLIP_H, CLIP_W, recordClip, type Clip } from '@/lib/hermes/clipVideo';
import styles from './stage.module.css';

export default function ClipMaker({ score, mix, title, fileName, onClose }: {
  score: SongScore; mix: StemMix; title: string; fileName: string; onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [clip, setClip] = useState<(Clip & { url: string; file: File }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const record = useCallback(async () => {
    abortRef.current?.abort();
    const abort = abortRef.current = new AbortController();
    setClip(null); setProblem(null);
    const css = getComputedStyle(document.body);
    try {
      const made = await recordClip(canvasRef.current!, score, {
        title,
        display: css.getPropertyValue('--ff-display').trim() || 'sans-serif',
        body: css.fontFamily || 'sans-serif',
      }, {
        mix, signal: abort.signal,
        onProgress: (f) => { if (barRef.current) barRef.current.style.transform = `scaleX(${f})`; },
      });
      if (abort.signal.aborted) return;
      const file = new File([made.blob], `${fileName}-hook.${made.ext}`, { type: made.blob.type });
      setClip({ ...made, file, url: URL.createObjectURL(made.blob) });
    } catch (e) {
      if (abort.signal.aborted) return;
      console.warn('clip recording failed', e);
      setProblem('This browser couldn’t record the video. Try the current Chrome or Safari.');
    }
  }, [score, mix, title, fileName]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    void record();
    // Browsers stop drawing hidden tabs, so the picture would freeze while the music ran on.
    const hidden = () => {
      if (!document.hidden || !abortRef.current || abortRef.current.signal.aborted) return;
      abortRef.current.abort();
      setProblem((p) => p ?? 'Recording stopped because the page was hidden. Keep it on screen until it finishes.');
    };
    document.addEventListener('visibilitychange', hidden);
    return () => { document.removeEventListener('visibilitychange', hidden); abortRef.current?.abort(); };
  }, [record]);

  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip.url); }, [clip]);
  // Once it's finished there is nothing left for a hidden tab to spoil.
  useEffect(() => { if (clip) abortRef.current = null; }, [clip]);

  const canShare = !!clip && typeof navigator.canShare === 'function' && navigator.canShare({ files: [clip.file] });

  return (
    <dialog ref={dialogRef} className={styles.clip} aria-label="Hook video" onClose={onClose}>
      <div className={styles.clipHead}>
        <h3>{clip ? 'Your hook video' : problem ? 'No video yet' : 'Recording your hook'}</h3>
        <button type="button" className={styles.clipClose} onClick={() => dialogRef.current?.close()} aria-label={clip || problem ? 'Close' : 'Cancel recording'}>✕</button>
      </div>
      <div className={styles.clipFrame}>
        <canvas ref={canvasRef} width={CLIP_W} height={CLIP_H} hidden={!!clip} aria-hidden="true" />
        {clip && <video src={clip.url} controls playsInline loop aria-label={`Hook video for ${title}`} />}
        {!clip && !problem && <span className={styles.clipBar}><span ref={barRef} /></span>}
      </div>
      {problem ? (
        <>
          <p className={styles.problem} role="alert">{problem}</p>
          <button type="button" className={styles.wav} onClick={() => void record()}>Try again</button>
        </>
      ) : clip ? (
        <>
          <div className={styles.clipActions}>
            {canShare && (
              <button type="button" className={styles.send} onClick={() => { void navigator.share({ files: [clip.file] }).catch(() => {}); }}>
                Share video
              </button>
            )}
            <a className={styles.wav} href={clip.url} download={clip.file.name}>⬇ Save video</a>
          </div>
          {clip.ext === 'webm' && (
            <p className={styles.note}>This browser saves WebM, which some apps won’t take. Chrome and Safari save MP4.</p>
          )}
        </>
      ) : (
        <p className={styles.note} role="status">It records in real time, so keep this on screen until it finishes.</p>
      )}
    </dialog>
  );
}

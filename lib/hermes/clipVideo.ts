// The hook clip — a vertical karaoke video of the song's biggest moment, recorded in the
// browser from a canvas plus the band's own mix. No server, no dependencies: MediaRecorder
// encodes it in real time while the artist watches it play. Browser-only, import-safe.
//
// Laid out for TikTok / Reels / Shorts: nothing important sits in the bottom fifth or hard
// against the right edge, where those apps draw their own buttons.
import { clipWindow, lineIndexAt, type SongScore } from './band';
import { BandPlayer, type StemMix } from './bandPlayer';
import { wrapText } from './shareCard';

export const CLIP_W = 720;
export const CLIP_H = 1280;
const SITE = 'wifi-dj-meme.pages.dev';
const LEAD = 0.3, FADE = 0.7;
const INK = '243, 241, 251', AMBER = '#ffb14e', MAGENTA = '#d24bff', CYAN = '#36e0d4';

// MP4 first: it's what every social app accepts. Bare video/mp4 covers Safari.
const FORMATS = [
  'video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4;codecs=avc1.4D401F,mp4a.40.2', 'video/mp4',
  'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm',
];

export function clipFormat(): string | null {
  if (typeof MediaRecorder === 'undefined' || !BandPlayer.supported()) return null;
  if (typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
  return FORMATS.find((f) => MediaRecorder.isTypeSupported(f)) ?? null;
}

export interface ClipLook { title: string; display: string; body: string }

/** Paint the frame at song time `t`. `spectrum` is 0..1 per bar; lines past `end` aren't teased. */
export function drawClipFrame(g: CanvasRenderingContext2D, score: SongScore, look: ClipLook, t: number, spectrum: number[], end = score.duration): void {
  const W = CLIP_W, H = CLIP_H, left = 56, width = W - left - 104;
  const kick = (spectrum[0] ?? 0) * 0.6 + (spectrum[1] ?? 0) * 0.4;

  g.globalAlpha = 1; g.shadowBlur = 0;
  g.fillStyle = '#07070b'; g.fillRect(0, 0, W, H);
  const glow = (x: number, y: number, radius: number, rgb: string, a: number) => {
    const grad = g.createRadialGradient(x, y, 0, x, y, radius);
    grad.addColorStop(0, `rgba(${rgb}, ${a})`); grad.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
  };
  glow(W * (0.16 + 0.07 * Math.sin(t * 0.5)), H * 0.12, 620 + kick * 130, '255, 138, 61', 0.5);
  glow(W * (0.9 + 0.06 * Math.cos(t * 0.4)), H * 0.86, 760 + kick * 170, '139, 92, 255', 0.62);
  glow(W * 0.5, H * (0.55 + 0.03 * Math.sin(t * 0.7)), 480, '210, 75, 255', 0.1 + kick * 0.12);

  g.textBaseline = 'alphabetic'; g.textAlign = 'left';
  g.font = `700 46px ${look.display}`; g.fillStyle = `rgb(${INK})`;
  const title = wrapText(g, look.title, width).slice(0, 2);
  title.forEach((l, i) => g.fillText(l, left, 168 + i * 52));
  g.font = `600 24px ${look.body}`; g.fillStyle = AMBER;
  g.fillText(`${score.grooveLabel} · ${score.bpm} BPM`, left, 168 + title.length * 52 - 6);

  // The line being sung, as big as it goes between the title and the level bars.
  const mid = 905, top = 168 + title.length * 52 + 24, floor = mid - 112;
  const at = lineIndexAt(score, t), line = score.lines[at];
  if (line) {
    let size = 92, rows: string[][] = [];
    for (; size >= 40; size -= 6) {
      g.font = `700 ${size}px ${look.display}`;
      rows = wrapText(g, line.text, width).map((r) => r.split(' '));
      if (rows.length * size * 1.1 <= floor - top && rows.every((r) => g.measureText(r.join(' ')).width <= width)) break;
    }
    const step = size * 1.1, space = g.measureText(' ').width;
    let y = (top + floor - rows.length * step) / 2 + size * 0.9, n = 0;
    for (const row of rows) {
      let x = left;
      for (const word of row) {
        const cue = line.words[n], next = line.words[n + 1];
        const sung = !!cue && cue.start <= t, live = sung && !(next && next.start <= t) && t < line.end + 0.4;
        g.shadowColor = 'rgba(255, 150, 70, 0.8)'; g.shadowBlur = live ? 34 : 0;
        g.fillStyle = live ? AMBER : `rgba(${INK}, ${sung ? 1 : 0.34})`;
        g.fillText(word, x, y);
        x += g.measureText(word).width + space; n += 1;
      }
      y += step;
    }
    g.shadowBlur = 0;
    const after = score.lines[at + 1];
    if (after && after.start < end) {
      g.font = `500 28px ${look.body}`; g.fillStyle = `rgba(${INK}, 0.5)`;
      const [first, more] = wrapText(g, after.text, width);
      g.fillText(more ? `${first}…` : first, left, y - size * 0.9 + 44);
    }
  }

  const slot = width / spectrum.length;
  const ramp = g.createLinearGradient(left, 0, left + width, 0);
  ramp.addColorStop(0, AMBER); ramp.addColorStop(0.55, MAGENTA); ramp.addColorStop(1, CYAN);
  g.fillStyle = ramp;
  spectrum.forEach((v, i) => { const h = 6 + v * 92; g.fillRect(left + i * slot, mid - h / 2, slot - 5, h); });

  g.font = `700 26px ${look.display}`; g.fillStyle = `rgb(${INK})`;
  g.fillText('Made with HERMES', left, mid + 98);
  g.font = `500 24px ${look.body}`; g.fillStyle = CYAN;
  g.fillText(`Make yours: ${SITE}`, left, mid + 133);
}

export interface Clip { blob: Blob; ext: 'mp4' | 'webm'; seconds: number }

/** Record the song's hook onto `canvas`, audibly, in real time. Call from a user gesture. */
export async function recordClip(
  canvas: HTMLCanvasElement, score: SongScore, look: ClipLook,
  { mix, signal, onProgress }: { mix: StemMix; signal: AbortSignal; onProgress?: (fraction: number) => void },
): Promise<Clip> {
  const mimeType = clipFormat();
  const g = canvas.getContext('2d');
  if (!mimeType || !g) throw new Error('unsupported');
  const { start, end } = clipWindow(score);
  canvas.width = CLIP_W; canvas.height = CLIP_H;

  const player = new BandPlayer(score);
  player.setMix(mix);
  player.seek(start);
  const sound = player.captureStream(); // before any await: this opens the audio device
  let raf = 0, recorder: MediaRecorder | null = null;
  const bars = new Array<number>(28).fill(0);
  try {
    await Promise.all([document.fonts.load(`700 46px ${look.display}`), document.fonts.load(`600 24px ${look.body}`)]).catch(() => {});
    drawClipFrame(g, score, look, start, bars, end);
    const film = canvas.captureStream(30);
    const rec = recorder = new MediaRecorder(new MediaStream([...film.getVideoTracks(), ...sound.getAudioTracks()]), {
      mimeType, videoBitsPerSecond: 5_000_000, audioBitsPerSecond: 192_000,
    });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

    await new Promise<void>((resolve, reject) => {
      if (signal.aborted) { reject(new DOMException('cancelled', 'AbortError')); return; }
      signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
      rec.onerror = () => reject(new Error('recorder'));
      rec.onstop = () => resolve();
      const bins = new Uint8Array(player.analyser!.frequencyBinCount);
      let fading = false;
      const frame = () => {
        const t = player.mixTime;
        player.analyser!.getByteFrequencyData(bins);
        // The top half of the bins is mostly air, and music always slopes down towards it: spread
        // the busy part across the bars and level the slope, so every bar has room to move.
        for (let i = 0; i < bars.length; i++) {
          const x = i / bars.length;
          const v = bins[Math.floor(x ** 1.4 * bins.length * 0.6)] / 255;
          bars[i] = Math.max(0, Math.min(1, (v * (0.8 + x * 0.5) - 0.42) / 0.42)) ** 1.4;
        }
        drawClipFrame(g, score, look, Math.max(start, Math.min(t, end)), bars, end);
        onProgress?.(Math.max(0, Math.min(1, (t - start) / (end - start))));
        if (!fading && t >= end - FADE) { fading = true; player.fadeOut(FADE); }
        if (t >= end) { if (rec.state !== 'inactive') rec.stop(); return; }
        raf = requestAnimationFrame(frame);
      };
      player.play(LEAD).then(() => {
        if (signal.aborted) return;
        rec.start();
        raf = requestAnimationFrame(frame);
      }).catch(reject);
    });
    const type = mimeType.split(';')[0];
    return { blob: new Blob(chunks, { type }), ext: type === 'video/mp4' ? 'mp4' : 'webm', seconds: end - start };
  } finally {
    cancelAnimationFrame(raf);
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    player.dispose();
  }
}

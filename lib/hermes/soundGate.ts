// Browsers only let a page make sound after a tap, and only shortly after it. A context opened
// during the tap stays allowed, so a song that takes a few seconds to write can still start itself.
let warm: AudioContext | null = null;

/** Call inside the tap that asks for a song. */
export function warmUpSound(): void {
  if (typeof window === 'undefined' || typeof window.AudioContext !== 'function') return;
  try {
    warm ??= new AudioContext();
    void warm.resume().catch(() => {});
  } catch { warm = null; }
}

/** Whether a song may start by itself now. False when no tap allowed it (a reload, a link). */
export async function soundIsReady(): Promise<boolean> {
  const ctx = warm;
  if (!ctx) return false;
  if (ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
  return (ctx.state as string) === 'running';
}

/** Hand the allowed context to the player that will use it. */
export function takeWarmSound(): AudioContext | null {
  const ctx = warm;
  warm = null;
  return ctx;
}

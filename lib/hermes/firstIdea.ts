// The front page asks "What's your song about?" and the studio writes it. This carries the
// answer between the two pages: never in the URL, so no link can put a song in someone's
// vault, and only for a minute, so an old idea can't start itself later.
// Imports nothing, so the front page stays light.

export const IDEA_MAX = 300;
const KEY = 'hermes.firstIdea';
const FRESH_MS = 60_000;

/** 'demo' = play the finished example instead of writing something. */
export type FirstIdea = { theme: string } | 'demo';

export function leaveIdea(idea: FirstIdea, now = Date.now()): void {
  try { window.sessionStorage.setItem(KEY, JSON.stringify({ idea, at: now })); } catch { /* the studio opens empty */ }
}

/** Pick up the idea, once. */
export function takeIdea(now = Date.now()): FirstIdea | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(KEY);
    const { idea, at } = JSON.parse(raw);
    if (typeof at !== 'number' || now - at > FRESH_MS || now < at) return null;
    if (idea === 'demo') return 'demo';
    const theme = typeof idea?.theme === 'string' ? idea.theme.trim().slice(0, IDEA_MAX) : '';
    return theme ? { theme } : null;
  } catch {
    return null;
  }
}

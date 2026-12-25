import { describe, it, expect } from 'vitest';
import { RELOAD_ONCE } from '../../staleBuild';

function page(onLine = true) {
  let handler: (e: unknown) => void = () => {};
  const store = new Map<string, string>();
  const seen = { reloads: 0 };
  new Function('addEventListener', 'navigator', 'sessionStorage', 'location', RELOAD_ONCE)(
    (_: string, h: typeof handler) => { handler = h; }, { onLine },
    { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) },
    { reload: () => { seen.reloads++; } },
  );
  return { seen, fail: (tagName: string, src: string) => handler({ target: { tagName, src } }) };
}

describe('a page caught mid-update', () => {
  it('reloads once when one of the app’s own files is gone, and never loops', () => {
    const { seen, fail } = page();
    fail('SCRIPT', 'https://x.dev/_next/static/chunks/1.js');
    fail('SCRIPT', 'https://x.dev/_next/static/chunks/1.js');
    expect(seen.reloads).toBe(1);
  });
  it('ignores other failures, and phones with no signal', () => {
    const { seen, fail } = page();
    fail('IMG', 'https://x.dev/_next/static/a.png');
    fail('SCRIPT', 'https://static.cloudflareinsights.com/beacon.min.js');
    expect(seen.reloads).toBe(0);
    const off = page(false);
    off.fail('SCRIPT', 'https://x.dev/_next/static/chunks/1.js');
    expect(off.seen.reloads).toBe(0);
  });
});

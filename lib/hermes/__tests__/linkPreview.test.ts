// The link-preview Pages Function (functions/hermes.ts), called with a fake Pages context.
// Its first duty is to never get between a visitor and the song.
import { describe, it, expect, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { onRequestGet } from '../../../functions/hermes';
import { songPreview, withPreview } from '../../../functions/_lib/preview';
import { OCCASION_PACKS } from '../occasionPacks';
import { decodeShare, encodeShare } from '../shareLink';
import type { SongInputs } from '../types';

const INPUTS: SongInputs = {
  title: 'Neon Gospel', theme: 'finding faith after the divorce', mood: 'defiant', genre: 'synthwave gospel',
  tempoMin: 120, tempoMax: 138, voice: '', audience: 'the sleepless', doNotUse: [], references: '', structure: 'full-song',
};
const PAGE = '<!DOCTYPE html><html><head><meta charSet="utf-8"/><title>HERMES</title><meta property="og:title" content="generic"/></head><body>app</body></html>';
const page = (init: ResponseInit = {}) => new Response(PAGE, { headers: { 'content-type': 'text/html; charset=utf-8', etag: '"static"', 'x-kept': '1' }, ...init });
const visit = (query: string, env: { OG_UNFURL?: string } = { OG_UNFURL: '1' }, res = page()) =>
  onRequestGet({ request: new Request(`https://x.test/hermes${query}`), env, next: async () => res });
const token = (inputs: Partial<SongInputs> = {}, edits = {}) => encodeShare({ ...INPUTS, ...inputs }, 7, edits);
const preview = (inputs: Partial<SongInputs> = {}, edits = {}) => songPreview(decodeShare(token(inputs, edits))!);

describe('link previews — /hermes', () => {
  it('hands back the static page untouched when switched off, not a song, or not a page', async () => {
    for (const [query, env, res] of [
      [`?s=${token()}`, {}, page()], [`?s=${token()}`, { OG_UNFURL: 'true' }, page()],
      ['', undefined, page()], ['?s=', undefined, page()], ['?s=%%%garbage', undefined, page()], [`?s=${'A'.repeat(13_000)}`, undefined, page()],
      [`?s=${token()}`, undefined, page({ status: 404 })], [`?s=${token()}`, undefined, new Response(PAGE, { headers: { 'content-type': 'image/png' } })],
    ] as const) {
      const out = await visit(query, env, res);
      expect(out).toBe(res);
      expect(await out.text()).toBe(PAGE);
    }
  });

  it('adds the song to the page head, once, and leaves the rest alone', async () => {
    const t = token({}, { hook: 'Leave the neon on' });
    const res = await visit(`?s=${t}&studio=1`);
    const html = await res.text();
    expect(html).toContain('<meta property="og:title" content="“Neon Gospel”"/>');
    expect(html).toContain('Leave the neon on');
    expect(html).toContain('<meta property="og:image" content="https://x.test/og/song.jpg"/>');
    expect(html).toContain(`<meta property="og:url" content="https://x.test/hermes?s=${t}"/>`);
    expect(html.match(/og:title/g)).toHaveLength(1);
    expect(html).not.toContain('generic');
    expect(html.replace(/<meta (property|name)="(og|twitter):[^>]*>/g, '')).toBe(PAGE.replace(/<meta property="og:[^>]*>/, ''));
    expect(res.headers.get('etag')).toBeNull();
    expect(res.headers.get('x-kept')).toBe('1');
  });

  it('still serves the page if building the preview fails', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = page();
    vi.spyOn(res, 'text').mockRejectedValue(new Error('boom'));
    expect(await (await visit(`?s=${token()}`, undefined, res)).text()).toBe(PAGE);
    quiet.mockRestore();
  });
});

describe('link previews — what they say', () => {
  it('names the song, or quotes its hook when it has no title', () => {
    expect(preview({}, { title: 'Renamed' }).title).toBe('“Renamed”');
    expect(preview({ title: '' }, { hook: 'Leave the neon on' })).toMatchObject({ title: '“Leave the neon on”', description: 'Synthwave gospel, made with HERMES. Open it and press play.' });
    expect(preview({ title: '', genre: '' })).toMatchObject({ title: 'Someone sent you a song', description: 'Open it and press play.' });
  });

  it('never repeats the private brief', () => {
    for (const p of [preview(), preview({ title: '' }), preview({ occasion: 'birthday', audience: 'Mom' })]) {
      expect(JSON.stringify(p)).not.toMatch(/divorce|defiant|sleepless/);
    }
  });

  it('frames a gift, with a picture for every occasion', () => {
    expect(preview({ occasion: 'anniversary', audience: 'Mom' }).title).toBe('💍 An Anniversary song for Mom');
    expect(existsSync('public/og/song.jpg')).toBe(true);
    for (const pack of OCCASION_PACKS) {
      const p = preview({ occasion: pack.id, audience: 'Mom' });
      expect(existsSync(`public${p.image}`), `${p.image} — run node scripts/make-og-cards.mjs`).toBe(true);
    }
  });

  it('escapes hostile text and caps its length', () => {
    const p = preview({ title: '"/><script>alert(1)</script> $& $`' }, { hook: '😀'.repeat(149) });
    const html = withPreview(PAGE, p, 'https://x.test/hermes?s=1');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&quot;/&gt;&lt;script&gt;alert(1)&lt;/script&gt; $&amp; $`');
    expect([...p.description].length).toBeLessThan(260);
    expect(p.description).toContain('😀…”');
  });
});

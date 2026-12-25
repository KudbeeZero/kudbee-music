// GET /hermes → the same static page as always. When it's a shared song (?s=) and the
// founder has switched previews on, the song's title, hook and picture are added to the
// <head> so chat apps can show them. See docs/og-unfurl.md.
//
// OFF BY DEFAULT: without OG_UNFURL=1 in the Pages project this returns the static page
// untouched, so merging it cannot change what anyone sees. It also steps aside for bad
// tokens and errors: a missing preview is fine, a broken song link is not.
import { decodeShare } from '../lib/hermes/shareLink';
import { songPreview, withPreview } from './_lib/preview';

// The slice of the Pages Functions context used here (no @cloudflare/workers-types dep).
interface Context { request: Request; env?: { OG_UNFURL?: string }; next: () => Promise<Response> }

export const onRequestGet = async ({ request, env, next }: Context): Promise<Response> => {
  const page = await next();
  if (env?.OG_UNFURL !== '1' || page.status !== 200) return page;
  const url = new URL(request.url);
  const token = url.searchParams.get('s');
  const song = token && decodeShare(token);
  if (!song || !page.headers.get('content-type')?.includes('text/html')) return page;

  const original = page.clone();
  try {
    const html = withPreview(await page.text(), songPreview(song), `${url.origin}/hermes?s=${encodeURIComponent(token)}`);
    const headers = new Headers(page.headers);
    headers.delete('etag'); // it names the untouched file
    headers.delete('content-length');
    return new Response(html, { status: 200, headers });
  } catch (e) {
    console.error('link preview failed', e);
    return original;
  }
};

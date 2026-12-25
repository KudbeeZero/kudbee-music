// What a shared song looks like when its link is pasted into a chat. Pure string building,
// no network and no song engine: everything shown comes out of the link itself, which is
// untrusted (decodeShare sanitizes and caps it, `esc` escapes it).
//
// Not a route: Cloudflare only routes modules that export an onRequest* handler.
import type { SharedSong } from '../../lib/hermes/shareLink';
import { findOccasionPack, giftSongName } from '../../lib/hermes/occasionPacks';

export interface Preview { title: string; description: string; image: string; alt: string }

const line = (s: string | undefined, cap: number): string => {
  const flat = [...(s ?? '').replace(/\s+/g, ' ').trim()]; // by character, so an emoji is never cut in half
  return flat.length > cap ? `${flat.slice(0, cap - 1).join('').trimEnd()}…` : flat.join('');
};

/** The brief (theme, mood, audience notes) is deliberately left out: it's what the artist told
 *  the brain, not what they chose to send. Only a gift names who it's for. */
export function songPreview(song: SharedSong): Preview {
  const pack = findOccasionPack(song.inputs.occasion);
  const who = line(song.inputs.audience, 40);
  const title = line(song.edits?.title ?? song.inputs.title, 80);
  const hook = line(song.edits?.hook, 140);
  const quoted = hook && `“${hook}”`;
  if (pack && who) {
    const name = giftSongName(pack);
    return {
      title: `${pack.emoji} ${name} for ${who}`,
      description: [quoted, 'Open it and press play.'].filter(Boolean).join(' '),
      image: `/og/gift-${pack.id}.jpg`, alt: `${name}. Press play.`,
    };
  }
  const genre = line(song.inputs.genre, 40);
  return {
    title: title ? `“${title}”` : quoted || 'Someone sent you a song',
    description: [title && quoted, genre && `${genre[0].toUpperCase()}${genre.slice(1)}, made with HERMES.`, 'Open it and press play.'].filter(Boolean).join(' '),
    image: '/og/song.jpg', alt: 'A song made with HERMES. Press play.',
  };
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Put the song's preview tags in the page's <head>, replacing any generic ones. */
export function withPreview(html: string, p: Preview, pageUrl: string): string {
  const image = new URL(p.image, pageUrl).toString();
  const tags = [
    ['property', 'og:type', 'website'], ['property', 'og:site_name', 'HERMES'],
    ['property', 'og:url', pageUrl], ['property', 'og:title', p.title], ['property', 'og:description', p.description],
    ['property', 'og:image', image], ['property', 'og:image:type', 'image/jpeg'],
    ['property', 'og:image:width', '1200'], ['property', 'og:image:height', '630'], ['property', 'og:image:alt', p.alt],
    ['name', 'twitter:card', 'summary_large_image'], ['name', 'twitter:title', p.title],
    ['name', 'twitter:description', p.description], ['name', 'twitter:image', image],
  ].map(([attr, key, value]) => `<meta ${attr}="${key}" content="${esc(value)}"/>`).join('');
  return html
    .replace(/<meta (?:property="og:|name="twitter:)[^>]*>/g, '')
    .replace('</head>', () => `${tags}</head>`); // a function, so "$&" in a title stays text
}

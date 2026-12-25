#!/usr/bin/env node
// Draw the pictures chat apps show next to a shared song: one for any song, one per
// occasion pack. $0, no new deps: Playwright's Chromium (already a dependency) screenshots
// a page in the site's own fonts and palette. Chat apps ignore SVG, hence JPEG; the song's
// title and hook travel as text beside the picture (functions/_lib/preview.ts).
//
//   node scripts/make-og-cards.mjs      # rerun after adding an occasion pack
//
// Writes: public/og/song.jpg, public/og/gift-<pack id>.jpg (1200×630).

import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdir, readFile, stat } from 'node:fs/promises';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packs = JSON.parse(await readFile(join(root, 'brain/occasionPacks.json'), 'utf8'));
const font = (await readFile(join(root, 'app/fonts/SpaceGrotesk-700.woff2'))).toString('base64');

const cards = [
  { file: 'song.jpg', headline: 'Press play.' },
  ...packs.map((p) => ({
    file: `gift-${p.id}.jpg`, emoji: p.emoji,
    headline: `${/^[aeiou]/i.test(p.label) ? 'An' : 'A'} ${p.label} song`,
  })),
];

// A fixed waveform: loud hook in the middle, amber to cyan like the player.
const bars = Array.from({ length: 52 }, (_, i) => {
  const x = i / 51;
  const h = 20 + 118 * (0.35 + 0.65 * Math.sin(Math.PI * x)) * Math.abs(0.55 + 0.45 * Math.sin(i * 2.4) * Math.cos(i * 0.9));
  return `<i style="height:${h.toFixed(0)}px"></i>`;
}).join('');

const html = ({ headline, emoji }) => `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Display; font-weight: 700; src: url(data:font/woff2;base64,${font}) }
* { box-sizing: border-box; margin: 0 }
body { width: 1200px; height: 630px; overflow: hidden; color: #f3f1fb; font: 700 40px Display, 'Noto Color Emoji';
  background: radial-gradient(circle at 12% 0, rgba(255,138,61,.55), transparent 48%),
    radial-gradient(circle at 92% 100%, rgba(139,92,255,.75), transparent 55%),
    radial-gradient(circle at 62% 30%, rgba(210,75,255,.28), transparent 45%), #07070b;
  padding: 64px 72px; display: flex; flex-direction: column; justify-content: space-between }
.brand { display: flex; align-items: center; gap: 20px }
.brand b { width: 64px; height: 64px; display: grid; place-items: center; border-radius: 16px; color: #170d04; background: linear-gradient(135deg, #ffb14e, #ff8a3d) }
h1 { font-size: 104px; line-height: 1.02; letter-spacing: -.02em; max-width: ${emoji ? 760 : 1056}px; text-wrap: balance }
.emoji { position: absolute; right: 84px; top: 84px; font-size: 230px; line-height: 1 }
.player { display: flex; align-items: center; gap: 36px }
.play { flex: none; width: 138px; height: 138px; border-radius: 50%; display: grid; place-items: center;
  background: linear-gradient(135deg, #ffb14e, #ff8a3d); box-shadow: 0 0 60px rgba(255,160,70,.6) }
.wave { flex: 1; height: 138px; display: flex; align-items: center; justify-content: space-between
}
.wave i { width: 10px; border-radius: 5px }
</style><div class="brand"><b>H</b>HERMES</div>${emoji ? `<div class="emoji">${emoji}</div>` : ''}
<h1>${headline}</h1>
<div class="player"><div class="play"><svg width="56" height="64" viewBox="0 0 56 64"><path d="M8 4v56l46-28z" fill="#170d04" stroke="#170d04" stroke-width="6" stroke-linejoin="round"/></svg></div>
<div class="wave">${bars}</div></div>`;

await mkdir(join(root, 'public/og'), { recursive: true });
// Cloud sessions ship a chromium that may not match the pinned playwright build — use it.
const PREINSTALLED = '/opt/pw-browsers/chromium';
const browser = await chromium.launch(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  for (const card of cards) {
    await page.setContent(html(card));
    // Colour each bar by its place along the gradient.
    await page.evaluate(async () => {
      await document.fonts.ready;
      const stops = [[255, 177, 78], [210, 75, 255], [54, 224, 212]];
      [...document.querySelectorAll('.wave i')].forEach((b, i, all) => {
        const x = (i / (all.length - 1)) * 2, k = Math.min(1, Math.floor(x)), f = x - k;
        b.style.background = `rgb(${stops[k].map((c, j) => Math.round(c + (stops[k + 1][j] - c) * f)).join()})`;
      });
    });
    const path = join(root, 'public/og', card.file);
    await page.screenshot({ path, type: 'jpeg', quality: 88 });
    console.log(`✓ public/og/${card.file} (${Math.round((await stat(path)).size / 1024)} KB)`);
  }
} finally {
  await browser.close();
}

# Link previews for shared songs (Cloudflare Pages Function)

**Status: built, OFF until the founder sets `OG_UNFURL=1`.** With it unset, `/hermes` serves
the same static page as always. See [Turning it on](#turning-it-on).

## What it does

Paste a share link into a chat app and it shows the song: its title, its hook, and a picture
with a play button. Gifts say who they're for ("🎄 A Christmas song for Mom") and get their own
picture. The links themselves don't change, so ones already sent get previews too.

| Piece | File |
|---|---|
| `GET /hermes` — adds the song's tags to the static page's `<head>` | `functions/hermes.ts` |
| What the preview says, and the tags (pure, unit-tested) | `functions/_lib/preview.ts` |
| The pictures: one for any song, one per occasion pack | `public/og/*.jpg` ← `node scripts/make-og-cards.mjs` |
| Tests | `lib/hermes/__tests__/linkPreview.test.ts` |

## Choices worth knowing

- **It steps aside.** Switched off, no `?s=`, a bad token, or any error: the visitor gets the
  untouched page. A missing preview is fine; a broken song link is not.
- **The brain doesn't run at the edge.** Everything shown comes out of the link. New links carry
  their hook for this reason (`shareTokenFor`); older ones show title and genre.
- **The brief stays private.** Theme and mood are what the artist told the brain, not what they
  chose to send, so the preview never repeats them. (They are still inside the link's token.)
- **The picture is the same for every song of its kind.** The title and hook are text beside it.
  An earlier, never-activated version drew a per-song SVG at `/og`, but
  chat apps generally ignore SVG pictures
  and drawing a real image per song would need a new dependency. It also needed share links to
  switch to `/s/<token>`, which would have broken every link while the switch was off. Both
  routes are gone.
- **Every `/hermes` visit now counts as a function request** (Cloudflare's free plan has a daily
  limit). Past the limit, Pages by default
  [skips the function and serves the static page](https://developers.cloudflare.com/pages/functions/pricing/).

## Turning it on

1. Cloudflare dashboard → Workers & Pages → `wifi-dj-meme` → Settings → Variables and Secrets.
2. Add `OG_UNFURL` with the value `1`. Choose type **Secret**: it isn't one, but projects with a
   `wrangler.jsonc`, like this one, may only accept secrets in the dashboard.
   Set it for **Preview** first to try it on a branch, then for **Production**.
3. Redeploy (Deployments → ⋯ → Retry deployment). Variables only reach new deployments.
4. Paste a song link into a chat. Apps remember old previews, so use a link you haven't sent.

To turn it off, delete the variable and redeploy.

## Trying it locally

`STATIC_EXPORT=1 npm run web:build`, then
`npx wrangler pages dev out --binding OG_UNFURL=1` and view source on `/hermes?s=<token>`.

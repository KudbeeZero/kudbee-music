# Sharing a song — the link and the card

HERMES is a static, $0, client-only brain. Three ways to share a song come out of that,
and all of them run entirely in the browser — no server, no API key, no wall-clock, nothing to
pay for.

## 1. The deterministic share **link** (`lib/hermes/shareLink.ts`)

Because generation is a hard determinism contract — same inputs + same seed ⇒
byte-identical song — a whole song fits in a URL:

```
/hermes?s=<base64url token of { inputs, seed, edits? }>
```

Open it and you land on a **listening page** (`SharedSong.tsx`): the song ready to play, its
lyrics, and "Make your own song". "Watch the brain write this one" opens it in the studio;
adding `&studio=1` to a link goes there directly. Listening saves nothing to the visitor's
vault, and a song someone else sent never trains their taste.

Inputs + seed only reproduce the *first draft*, so anything changed since (lyrics, lead hook,
title) travels in the token as `edits`. `shareTokenFor()` in `sharedSong.ts` rebuilds the
draft, carries only the differences, then opens its own token to check the result matches. If
it can't (no seed, or lyrics too long for a URL) there is no link, never a wrong one.

The token is untrusted
input, so `decodeShare` caps its length, rejects unknown versions, strips
prototype-pollution keys, and coerces every field; it can never throw. 100% static.

## 2. The downloadable share **card** (`lib/hermes/shareCard.ts`)

A client-side, `<canvas>`-rendered **PNG** (1200×630, the OG aspect) of the song's brain
trace — the screenshot you post next to the link:

- a compact echo of the **Brain Scan heat-map** (each region drawn at its Brain-Scan
  position, in the same left=cyan / right=magenta / center=amber palette);
- the **lead hook**, quoted;
- the **banger score** `NN / 100` + the A&R verdict;
- the receipt: **"$0 · no API key · deterministic"** + the song title.

Drawing is a pure function of the `SongPackage` (via `buildTrace`) — no randomness, no
clock — so the same song always produces the same card. It renders in the browser and
triggers a normal file download (`<slug>-hermes-card.png`) via a temporary `<a>`, the
same idiom as the JSON export. The `⬇ Share card` button lives next to `🔗 Share` in
`SongPackageView`.

> Font note: canvas can't easily load the app's self-hosted Space Grotesk woff2, so the
> card falls back to a bold web-safe stack (`"Space Grotesk", system sans`). Text is
> measured + wrapped defensively so metric differences never overflow the card.

## 3. The hook **video** (`lib/hermes/clipVideo.ts`)

"Make a hook video" records the song's biggest hook (12–30s, cut on bar lines) as a 720×1280
karaoke clip: a canvas plus the Band's own mix, encoded by the browser's MediaRecorder in real
time while you watch. Chrome and Safari save MP4; browsers that can't save WebM and say so.
Phones that can share files get the share sheet. Nothing is uploaded.

## What is **not** static: auto-unfurling OG images

When you paste a link into Twitter/X, Discord, iMessage, etc., the platform fetches the
page and reads its `<meta property="og:image">` to render a preview. A **dynamic,
per-song** OG image — one that shows *this* song's hook and score in the unfurl — can't
come from a purely static export, because the crawler wants a distinct image URL per
token and won't run our client JS.

That needs a tiny **edge function** (being built separately as a Cloudflare Pages
Function) that reads the `?s=` token and returns a rendered image — a few milliseconds of
compute per request, still effectively free on the Pages free tier, but no longer *zero*
infrastructure. It's an enhancement, not a dependency.

The **client-rendered share card above is the static-friendly version**: it gives you the
same receipt image with no server at all — you just attach it to the post yourself
instead of the platform auto-generating it. Honest tradeoff: manual attach, $0 forever.

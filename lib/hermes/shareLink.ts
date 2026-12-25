// Deterministic share links — the "HERMES Live" viral loop. Because generation is
// a hard determinism contract (same inputs + same seed ⇒ byte-identical song, see
// ARCHITECTURE.md), a song can be shared as a tiny URL that REPRODUCES it exactly:
// "here's the song my brain wrote — click to watch it think." Fully client-side,
// $0, no server, no dependency. The decoded token is UNTRUSTED input from a URL, so
// decodeShare sanitizes every field (the same discipline as the vault-import
// hardening) and can never throw or pollute the prototype.
import type { SongInputs, SongStructure, RhymeSchemeId } from './types';
import { RHYME_SCHEME_IDS } from './types';
import { CURRENT_WRITER, type WriterVersion } from './writers';
import { isValidOccasionId, findOccasionPack, giftSongName } from './occasionPacks';

/** Bumped if the token layout changes; decodeShare rejects unknown versions. */
const SHARE_VERSION = 1;
/** A share token longer than this is refused outright (defense against abuse). Roomy
 *  enough for a full edited lyric, still well under the 16KB URL limit at the edge. */
export const MAX_TOKEN_LEN = 12_000;
/** Free-text fields are capped (mirrors the pipeline's TEXT_CAP) before they hit state. */
const TEXT_CAP = 2000;
const LYRICS_CAP = 8000;

/** What the artist changed after generation. Inputs + seed only reproduce the FIRST draft,
 *  so anything rewritten since has to travel in the link itself. */
export interface ShareEdits { title?: string; hook?: string; lyrics?: string }
export interface SharedSong {
  inputs: SongInputs;
  seed: number;
  edits?: ShareEdits;
  /** Which local writer wrote it. Links from before there was a choice carry none: writer 1. */
  writer?: WriterVersion;
}

const STRUCTURES: SongStructure[] = ['hook-first', 'verse-first', 'radio-edit', 'short-form', 'full-song'];
const DANGEROUS = new Set(['__proto__', 'constructor', 'prototype']);

// ---- base64url, working in both the browser and Node (tests) --------------------
function toB64Url(s: string): string {
  const b64 = typeof Buffer !== 'undefined'
    ? Buffer.from(s, 'utf8').toString('base64')
    : btoa(unescape(encodeURIComponent(s)));
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64Url(t: string): string {
  const b64 = t.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((t.length + 3) % 4);
  return typeof Buffer !== 'undefined'
    ? Buffer.from(b64, 'base64').toString('utf8')
    : decodeURIComponent(escape(atob(b64)));
}

// ---- small coercers (self-contained; storage.ts's aren't exported) --------------
const str = (v: unknown): string => (typeof v === 'string' ? v.slice(0, TEXT_CAP) : '');
const numOr = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clampTempo = (v: unknown, d: number): number => Math.max(40, Math.min(260, Math.round(numOr(v, d))));

/** Rebuild a safe SongInputs from an untrusted decoded object. Never throws; strips
 *  dangerous keys, coerces every field, clamps tempo, caps text. runPipeline
 *  re-normalizes too, so this is defense-in-depth at the state boundary. */
function sanitizeInputs(raw: unknown): SongInputs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  let tempoMin = clampTempo(r.tempoMin, 120);
  let tempoMax = clampTempo(r.tempoMax, 160);
  if (tempoMin > tempoMax) [tempoMin, tempoMax] = [tempoMax, tempoMin];
  const doNotUse = Array.isArray(r.doNotUse)
    ? r.doNotUse.filter((w): w is string => typeof w === 'string').map((w) => w.slice(0, 100)).slice(0, 64)
    : [];
  const structure = STRUCTURES.includes(r.structure as SongStructure) ? (r.structure as SongStructure) : 'full-song';
  return {
    title: str(r.title), theme: str(r.theme), mood: str(r.mood), genre: str(r.genre),
    tempoMin, tempoMax, voice: str(r.voice), audience: str(r.audience),
    doNotUse, references: str(r.references), structure,
    ...(typeof r.culture === 'string' ? { culture: str(r.culture) } : {}),
    ...(r.rhymeTemp === 'tight' || r.rhymeTemp === 'balanced' || r.rhymeTemp === 'loose'
      ? { rhymeTemp: r.rhymeTemp } : {}),
    // Dropping this field silently broke reproduction for any pattern-pack song
    // (an ABAB share reproduced as AABB for the recipient). Whitelist-validated,
    // same as structure/rhymeTemp — a hostile value is dropped, never passed on.
    ...(RHYME_SCHEME_IDS.includes(r.rhymeScheme as RhymeSchemeId)
      ? { rhymeScheme: r.rhymeScheme as RhymeSchemeId } : {}),
    // Same whitelist discipline — a shared "Song Gift" must carry its Occasion Pack
    // through the link so the recipient sees the same dedication + imagery.
    ...(isValidOccasionId(r.occasion) ? { occasion: r.occasion } : {}),
  };
}

/** Untrusted text → plain printable text: no control characters (newlines optional), capped. */
function cleanText(v: unknown, cap: number, multiline = false): string | undefined {
  if (typeof v !== 'string') return undefined;
  const flat = v.replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g : /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .slice(0, cap).trim();
  return flat || undefined;
}

function sanitizeEdits(raw: unknown): ShareEdits | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const title = cleanText(r.t, 200), hook = cleanText(r.h, 300), lyrics = cleanText(r.l, LYRICS_CAP, true);
  if (!title && !hook && !lyrics) return undefined;
  return { ...(title ? { title } : {}), ...(hook ? { hook } : {}), ...(lyrics ? { lyrics } : {}) };
}

/** Encode a song's inputs + seed (plus any later edits) into a compact, URL-safe token. */
export function encodeShare(inputs: SongInputs, seed: number, edits?: ShareEdits): string {
  const e = edits && sanitizeEdits({ t: edits.title, h: edits.hook, l: edits.lyrics });
  const payload = {
    v: SHARE_VERSION, i: sanitizeInputs(inputs), s: (Number.isFinite(seed) ? seed : 0) >>> 0, w: CURRENT_WRITER,
    ...(e ? { e: { t: e.title, h: e.hook, l: e.lyrics } } : {}),
  };
  return toB64Url(JSON.stringify(payload));
}

/**
 * Decode a share token back to { inputs, seed, edits? }, or null if it's malformed,
 * oversized, or the wrong version. Never throws. The JSON.parse reviver drops
 * prototype-pollution keys; sanitizeInputs coerces the rest.
 */
export function decodeShare(token: string): SharedSong | null {
  if (typeof token !== 'string' || !token || token.length > MAX_TOKEN_LEN) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(fromB64Url(token), (key, value) => (DANGEROUS.has(key) ? undefined : value));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const p = parsed as Record<string, unknown>;
  if (p.v !== SHARE_VERSION) return null;
  const edits = sanitizeEdits(p.e);
  const writer: WriterVersion = numOr(p.w, 1) >= 2 ? 2 : 1;
  return { inputs: sanitizeInputs(p.i), seed: numOr(p.s, 0) >>> 0, writer, ...(edits ? { edits } : {}) };
}

/** Build the full shareable URL for a token. Origin defaults to the current page. It opens
 *  the listening page; add `&studio=1` to land in the studio and watch the brain write it. */
export function shareUrl(token: string, origin?: string): string {
  const base = origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  return `${base}/hermes?s=${token}`;
}

/** Song Gifts (phase 2): when a package carries an Occasion Pack + a dedicated
 *  audience name, the clipboard text becomes a one-line gift message instead of a
 *  bare URL — "here's what this link IS" is the whole point of a gift link. Falls
 *  back to the plain URL for a regular (non-gift) song. */
export function giftMessage(inputs: SongInputs, url: string): string {
  const who = inputs.audience.trim();
  const pack = findOccasionPack(inputs.occasion);
  if (!pack || !who) return url;
  return `${pack.emoji} ${giftSongName(pack)} for ${who} — open it and press play: ${url}`;
}

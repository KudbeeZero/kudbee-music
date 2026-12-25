'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { SongInputs, SongPackage, AgentOutput, HookOption, CritiqueKey } from '@/lib/hermes/types';
import { AGENT_DEFINITIONS } from '@/lib/hermes/agents';
import { runPipeline } from '@/lib/hermes/pipeline';
import { mockProviders } from '@/lib/hermes/providers/mockProviders';
import { createClaudeLyricsProvider, ClaudeProviderError } from '@/lib/hermes/providers/claudeLyricsProvider';
import { getClaudeKey, claudeEngineReady } from '@/lib/hermes/claudeKey';
import { singHook, withLyrics } from '@/lib/hermes/rescore';
import { keywords } from '@/lib/hermes/text';
import { listSongs, saveSong, getSong, deleteSong, duplicateSong, renameSong, recordRecentlyViewed, priorSongsForOriginality, loadBannedWords, saveBannedWords, listAlbums, saveAlbum, deleteAlbum, loadTaste, recordTaste, type Taste } from '@/lib/hermes/storage';
import { allAvoidWords, newLearnedExclusions } from '@/lib/hermes/memory';
import { diffEdit } from '@/lib/hermes/edits';
import { demoSong } from '@/lib/hermes/exampleSong';
import type { Album } from '@/lib/hermes/album';
import type { ExpansionPack } from '@/lib/hermes/expansionPacks';
import SongLabForm from './SongLabForm';
import AgentBoard from './AgentBoard';
import Council from './Council';
import SongPackageView from './SongPackageView';
import SongWords from './SongWords';
import Fold from './Fold';
import SongStage from './SongStage';
import SharedSong from './SharedSong';
import Studio from './Studio';
import BottomNav from './BottomNav';
import YourAgent from './YourAgent';
import BangerScoreCard from './BangerScoreCard';
import UniquenessReportView from './UniquenessReport';
import VaultDrawer from './VaultDrawer';
import ProfileMenu from './ProfileMenu';
import RecommendationsPanel from './RecommendationsPanel';
import ArtistCard from './ArtistCard';
import Rack from './Rack';
import AlbumView from './AlbumView';
import LyricLab from './LyricLab';
import LyricTimingEditor from './LyricTimingEditor';
import BrainScan from './BrainScan';
import VoiceMirror from './VoiceMirror';
import { createNervousSystem, signalForAgent, type Signal } from '@/lib/hermes/nervousSystem';
import { createWorkingMemory } from '@/lib/hermes/workingMemory';
import { brainHeat } from '@/lib/hermes/heat';
import { deriveEmotion } from '@/lib/hermes/emotion';
import { voiceMirror } from '@/lib/hermes/becomingYou';
import { currentProfile, isDevEntryAllowed, renameProfile, signInAs, signInGuest, signOut, type Profile } from '@/lib/hermes/identity';
import { savedAccounts } from '@/lib/hermes/accounts';
import { takeIdea } from '@/lib/hermes/firstIdea';
import { soundIsReady, warmUpSound } from '@/lib/hermes/soundGate';
import { BLANK_BRIEF, readyBrief, takesOf } from '@/lib/hermes/sounds';
import { decodeShare, type SharedSong as SharedLink } from '@/lib/hermes/shareLink';
import { applyShareEdits, openShared } from '@/lib/hermes/sharedSong';
import { findOccasionPack, type OccasionPack } from '@/lib/hermes/occasionPacks';
import { useDevice } from './useDevice';
import WelcomeGate from '../auth/WelcomeGate';
import authStyles from '../auth/auth.module.css';
import styles from './hermes.module.css';
import fold from './folds.module.css';

type FoldId = 'idea' | 'review' | 'release' | 'studio' | 'brain' | 'you';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function HermesHitFactory() {
  // Device intelligence — "recognizes what phone or browser and it adjusts". The
  // profile/adaptations land as data- attributes on the shell so the CSS can key
  // CAPABILITY-driven rules (touch, form factor, animation budget) instead of only
  // viewport width — a landscape phone at 852px still gets 44px touch targets.
  const device = useDevice();
  // identity gate — null until hydrated (client-only, avoids SSR mismatch)
  const [profile, setProfile] = useState<Profile | null>(null);
  const [identityReady, setIdentityReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [outputs, setOutputs] = useState<Record<string, AgentOutput>>({});
  const [pkg, setPkg] = useState<SongPackage | null>(null);
  const [vault, setVault] = useState<SongPackage[]>([]);
  const [vaultOpen, setVaultOpen] = useState(false);
  const [banned, setBanned] = useState<string[]>(() => allAvoidWords());
  const [showAvoid, setShowAvoid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [engineNotice, setEngineNotice] = useState<string | null>(null);
  const [albums, setAlbums] = useState<Album[]>([]);
  const [albumOpen, setAlbumOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [preset, setPreset] = useState<Partial<{ genre: string; mood: string; references: string }> | null>(null);
  const [taste, setTaste] = useState<Taste | undefined>(undefined);
  // words just auto-excluded this session (cut twice in an edit) — surfaced as a
  // visible, undo-able notice so learning never silently overrides the artist.
  const [autoExcluded, setAutoExcluded] = useState<string[]>([]);
  // True when the last vault write didn't land (localStorage full/unavailable) — the
  // song on screen would silently vanish on reload, so the user gets an honest banner.
  const [vaultWriteFailed, setVaultWriteFailed] = useState(false);
  // Song Gifts (phase 2): set when an opened share link decodes to a package with an
  // Occasion Pack + a dedicated name — the "gift reveal" moment before the brain scan.
  const [giftReveal, setGiftReveal] = useState<{ pack: OccasionPack; who: string } | null>(null);
  // Someone else's song, opened from a link: 'opening' while it's rebuilt, then listened to
  // on its own page. It stays out of the vault and the taste model until they ask for it.
  const [shared, setShared] = useState<'opening' | { link: SharedLink; pkg: SongPackage } | null>(null);
  const regenRef = useRef(0); // bumps each run so the same idea yields a fresh take
  const nsRef = useRef(createNervousSystem());      // the nervous system (signal bus)
  const wmRef = useRef(createWorkingMemory(16));     // short-term (working) memory
  const [wmSize, setWmSize] = useState(0);
  // A live window onto the nervous system's signal bus — the Agent Board's connection
  // lines and terminal ticker both read off this, capped so a long session can't grow
  // it unbounded. Subscribed once; nsRef itself is stable for the component's life.
  const [signalLog, setSignalLog] = useState<Signal[]>([]);
  useEffect(() => {
    const unsub = nsRef.current.subscribe((s) => setSignalLog((log) => [...log.slice(-39), s]));
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Bumped whenever a finished song is put on screen (generated, opened, demoed). The Stage
  // sits at the top of the page, so arriving means going there — not wherever the previous
  // view happened to be scrolled to. Edits don't bump it, so saving never moves the page.
  const [arrival, setArrival] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false); // the song on screen starts by itself
  useEffect(() => {
    if (arrival) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [arrival]);
  // Below the song, the studio is a set of folds: everything reachable, nothing in the way.
  // `goTo` is a jump that waits for the page to settle around the newly opened fold.
  const [open, setOpen] = useState<Partial<Record<FoldId, boolean>>>({});
  const [goTo, setGoTo] = useState<string | null>(null);
  const [place, setPlace] = useState<FoldId | null>(null); // where the bottom nav last went
  useEffect(() => {
    if (!goTo) return;
    document.getElementById(goTo)?.scrollIntoView({ behavior: 'instant', block: 'start' }); // the page is still growing, which cuts a smooth one off
    setGoTo(null);
  }, [goTo]);
  function openFold(id: FoldId) {
    setOpen((o) => ({ ...o, [id]: true }));
    setPlace(id);
    setGoTo(`fold-${id}`);
  }
  const foldProps = (id: FoldId) => ({ id, open: !!open[id], onToggle: () => setOpen((o) => ({ ...o, [id]: !o[id] })) });
  // The last brief that ran, so changing the idea (or a failed run) never means retyping it.
  const [brief, setBrief] = useState<SongInputs | null>(null);

  // how much of the current song is the artist's learned voice (feeds heat + the artist card)
  const becomingYou = useMemo(
    () => (pkg ? voiceMirror(pkg, taste, vault.filter((s) => s.id !== pkg.id)).youPercent : 0),
    [pkg, vault, taste],
  );
  const takes = useMemo(() => (pkg ? takesOf(pkg, vault) : []), [pkg, vault]);
  // "Hear it from here" on a lyric line, and what other songs already say (so swaps don't).
  const [hearFrom, setHearFrom] = useState<{ section: number; line: number; n: number } | null>(null);
  const heardLines = useMemo(
    () => vault.filter((s) => s.id !== pkg?.id).flatMap((s) => s.sections.flatMap((x) => x.lines)),
    [vault, pkg?.id],
  );
  // the artist's thermal brain signature — drives the Brain Scan heat-map ($0, local)
  const heat = useMemo(() => {
    const emo = pkg ? deriveEmotion(pkg.inputs) : { intensity: 0.3, valence: 0 };
    return brainHeat({
      songCount: vault.length,
      edits: taste?.edits ?? 0,
      emotionIntensity: emo.intensity,
      emotionValence: emo.valence,
      becomingYou,
    });
  }, [pkg, vault, taste, becomingYou]);

  // hydrate from local storage on mount (client only — avoids SSR mismatch)
  useEffect(() => {
    const linked = new URLSearchParams(window.location.search).has('s');
    if (linked) setShared('opening');
    // Nobody has to sign in to write a song. The gate is only for coming back to an account
    // (or for the developer door).
    const arriving = currentProfile() ?? (linked || savedAccounts().length || isDevEntryAllowed() ? null : signInGuest());
    enter(arriving);
    setIdentityReady(true);
  }, []);

  /** Load everything that belongs to whoever this is. */
  function enter(who: Profile | null) {
    setProfile(who);
    setVault(listSongs());
    setAlbums(listAlbums());
    setBanned(loadBannedWords(allAvoidWords()));
    setTaste(loadTaste());
  }

  function switchAccount(to: Profile) {
    newSong();
    enter(signInAs(to));
  }

  // "HERMES Live" share link: a ?s= token rebuilds the exact song it encodes and opens it
  // on the listening page — no gate, one play button. `&studio=1` (the old landing playground's
  // own "open in the studio") skips straight to the full deck. The token stays in the URL
  // while listening, so a reload or a re-share still has the song. Runs once.
  const sharedRef = useRef(false);
  useEffect(() => {
    if (!identityReady || sharedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get('s');
    if (token === null) return;
    sharedRef.current = true;
    const link = decodeShare(token);
    if (!link) { leaveShared(); return; } // hostile/garbage token → app just loads normally
    if (params.get('studio') === '1') { openSharedInStudio(link); return; }
    openShared(link)
      .then((song) => {
        setShared({ link, pkg: song });
        pageTitle.current = document.title;
        document.title = `${song.title || 'A song for you'} · HERMES`;
      })
      .catch((e) => { console.error('shared song failed to open', e); leaveShared(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identityReady]);

  // An idea typed on the front page: write it (or play the example) as soon as we know who
  // this is. After signing out that waits for the gate.
  useEffect(() => {
    if (!identityReady || !profile || shared) return;
    const idea = takeIdea();
    if (idea === 'demo') void soundIsReady().then(loadDemo);
    else if (idea) void run(readyBrief({ ...BLANK_BRIEF, theme: idea.theme }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identityReady, profile, shared]);

  const pageTitle = useRef('');
  function leaveShared() {
    if (pageTitle.current) document.title = pageTitle.current;
    const url = new URL(window.location.href);
    url.searchParams.delete('s');
    url.searchParams.delete('studio');
    window.history.replaceState({}, '', url.toString());
    setShared(null);
  }

  function makeYourOwn() {
    leaveShared();
    if (!currentProfile() && !savedAccounts().length) enter(signInGuest());
    setArrival((n) => n + 1);
  }

  function openSharedInStudio(link: SharedLink) {
    leaveShared();
    if (!currentProfile()) enter(signInGuest());
    const giftPack = findOccasionPack(link.inputs.occasion);
    const who = link.inputs.audience.trim();
    if (giftPack && who) setGiftReveal({ pack: giftPack, who });
    void run(link.inputs, { seed: link.seed, edits: link.edits, writer: link.writer });
  }

  // The run button is below the brief (or deep in a fold), so when a run
  // starts, bring the brain scan into view: the generation "moment" shouldn't happen
  // off-screen.
  useEffect(() => {
    if (!running || typeof window === 'undefined') return;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [running]);

  // learn-from-edits: diff the rewrite into taste signals, update the song + vault
  function saveLyricEdit(newText: string) {
    if (!pkg) return;
    const edit = diffEdit(pkg.finalLyrics, newText);
    if (edit.changed) {
      const t = recordTaste(edit.added, edit.removed);
      setTaste(t);
      // a word cut twice is a real signal, not a fluke — exclude it automatically
      // instead of waiting on a manual "+ exclude" tap, but never silently: it's
      // announced below with an undo, so the artist still has the final say.
      for (const w of edit.removed) {
        if ((t.disliked[w] ?? 0) >= 2 && !banned.includes(w)) {
          addExclusion(w);
          setAutoExcluded((prev) => (prev.includes(w) ? prev : [...prev, w]));
        }
      }
    }
    // Everything downstream of the lyrics is re-derived too, so an edit ripples through the
    // whole panel. (Council's ranking already reads pkg.sections fresh on every render.)
    const updated = withLyrics(pkg, newText, { bannedWords: banned, priorSongs: priorSongsForOriginality(pkg.id) });
    setVaultWriteFailed(!saveSong(updated).persisted);
    setVault(listSongs());
    setPkg(getSong(updated.id) ?? updated);
  }

  // A line swapped for another from the songbook. Neither wording is the artist's own, so
  // unlike an edit it says nothing about their voice.
  function swapLyrics(newText: string) {
    if (!pkg) return;
    const updated = withLyrics(pkg, newText, { bannedWords: banned, priorSongs: priorSongsForOriginality(pkg.id) });
    setVaultWriteFailed(!saveSong(updated).persisted);
    setVault(listSongs());
    setPkg(getSong(updated.id) ?? updated);
  }

  // choose-your-lead-hook: re-pick the hook, re-score honestly, learn the pick as voice
  function chooseHook(h: HookOption) {
    if (!pkg || pkg.chosenHook?.text === h.text) return;
    const known = pkg.hookOptions.some((o) => o.text === h.text);
    const updated = singHook(known ? pkg : { ...pkg, hookOptions: [h, ...pkg.hookOptions] }, h, { bannedWords: banned, priorSongs: priorSongsForOriginality(pkg.id) });
    setTaste(recordTaste(keywords(h.text), []));
    setVaultWriteFailed(!saveSong(updated).persisted);
    setVault(listSongs());
    setPkg(getSong(updated.id) ?? updated);
  }

  function applyPack(pack: ExpansionPack) {
    setPreset({ genre: pack.style.split(',')[0].trim(), mood: pack.description, references: `${pack.title} expansion — ${pack.hookGuidance}` });
    if (mode === 'studio') openFold('idea');
  }

  async function run(inputs: SongInputs, runOpts?: { forcedHook?: string; cognitionFeedback?: CritiqueKey[]; seed?: number; edits?: SharedLink['edits']; writer?: SharedLink['writer'] }) {
    if (navigator.userActivation?.isActive ?? true) warmUpSound(); // still inside the tap, so the song may play itself
    setRunning(true);
    setBrief(inputs);
    setPreset(null);
    setOpen({});
    setPlace(null);
    setAutoPlay(false);
    setPkg(null);
    setOutputs({});
    setError(null);
    setEngineNotice(null);
    try {
      // Reproducing a shared song (an explicit seed): make it PORTABLE + byte-identical
      // for every viewer — use the deterministic default avoid-list (not this browser's
      // custom one) and an empty prior-vault (not the viewer's), so the reproduced song
      // depends only on the encoded inputs + seed, never on local state. That also means
      // it must never depend on THIS visitor's own Claude Engine toggle — always mock.
      const reproduce = runOpts?.seed !== undefined;
      // Compare against the vault, but never against earlier versions of THIS
      // song — regenerating the same title shouldn't read as copying itself.
      const vaultSongs = reproduce ? [] : priorSongsForOriginality();
      const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
      const priorSongs = vaultSongs.filter((s) => !same(s.title, inputs.title) && !same(s.theme, inputs.theme));
      // The writer does look at every version, so another take brings lines they haven't seen.
      const usedLines = vaultSongs.flatMap((s) => s.finalLyrics.split('\n'));
      const seed = runOpts?.seed ?? ((Date.now() ^ (regenRef.current++ * 0x9e3779b1)) >>> 0);
      const bannedForRun = reproduce ? allAvoidWords(inputs.doNotUse ?? []) : banned;
      const runOptions = { priorSongs, usedLines, writer: runOpts?.writer, bannedWords: bannedForRun, seed, forcedHook: runOpts?.forcedHook, cognitionFeedback: runOpts?.cognitionFeedback };

      // Claude Engine (bring-your-own-key): opt-in per visitor, per browser. Never
      // used to reproduce a shared song — a permalink must render identically for
      // everyone regardless of whether the viewer has a key plugged in.
      let result: SongPackage;
      if (!reproduce && claudeEngineReady()) {
        try {
          const claudeProviders = { ...mockProviders, lyrics: createClaudeLyricsProvider({ apiKey: getClaudeKey() ?? undefined }) };
          ({ pkg: result } = await runPipeline(inputs, { ...runOptions, providers: claudeProviders }));
        } catch (claudeErr) {
          // Never leave the artist stuck because their own key/quota failed —
          // fall back to the free engine for this take and say so honestly.
          const reason = claudeErr instanceof ClaudeProviderError ? claudeErr.message : 'the Claude Engine request failed';
          setEngineNotice(`Claude Engine unavailable (${reason}) — used the free Local Combinator for this take.`);
          ({ pkg: result } = await runPipeline(inputs, runOptions));
        }
      } else {
        ({ pkg: result } = await runPipeline(inputs, runOptions));
      }

      if (runOpts?.edits) result = applyShareEdits(result, runOpts.edits);

      // new session: clear working memory, seed it with the committed hook
      const wm = wmRef.current; const ns = nsRef.current;
      wm.clear(); setWmSize(0); setSignalLog([]);
      if (result.chosenHook?.text) wm.note({ kind: 'choice', text: result.chosenHook.text });

      // play the pipeline back so the board + brain scan update agent-by-agent;
      // each firing sends a signal down the nervous system into working memory
      for (const o of result.agentOutputs) {
        setOutputs((prev) => ({ ...prev, [o.id]: { ...o, status: 'running' } }));
        const sig = signalForAgent(o.id, o.finding || o.name);
        if (sig) { ns.fire(sig); wm.note({ kind: 'signal', text: `${sig.region}: ${sig.note}` }); setWmSize(wm.size()); }
        await sleep(150);
        setOutputs((prev) => ({ ...prev, [o.id]: o }));
        await sleep(110);
      }

      const { song: saved, persisted } = saveSong(result);
      setVaultWriteFailed(!persisted);
      setAutoPlay(await soundIsReady());
      setPkg(saved);
      setArrival((n) => n + 1);
      setVault(listSongs());
      // consolidate short-term → long-term: the session's salient words become voice — but
      // only the artist's own. A song someone else sent must not teach this brain its words.
      const { keep } = wm.consolidate();
      if (keep.length && !reproduce) setTaste(recordTaste(keep, []));
    } catch (e) {
      // never leave the deck stuck on "working…" — surface the failure
      console.error('HERMES pipeline failed', e);
      setError(e instanceof Error ? e.message : 'Generation failed — please try again.');
    } finally {
      setRunning(false);
    }
  }

  // Seed the deck with the flagship example so a first-time visitor sees a real,
  // finished package (scores, agents, lyrics) before generating their own.
  function loadDemo(play = true) {
    const existing = getSong('example-cold-hard-gold');
    let s = existing;
    if (!s) {
      const res = saveSong(demoSong());
      s = res.song;
      setVaultWriteFailed(!res.persisted); // keep the quota banner truthful here too
    }
    setVault(listSongs());
    setError(null);
    setPkg(s);
    setAutoPlay(play);
    setArrival((n) => n + 1);
    const map: Record<string, AgentOutput> = {};
    for (const o of s.agentOutputs) map[o.id] = o;
    setOutputs(map);
    // The demo is the most common first-touch entry point, so it needs to be an
    // honest replay of what actually happened — not an empty nervous system. Feed
    // this song's own already-computed agentOutputs through the same signal path
    // run() uses, so the Agent Board's connection lines + terminal ticker have
    // something real to show instead of staying idle.
    setSignalLog([]);
    for (const o of s.agentOutputs) {
      const sig = signalForAgent(o.id, o.finding || o.name);
      if (sig) nsRef.current.fire(sig);
    }
  }

  function openFromVault(id: string, play = false) {
    const s = getSong(id);
    if (!s) return;
    recordRecentlyViewed(id);
    setPkg(s);
    setAutoPlay(play);
    setArrival((n) => n + 1);
    const map: Record<string, AgentOutput> = {};
    for (const o of s.agentOutputs) map[o.id] = o;
    setOutputs(map);
    setVaultOpen(false);
  }

  function removeFromVault(id: string) {
    deleteSong(id);
    setVault(listSongs());
    if (pkg?.id === id) setPkg(null);
  }

  // Fork a stored song into its own independent entry — "(copy)" title, version 1,
  // no bearing on the original. Lets an artist branch a version to try a wild edit
  // without risking the one they already like.
  function duplicateInVault(id: string) {
    const clone = duplicateSong(id);
    setVault(listSongs());
    return clone;
  }

  function renameInVault(id: string, title: string) {
    const renamed = renameSong(id, title);
    if (!renamed) return;
    setVault(listSongs());
    if (pkg?.id === id) setPkg(renamed);
  }

  function saveAvoid(raw: string) {
    const words = raw.split(/[,\n]/).map((w) => w.trim()).filter(Boolean);
    setBanned(words);
    saveBannedWords(words);
  }

  // A learned list can grow large over many songs — confirm before wiping it,
  // same caution as "Restore from backup" elsewhere in the app.
  function clearAvoidWords() {
    if (!banned.length) return;
    const ok = window.confirm(`Clear all ${banned.length} avoid-words? This can't be undone.`);
    if (!ok) return;
    setBanned([]);
    saveBannedWords([]);
  }

  // recommendation action: remember a new exclusion the brain suggested
  function addExclusion(word: string) {
    const next = Array.from(new Set([...banned, word.toLowerCase()]));
    setBanned(next);
    saveBannedWords(next);
  }

  // undo for an auto-excluded word (from the notice banner) — the artist always
  // gets the final say, even on a word the brain excluded on its own.
  function removeExclusion(word: string) {
    const next = banned.filter((w) => w !== word.toLowerCase());
    setBanned(next);
    saveBannedWords(next);
    setAutoExcluded((prev) => prev.filter((w) => w !== word));
  }

  function dismissAutoExcludedNotice(word: string) {
    setAutoExcluded((prev) => prev.filter((w) => w !== word));
  }

  // one-tap bridge from session-local learning to the durable, version-controlled
  // record — copies the words this browser has learned that aren't in the
  // committed brain/memory.json yet, so they survive a cleared browser or a
  // different device instead of staying stuck in this one's localStorage.
  const learnedToRemember = newLearnedExclusions(banned);
  function copyLearnedExclusions() {
    const payload = JSON.stringify(learnedToRemember, null, 2);
    navigator.clipboard?.writeText(
      `Add these to brain/memory.json's exclusions.words to remember them everywhere:\n${payload}`,
    ).catch(() => {});
  }

  const doneCount = Object.values(outputs).filter((o) => o.status === 'done' || o.status === 'warning').length;
  // Compose (calm, focal input) until there's something to study; Studio (the full
  // analytical deck) once a run is under way or a package exists.
  const mode: 'compose' | 'studio' = running || pkg ? 'studio' : 'compose';

  function newSong() { setPkg(null); setOutputs({}); setError(null); setEngineNotice(null); setBrief(null); setOpen({}); setPlace(null); }

  // sign-out returns to the gate; the vault deliberately stays on this device
  function handleSignOut() {
    signOut();
    setProfile(null);
    setVaultOpen(false); setAlbumOpen(false); setLabOpen(false);
    newSong();
  }

  return (
    <div
      className={styles.shell}
      data-touch={device.profile.touch || undefined}
      data-form={device.profile.formFactor}
      data-anim={device.ui.animation}
      data-bottomnav={(profile && device.ui.singleColumn) || undefined}
      data-sticky-header={(profile && device.ui.singleColumn) || undefined}
    >
      <header className={styles.header}>
        <div className={styles.brandMark}>H</div>
        <div className={styles.brandText}>
          <span className={styles.kicker}>HERMES</span>
          <h1 className={styles.title}>Hit Factory</h1>
          <span className={styles.subtitle}>Lyrical Combinator Brain · {AGENT_DEFINITIONS.length} agents</span>
        </div>
        <div className={styles.headerSpacer} />
        {/* header stays minimal on the welcome gate — actions appear after entry.
            Header-overcrowding fix (uiDesignLanguage.json knownGapsBacklog
            ["header-overcrowding"]): down to brand + the one primary action (✨ New)
            + the profile-menu trigger. Agent/Lyric Lab/Crossroads/TDE/Albums/Sign-out
            all live in ProfileMenu now — see that component for why. Vault keeps its
            own desktop-only button (phase 1) since desktop has no BottomNav to fall
            back on; phone already reaches Vault via BottomNav's always-on tab. */}
        {profile && !shared && (
          <>
            <span className={styles.modeBadge}>● V1 · local mock — no API key</span>
            {mode === 'studio' && <button className={styles.navPrimary} onClick={newSong}>✨ New</button>}
            {!device.ui.singleColumn && (
              <button className={styles.navUtility} onClick={() => setVaultOpen(true)}>Vault ({vault.length})</button>
            )}
            <button
              className={authStyles.profileChip}
              onClick={() => setMenuOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={menuOpen}
              title={`Signed in as ${profile.name} (${profile.kind}) — local to this browser`}
            >
              {profile.name}
              {profile.kind === 'dev' && <span className={authStyles.devBadge}>dev</span>}
            </button>
          </>
        )}
      </header>

      {profile && menuOpen && (
        <ProfileMenu
          profile={profile}
          albumCount={albums.length}
          onClose={() => setMenuOpen(false)}
          onAgent={() => openFold('you')}
          onLyricLab={() => setLabOpen(true)}
          onAlbums={() => setAlbumOpen(true)}
          onSignOut={handleSignOut}
          onRename={(name) => setProfile(renameProfile(name))}
          others={savedAccounts().filter((a) => a.profile.id !== profile.id)}
          onSwitch={switchAccount}
        />
      )}

      {!identityReady || shared === 'opening' ? null : shared ? (
        <SharedSong
          pkg={shared.pkg}
          animate={device.ui.animation === 'full'}
          onMakeOwn={makeYourOwn}
          onStudio={() => openSharedInStudio(shared.link)}
        />
      ) : !profile ? (
        <WelcomeGate onEnter={enter} />
      ) : (
      <>
      {error && mode === 'compose' && (
        <div role="alert" style={{ border: '1px solid rgba(255,93,108,0.5)', background: 'rgba(255,93,108,0.10)', color: 'var(--bad)', borderRadius: 12, padding: '10px 14px', margin: '4px auto 0', maxWidth: 620, fontSize: 13 }}>⚠ {error}</div>
      )}
      {engineNotice && mode === 'compose' && (
        <div role="status" style={{ border: '1px solid rgba(255,177,78,0.5)', background: 'rgba(255,177,78,0.10)', color: 'var(--amber)', borderRadius: 12, padding: '10px 14px', margin: '4px auto 0', maxWidth: 620, fontSize: 13 }}>ℹ {engineNotice}</div>
      )}

      {mode === 'compose' ? (
        <div className={styles.composeStage}>
          <div className={styles.composeHero}>
            <div className={styles.composeEyebrow}>Lyrical Combinator · {AGENT_DEFINITIONS.length} agents · $0 local</div>
            <h2 className={styles.composeTitle}>One line in. A whole song out.</h2>
            <p className={styles.composeSub}>
              Say what it&rsquo;s about, and {AGENT_DEFINITIONS.length} agents write you a song to play,
              change and send. Free, right here in your browser.
            </p>
            <div id="song-lab-anchor"><SongLabForm running={running} onRun={run} preset={preset} initial={brief} /></div>
            <div className={styles.composeDivider}>or listen first</div>
            <div className={styles.composeDemo}>
              <button className={styles.navPrimary} onClick={() => loadDemo()}>▶ Hear a finished song: “Cold Hard Gold”</button>
            </div>
            <div style={{ marginTop: 28, textAlign: 'left' }}>
              <Fold {...foldProps('you')} icon="🚀" title="Your agent" note="Bring your own Claude key, save your brain, put this on your phone">
                <YourAgent songs={vault} taste={taste} becomingYou={becomingYou} />
              </Fold>
            </div>
          </div>
        </div>
      ) : (
      <>
      {pkg && takes.length > 1 && (
        <div className={fold.takes} role="group" aria-label="Your takes of this idea">
          <span>Your takes</span>
          {takes.map((t) => (
            <button key={t.song.id} type="button" className={fold.sound} aria-pressed={t.song.id === pkg.id}
              onClick={() => { if (t.song.id !== pkg.id) openFromVault(t.song.id, true); }}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      {pkg && (
        <SongStage
          key={pkg.id}
          pkg={pkg}
          autoPlay={autoPlay}
          animate={device.ui.animation === 'full'}
          dock={device.ui.singleColumn}
          from={hearFrom}
        />
      )}
      {pkg && !running && (
        <SongWords
          key={`words-${pkg.id}`}
          pkg={pkg}
          bannedWords={banned}
          heard={heardLines}
          onSwap={swapLyrics}
          onSaveEdit={saveLyricEdit}
          onChooseHook={chooseHook}
          onHear={(section, line) => setHearFrom((h) => ({ section, line, n: (h?.n ?? 0) + 1 }))}
        />
      )}

      {/* pipeline rail — live progress only; once a song exists the Agent Board carries it */}
      {running && <div className={styles.rail}>
        {AGENT_DEFINITIONS.map((d) => (
          <span key={d.id} className={styles.railDot} data-on={outputs[d.id]?.status ?? 'idle'}>
            <span className={styles.statusPip} data-status={outputs[d.id]?.status ?? 'idle'} />
            {d.name.replace('HERMES ', '')}
          </span>
        ))}
        <span className={styles.railDot}>{doneCount}/{AGENT_DEFINITIONS.length}</span>
      </div>}

      {error && (
        <div
          role="alert"
          style={{
            border: '1px solid rgba(255,93,108,0.5)', background: 'rgba(255,93,108,0.10)',
            color: 'var(--bad)', borderRadius: 12, padding: '10px 14px', margin: '4px 0 14px', fontSize: 13,
          }}
        >
          ⚠ {error}
        </div>
      )}

      {engineNotice && (
        <div
          role="status"
          style={{
            border: '1px solid rgba(255,177,78,0.5)', background: 'rgba(255,177,78,0.10)',
            color: 'var(--amber)', borderRadius: 12, padding: '10px 14px', margin: '4px 0 14px', fontSize: 13,
          }}
        >
          ℹ {engineNotice}
        </div>
      )}

      {giftReveal && (
        <div
          role="status"
          style={{
            display: 'flex', alignItems: 'center', gap: 10, border: '1px solid rgba(210,75,255,0.4)',
            background: 'rgba(210,75,255,0.08)', borderRadius: 12, padding: '10px 14px', margin: '4px 0 14px', fontSize: 13,
          }}
        >
          <span style={{ flex: 1 }}>
            {giftReveal.pack.emoji} A <b>{giftReveal.pack.label}</b> song, written for <b>{giftReveal.who}</b> —
            watch the brain write it below.
          </span>
          <button className={styles.ghostBtn} onClick={() => setGiftReveal(null)}>×</button>
        </div>
      )}

      {vaultWriteFailed && (
        <div
          role="alert"
          style={{
            display: 'flex', alignItems: 'center', gap: 10, border: '1px solid rgba(255,206,90,0.5)',
            background: 'rgba(255,206,90,0.1)', borderRadius: 12, padding: '10px 14px', margin: '4px 0 14px', fontSize: 13,
          }}
        >
          <span style={{ flex: 1 }}>
            ⚠️ Couldn&rsquo;t save to this browser&rsquo;s storage (it may be full). Your song is on
            screen but <b>won&rsquo;t survive a reload</b> — open the Vault and Export now, then clear
            some space.
          </span>
          <button className={styles.ghostBtn} onClick={() => setVaultOpen(true)}>Open Vault</button>
          <button className={styles.ghostBtn} onClick={() => setVaultWriteFailed(false)}>×</button>
        </div>
      )}

      {autoExcluded.map((w) => (
        <div
          key={w}
          role="status"
          style={{
            display: 'flex', alignItems: 'center', gap: 10, border: '1px solid var(--line-strong)',
            background: 'rgba(210,75,255,0.08)', borderRadius: 12, padding: '10px 14px', margin: '4px 0 14px', fontSize: 13,
          }}
        >
          <span style={{ flex: 1 }}>🧠 Added &ldquo;{w}&rdquo; to your avoid list — you&rsquo;ve cut it twice.</span>
          <button className={styles.ghostBtn} onClick={() => removeExclusion(w)}>Undo</button>
          <button className={styles.ghostBtn} onClick={() => dismissAutoExcludedNotice(w)}>×</button>
        </div>
      ))}

      {!pkg && running && (
        <div className={styles.col}>
          <BrainScan outputs={outputs} running={running} workingMemory={wmSize} heat={heat} />
          <AgentBoard outputs={outputs} signalLog={signalLog} />
        </div>
      )}

      {pkg && !running && (
        <>
          <div className={fold.next}>
            <button type="button" className={fold.go} onClick={() => void run(pkg.inputs)}>🎲 Write another take</button>
            <button type="button" className={fold.soft} onClick={() => openFold('idea')}>✏️ Change the idea</button>
            <p>This song stays in your Vault either way.</p>
          </div>

          <div className={fold.folds}>
            <Fold {...foldProps('idea')} icon="✏️" title="Change the idea" note={pkg.inputs.theme || 'Same song, different story, sound or rhyme'}>
              <SongLabForm key={pkg.id} running={running} onRun={run} preset={preset} initial={pkg.inputs} />
            </Fold>

            <Fold {...foldProps('review')} icon="⚖️" title="Scores and second opinions" note={`${pkg.score.total}/100. ${pkg.score.verdict}`}>
              <BangerScoreCard score={pkg.score} />
              <Council outputs={outputs} pkg={pkg} taste={taste} />
              <SongPackageView pkg={pkg} part="hooks" onChooseHook={chooseHook}
                onRegenerateFromCritiques={(keys) => run(pkg.inputs, { cognitionFeedback: keys })} />
              <VoiceMirror pkg={pkg} taste={taste} priorSongs={vault.filter((s) => s.id !== pkg.id)} />
              <UniquenessReportView report={pkg.uniqueness} />
            </Fold>

            <Fold {...foldProps('release')} icon="📦" title="Share and release" note="Song card, captions, Suno prompt, exports, release checklist">
              <SongPackageView pkg={pkg} part="release" />
              <div className={styles.panel}>
                <div className={styles.panelTitle}>Release Readiness</div>
                {pkg.release.map((r, i) => (
                  <div key={i} className={styles.check}>
                    <span className={`${styles.checkMark} ${r.ok ? styles.checkOk : styles.checkNo}`}>{r.ok ? '✓' : '!'}</span>
                    <span>
                      {r.label}
                      {r.note && <div className={styles.checkNote}>{r.note}</div>}
                    </span>
                  </div>
                ))}
              </div>
            </Fold>

            <Fold {...foldProps('studio')} icon="🎚️" title="Studio" note="Record your own take, time the lyrics, production notes">
              <div className={fold.wide}><Studio key={pkg.id} pkg={pkg} outputs={outputs} id="stage-studio" /></div>
              <LyricTimingEditor pkg={pkg} />
              <SongPackageView pkg={pkg} part="production" />
            </Fold>

            <Fold {...foldProps('brain')} icon="🧠" title="How the brain wrote it" note={`${doneCount} of ${AGENT_DEFINITIONS.length} agents weighed in. See what each one said`}>
              <BrainScan outputs={outputs} running={running} workingMemory={wmSize} heat={heat} />
              <AgentBoard outputs={outputs} signalLog={signalLog} />
            </Fold>

            <Fold {...foldProps('you')} icon="🚀" title="You and your engines" note={`${vault.length === 1 ? '1 song' : `${vault.length} songs`} so far. Your voice, engines, words to avoid`}>
              <YourAgent songs={vault} taste={taste} becomingYou={becomingYou} />
              <ArtistCard songs={vault} taste={taste} becomingYou={becomingYou} />
              <Rack />
              <RecommendationsPanel songs={vault} taste={taste} banned={banned} onAddExclusion={addExclusion} onApplyPack={applyPack} />
              <div className={styles.panel}>
                <div className={styles.panelTitle} style={{ display: 'flex', justifyContent: 'space-between', cursor: 'pointer' }} onClick={() => setShowAvoid((s) => !s)}>
                  <span>Avoid-words ({banned.length})</span>
                  <span>{showAvoid ? '–' : '+'}</span>
                </div>
                {showAvoid && (
                  <>
                    <p className={styles.hint}>Warned, never blocked. Edit freely — saved locally.</p>
                    <textarea
                      key={banned.join('|')}
                      className={styles.textarea}
                      style={{ minHeight: 110 }}
                      defaultValue={banned.join(', ')}
                      onBlur={(e) => saveAvoid(e.target.value)}
                      aria-label="Avoid-words, comma separated"
                    />
                    {learnedToRemember.length > 0 && (
                      <button className={styles.copyBtn} style={{ marginLeft: 0, marginTop: 7 }} onClick={copyLearnedExclusions}>
                        📋 copy {learnedToRemember.length} new word{learnedToRemember.length > 1 ? 's' : ''} to remember permanently
                      </button>
                    )}
                    {banned.length > 0 && (
                      <button className={styles.copyBtn} style={{ marginLeft: 0, marginTop: 7 }} onClick={clearAvoidWords}>
                        🗑 clear all
                      </button>
                    )}
                  </>
                )}
              </div>
            </Fold>
          </div>
        </>
      )}
      </>
      )}

      {vaultOpen && (
        <VaultDrawer
          songs={vault}
          onOpen={(id) => openFromVault(id)}
          onClose={() => setVaultOpen(false)}
          onDelete={removeFromVault}
          onDuplicate={duplicateInVault}
          onRename={renameInVault}
          onImported={() => { setVault(listSongs()); setAlbums(listAlbums()); }}
        />
      )}

      {albumOpen && (
        <AlbumView
          songs={vault}
          albums={albums}
          onClose={() => setAlbumOpen(false)}
          onSave={(a) => { saveAlbum(a); setAlbums(listAlbums()); }}
          onDelete={(id) => { deleteAlbum(id); setAlbums(listAlbums()); }}
        />
      )}

      {labOpen && (
        <LyricLab
          songs={vault}
          onClose={() => setLabOpen(false)}
          onRecordTaste={(kept, dropped) => setTaste(recordTaste(kept, dropped))}
          onGenerate={({ inputs, forcedHook }) => { setLabOpen(false); run(inputs, { forcedHook }); }}
        />
      )}

      <BottomNav
        visible={device.ui.singleColumn}
        hasPkg={pkg != null}
        active={
          vaultOpen ? 'vault'
          : mode === 'compose' ? 'lab'
          : place === 'studio' ? 'studio'
          : place === 'release' ? 'package'
          : place === 'review' ? 'council'
          : place === 'idea' ? 'lab'
          : undefined
        }
        onLab={() => (pkg ? openFold('idea') : setGoTo('song-lab-anchor'))}
        onCouncil={() => openFold('review')}
        onStudio={() => openFold('studio')}
        onPackage={() => openFold('release')}
        onVault={() => setVaultOpen(true)}
      />
      </>
      )}
    </div>
  );
}

import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { arrangeSong, clipWindow, clockTime, encodeWav, energyProfile, grooveFor, lineIndexAt, sectionKind, STEMS, type SongScore } from '../band';
import { demoSong } from '../exampleSong';
import { runPipeline } from '../pipeline';
import { BLANK_BRIEF, SOUNDS, withSound } from '../sounds';
import type { SongPackage } from '../types';

const brief = (theme: string, sound: string) =>
  withSound({ ...BLANK_BRIEF, theme }, SOUNDS.find((s) => s.id === sound)!, [130, 145]);
const generate = async (line: string, genre: string, seed = 7) =>
  (await runPipeline(brief(line, genre), { seed, id: 'x', now: '2026-01-01T00:00:00.000Z' })).pkg;

const SCALE = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };

describe('the band — arrangeSong', () => {
  it('is deterministic and never mutates the package', () => {
    const pkg = demoSong();
    const before = JSON.stringify(pkg);
    expect(JSON.stringify(arrangeSong(pkg))).toBe(JSON.stringify(arrangeSong(demoSong())));
    expect(JSON.stringify(pkg)).toBe(before);
  });

  it('keeps the key, groove and chords when the title or a lyric is edited', () => {
    const pkg = demoSong();
    const edited: SongPackage = {
      ...pkg, title: 'Renamed',
      sections: pkg.sections.map((s, i) => (i === 2 ? { ...s, lines: ['Brand new words right here', ...s.lines.slice(1)] } : s)),
    };
    const a = arrangeSong(pkg), b = arrangeSong(edited);
    expect(b.keyName).toBe(a.keyName);
    const backing = (s: typeof a) => s.events.filter((e) => e.stem !== 'voice');
    expect(backing(b)).toEqual(backing(a));
  });

  it('clips a postable stretch: a hook when there is one, 12–30s, on bar lines, inside the song', async () => {
    for (const pkg of [demoSong(), ...(await Promise.all(SOUNDS.map((g) => generate('driving home after the funeral', g.id))))]) {
      const s = arrangeSong(pkg);
      const c = clipWindow(s);
      expect(s.sections.find((x) => Math.abs(x.start - c.start) < 1e-6)?.kind).toBe('hook');
      expect(c.end - c.start).toBeGreaterThanOrEqual(12);
      expect(c.end - c.start).toBeLessThanOrEqual(30);
      expect(c.end).toBeLessThanOrEqual(s.duration);
      const bars = (c.end - c.start) / (240 / s.bpm);
      expect(bars).toBeCloseTo(Math.round(bars), 4);
    }
    const tiny = arrangeSong({ ...demoSong(), sections: [{ label: 'Verse', lines: ['one line'] }] });
    expect(clipWindow(tiny)).toMatchObject({ start: 0, end: tiny.duration });
    expect(clipWindow(arrangeSong({ ...demoSong(), sections: [] })).start).toBe(0);
  });

  it('plays every section in order with all four stems, and every note is in key', async () => {
    for (const pkg of [demoSong(), ...(await Promise.all(SOUNDS.map((g) => generate('driving home after the funeral', g.id))))]) {
      const s = arrangeSong(pkg);
      expect(s.sections.map((x) => x.label)).toEqual(pkg.sections.map((x) => x.label));
      for (let i = 1; i < s.sections.length; i++) expect(s.sections[i].start).toBeCloseTo(s.sections[i - 1].end, 6);
      expect(new Set(s.events.map((e) => e.stem))).toEqual(new Set(STEMS));
      for (const e of s.events) {
        expect(e.time).toBeGreaterThanOrEqual(0);
        expect(e.time).toBeLessThan(s.duration);
        expect(e.dur).toBeGreaterThan(0);
        expect(e.vel).toBeGreaterThan(0);
        expect(e.vel).toBeLessThanOrEqual(1);
        if (e.midi !== undefined) expect(SCALE[s.mode]).toContain((e.midi - s.tonic + 120) % 12);
      }
    }
  });

  it('sings the actual lyrics: every line, every word, in order and without overlap', () => {
    const pkg = demoSong();
    const s = arrangeSong(pkg);
    expect(s.lines.map((l) => l.text)).toEqual(pkg.sections.flatMap((x) => x.lines));
    let cursor = -1;
    for (const l of s.lines) {
      expect(l.words.map((w) => w.text).join(' ')).toBe(l.text);
      expect(l.start).toBeGreaterThanOrEqual(s.sections[l.section].start);
      expect(l.end).toBeLessThanOrEqual(s.sections[l.section].end + 0.001);
      for (const w of l.words) {
        expect(w.start).toBeGreaterThan(cursor);
        expect(w.end).toBeGreaterThan(w.start);
        cursor = w.start;
      }
    }
  });

  it('gives a repeated hook the same tune every time', () => {
    const hook = demoSong().chosenHook!.text;
    const s = arrangeSong(demoSong());
    const tuneOf = (i: number) => {
      const l = s.lines[i];
      return s.events.filter((e) => e.inst === 'vox' && e.time >= l.start - 1e-6 && e.time < l.end - 1e-6).map((e) => e.midi);
    };
    const first = s.lines.findIndex((l) => l.text === hook);
    const later = s.lines.findIndex((l, i) => i > first + 6 && l.text === hook);
    expect(tuneOf(first).length).toBeGreaterThan(5);
    expect(tuneOf(later)).toEqual(tuneOf(first));
  });

  it('keeps moody trap in a minor key even when the theme is warm', async () => {
    expect(arrangeSong(await generate('driving home to my family', 'trap')).mode).toBe('minor');
  });

  it('gives different ideas different music', async () => {
    const songs = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((x, i) => generate(`theme ${x} rivers`, 'trap', i)));
    expect(new Set(songs.map((p) => arrangeSong(p).keyName)).size).toBeGreaterThan(2);
  });

  it('survives hostile or empty packages (vault imports reach this)', () => {
    const pkg = demoSong();
    expect(arrangeSong({ ...pkg, sections: [] }).events).toEqual([]);
    expect(arrangeSong({ ...pkg, sections: [{ label: '', lines: ['', '   ', '!!! 88 ???'] }] }).lines).toHaveLength(1);
    for (const tempoBpm of [NaN, 0, -5, 1e9]) {
      const s = arrangeSong({ ...pkg, production: { ...pkg.production, tempoBpm } });
      expect(s.bpm).toBeGreaterThanOrEqual(50);
      expect(s.bpm).toBeLessThanOrEqual(200);
    }
    const novel = arrangeSong({ ...pkg, sections: [{ label: 'Verse', lines: Array(5000).fill('word '.repeat(60)) }] });
    expect(novel.lines).toHaveLength(160);
  });
});

describe('the band — how it plays', () => {
  const played = async (sound: string) => arrangeSong(await generate('driving home after the funeral', sound));
  const inSection = (s: SongScore, i: number) => s.events.filter((e) => e.time >= s.sections[i].start - 1e-6 && e.time < s.sections[i].end - 1e-6);

  // Songs people already have must keep their key, tempo and tune, however much better the
  // band gets. Never update these: a change here means every saved and shared song changed.
  it('never changes the tune of a song that already exists', async () => {
    const print = (s: SongScore) => createHash('sha256').update(JSON.stringify([
      s.keyName, s.bpm, s.duration.toFixed(3), s.events.filter((e) => e.inst === 'vox').map((e) => [e.time.toFixed(4), e.midi]),
    ])).digest('hex').slice(0, 16);
    const prints: Record<string, string> = { demo: print(arrangeSong(demoSong())) };
    for (const { id } of SOUNDS) prints[id] = print(await played(id));
    expect(prints).toEqual({
      demo: '4864124289ffbd87', pop: 'e882241a038f6475', acoustic: 'a892ae9080c333e3', soul: 'b525a853ed60e4cf', rock: '33495b1fb0d4c3b1',
      trap: '256d87ff63d3dc7f', 'boom-bap': '78311c3ebcc21509', dance: '5ec38a87ed7db9be', afrobeats: 'b4ba48c876cae1a5',
      synthwave: '5c2880c3449a9e0f', drill: 'a103cb15484641ab', rnb: 'b7e89a37e7d0a5d4',
    });
  });

  it('gives each style its own players, whatever the production notes say', async () => {
    const has = async (id: string) => new Set((await played(id)).events.map((e) => e.inst));
    const folk = await has('acoustic'), rock = await has('rock'), trap = await has('trap');
    expect(folk.has('guitar') && folk.has('ebass') && !folk.has('808')).toBe(true); // its notes ask for a sliding 808
    expect(rock.has('power') && rock.has('mute')).toBe(true);
    expect(trap.has('808') && !trap.has('ebass')).toBe(true);
  });

  it('plays hip-hop R&B as rapped verses, sung hooks, snaps and ad-libs', async () => {
    const s = await played('rnb');
    expect(s.groove).toBe('rnb');
    const verse = s.sections.findIndex((x) => x.kind === 'verse'), hook = s.sections.findIndex((x) => x.kind === 'hook');
    const pitches = (i: number) => new Set(inSection(s, i).filter((e) => e.inst === 'vox').map((e) => e.midi));
    expect(pitches(verse).size).toBeLessThanOrEqual(3); // a flow sits on a few low notes
    expect(pitches(hook).size).toBeGreaterThan(3);
    expect(inSection(s, verse).some((e) => e.inst === 'snap')).toBe(true);
    expect(inSection(s, hook).some((e) => e.inst === 'voxDouble' && e.pan !== undefined)).toBe(true);
    expect(s.events.some((e) => e.inst === '808')).toBe(true);
  });

  it('leaves other R&B and hip-hop genre words with the feel they had', () => {
    expect(grooveFor('R&B love song')).toBe('soul');
    expect(grooveFor('soulful boom-bap')).toBe('boom-bap');
    expect(grooveFor('hip-hop')).toBe('boom-bap');
    expect(grooveFor('Hip-hop / R&B')).toBe('rnb');
  });

  it('moves between chords smoothly instead of jumping', async () => {
    for (const id of ['pop', 'trap', 'boom-bap']) {
      const s = await played(id);
      const bar = 240 / s.bpm;
      const chords = Array.from({ length: Math.floor(s.duration / bar) - 1 }, (_, b) =>
        s.events.filter((e) => e.inst === 'piano' && e.pan === undefined && Math.abs(e.time - b * bar) < 1e-6).map((e) => e.midi!).sort((x, y) => x - y)).filter((c) => c.length === 3);
      expect(chords.length).toBeGreaterThan(20);
      for (let i = 1; i < chords.length; i++) chords[i].forEach((m, n) => expect(Math.abs(m - chords[i - 1][n])).toBeLessThanOrEqual(7));
    }
  });

  it('builds: harmony waits for the second hook, and the hook outplays the verse', async () => {
    for (const { id } of SOUNDS) {
      const s = await played(id);
      const hooks = s.sections.flatMap((x, i) => (x.kind === 'hook' ? [i] : []));
      const verse = s.sections.findIndex((x) => x.kind === 'verse');
      const count = (i: number, inst: string) => inSection(s, i).filter((e) => e.inst === inst).length;
      expect([id, count(hooks[0], 'voxHarm')]).toEqual([id, 0]);
      expect(count(hooks[1], 'voxHarm')).toBeGreaterThan(0);
      const force = (i: number) => inSection(s, i).reduce((n, e) => n + e.vel, 0) / s.sections[i].bars;
      expect(force(hooks[0])).toBeGreaterThan(force(verse) * 1.3);
    }
  });
});

describe('the band — helpers', () => {
  it('lets the most specific genre word choose the groove, then the drum note', () => {
    const cases: [string, string][] = [
      ['drill-influenced trap', 'drill'], ['808 trap', 'trap'], ['soulful boom-bap hip-hop', 'boom-bap'],
      ['lo-fi soul hip-hop', 'soul'], ['alt-R&B', 'soul'], ['synthwave gospel', 'synthwave'], ['country-rap', 'folk'],
      ['pop-punk', 'rock'], ['indie pop', 'pop'], ['deep house', 'house'], ['afrobeats', 'afro'], ['conscious rap', 'boom-bap'],
    ];
    for (const [genre, groove] of cases) expect([genre, grooveFor(genre)]).toEqual([genre, groove]);
    expect(grooveFor('zydeco', '808-driven trap kit, rolling hats')).toBe('trap');
    expect(grooveFor('')).toBe('pop');
  });

  it('reads section labels', () => {
    expect(['Intro', 'Verse 2', 'Pre-Chorus', 'Final Hook', 'Chorus', 'Bridge', 'Outro'].map(sectionKind))
      .toEqual(['intro', 'verse', 'pre', 'hook', 'hook', 'bridge', 'outro']);
  });

  it('tracks the current line and formats time', () => {
    const s = arrangeSong(demoSong());
    expect(lineIndexAt(s, 0)).toBe(0);
    expect(lineIndexAt(s, s.lines[5].start)).toBe(5);
    expect(lineIndexAt(s, 1e9)).toBe(s.lines.length - 1);
    expect(clockTime(125.9)).toBe('2:05');
  });

  it('draws a normalized waveform that is louder in the hook than the intro', () => {
    const s = arrangeSong(demoSong());
    const e = energyProfile(s, 100);
    expect(e).toHaveLength(100);
    expect(Math.max(...e)).toBe(1);
    const avg = (kind: string) => {
      const sec = s.sections.find((x) => x.kind === kind)!;
      const part = e.slice(Math.ceil((sec.start / s.duration) * 100), Math.floor((sec.end / s.duration) * 100));
      return part.reduce((a, b) => a + b, 0) / part.length;
    };
    expect(avg('hook')).toBeGreaterThan(avg('intro') * 1.5);
    expect(energyProfile(arrangeSong({ ...demoSong(), sections: [] }), 8)).toEqual(new Array(8).fill(0));
  });

  it('writes a valid, clipped 16-bit WAV', () => {
    const wav = encodeWav([new Float32Array([0, 1, -9]), new Float32Array([0, -1, 9])], 44100);
    const v = new DataView(wav);
    expect(wav.byteLength).toBe(44 + 12);
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF');
    expect(v.getUint32(24, true)).toBe(44100);
    expect([48, 50, 52, 54].map((o) => v.getInt16(o, true))).toEqual([32767, -32767, -32767, 32767]);
  });
});

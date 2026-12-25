import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { IDEA_MAX, leaveIdea, takeIdea } from '../firstIdea';
import { BLANK_BRIEF, readyBrief, soundFor, takesOf } from '../sounds';
import { demoSong } from '../exampleSong';

describe('an idea from the front page', () => {
  const box = new Map<string, string>();
  beforeEach(() => {
    box.clear();
    (globalThis as Record<string, unknown>).window = { sessionStorage: {
      getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k),
    } };
  });
  afterEach(() => { delete (globalThis as Record<string, unknown>).window; });

  it('arrives once', () => {
    leaveIdea({ theme: '  my dad  ' }, 1000);
    expect(takeIdea(2000)).toEqual({ theme: 'my dad' });
    expect(takeIdea(2000)).toBeNull();
    leaveIdea('demo', 1000);
    expect(takeIdea(1500)).toBe('demo');
  });

  it('goes stale, so it can’t start itself later', () => {
    leaveIdea({ theme: 'old' }, 1000);
    expect(takeIdea(62_000)).toBeNull();
    expect(box.size).toBe(0);
  });

  it('ignores junk and caps the length', () => {
    for (const junk of ['{', 'null', '{"at":1000}', '{"at":1000,"idea":{"theme":7}}', '{"at":1000,"idea":{"theme":"  "}}', '{"idea":{"theme":"x"}}']) {
      box.set('hermes.firstIdea', junk);
      expect(takeIdea(1000)).toBeNull();
    }
    leaveIdea({ theme: 'x'.repeat(5000) }, 1000);
    expect(takeIdea(1000)).toEqual({ theme: 'x'.repeat(IDEA_MAX) });
  });

  it('shrugs when the browser blocks storage', () => {
    (globalThis as Record<string, unknown>).window = {};
    expect(() => leaveIdea('demo')).not.toThrow();
    expect(takeIdea()).toBeNull();
  });
});

describe('readyBrief and takes', () => {
  it('picks a sound only when the artist left it open', () => {
    const open = { ...BLANK_BRIEF, theme: 'dancing in the kitchen at 2am' };
    expect(readyBrief(open).genre).toBe(soundFor(open.theme).genre);
    const own = { ...open, genre: 'sea shanty' };
    expect(readyBrief(own)).toBe(own);
  });

  it('lists every take of the idea, oldest first, and nothing else', () => {
    const take = (id: string, theme: string, genre: string, createdAt: string) =>
      ({ ...demoSong(), id, createdAt, inputs: { ...demoSong().inputs, theme, genre } });
    const a = take('a', 'My Dad', 'lo-fi soul', '2026-01-01T00:00:00Z');
    const b = take('b', 'my dad ', 'house', '2026-01-02T00:00:00Z');
    const c = take('c', 'my mum', 'house', '2026-01-03T00:00:00Z');
    expect(takesOf(b, [c, b, a]).map((t) => [t.song.id, t.label])).toEqual([['a', '1 · Soul'], ['b', '2 · Dance']]);
    expect(takesOf({ ...a, inputs: { ...a.inputs, theme: '' } }, [a, b])).toEqual([]);
  });
});

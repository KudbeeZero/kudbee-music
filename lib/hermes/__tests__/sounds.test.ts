import { describe, it, expect } from 'vitest';
import { SOUNDS, soundFor, soundOf, withSound } from '../sounds';
import { grooveFor } from '../band';
import { WORLDS } from '../songbook';
import { demoSong } from '../exampleSong';

const blank = { ...demoSong().inputs, genre: '', mood: '', tempoMin: 130, tempoMax: 145 };

describe('sounds', () => {
  it('each one is a different groove the band can play', () => {
    expect(new Set(SOUNDS.map((s) => grooveFor(s.genre))).size).toBe(SOUNDS.length);
    for (const s of SOUNDS) expect(soundOf(s.genre)?.id).toBe(s.id);
  });
  it('picks one that suits the story', () => {
    expect(soundFor('my grandfather’s funeral').id).toBe('acoustic');
    expect(soundFor('dancing in the kitchen at 2am').id).toBe('dance');
    expect(soundFor('made it out the struggle').id).toBe('trap');
    expect(soundFor('purple bicycles').id).toBe('pop');
    for (const w of Object.keys(WORLDS)) expect(SOUNDS).toContain(soundFor(w));
  });
  it('sets genre, mood and tempo, but never over the artist’s own', () => {
    const rock = SOUNDS.find((s) => s.id === 'rock')!;
    const soul = SOUNDS.find((s) => s.id === 'soul')!;
    const a = withSound(withSound(blank, soul, [130, 145]), rock, [130, 145]);
    expect([a.genre, a.mood, a.tempoMin, a.tempoMax]).toEqual([rock.genre, rock.mood, ...rock.tempo]);
    const mine = withSound({ ...blank, mood: 'petty', tempoMin: 61, tempoMax: 66 }, rock, [130, 145]);
    expect([mine.genre, mine.mood, mine.tempoMin, mine.tempoMax]).toEqual([rock.genre, 'petty', 61, 66]);
  });
});

import { describe, it, expect } from 'vitest';
import { cutBefore, readPhrases, readThings, titleFromHook } from '../briefReader';
import { hooksFrom } from '../providers/songbookLyricsProvider';
import { worldFor } from '../songbook';

const best = (brief: string) => {
  const p = readPhrases(brief)[0];
  return p ? hooksFrom(p, worldFor(brief) ?? 'common') : [];
};

describe('readPhrases — a brief becomes something you can sing', () => {
  it.each([
    ['driving home after the funeral', "I'm driving home after the funeral"],
    ['my daughter leaving for college', "You're leaving for college"],
    ['my mom worked two jobs to feed her kids', 'you worked two jobs to feed your kids'],
    ['made it out the struggle', 'I made it out the struggle'],
    ['my grandmother singing while she cooked', 'you were singing while you cooked'],
    ['growing old together', "We're growing old together"],
    ['broke but happy', "I'm broke but happy"],
    ['being a single mom', "I'm a single mom"],
    ['when the lights go out', 'Call me when the lights go out'],
    ['how it feels to be alone in a new city', 'Nobody tells you how it feels to be alone'],
    ['for my younger self', "This one's for my younger self"],
    ["don't give up", "don't give up"],
    ['nobody believed in me', 'nobody believed in me'],
    ['my wife of 30 years', "This one's for my wife of 30 years"],
    ['THE ROAD HOME', 'the road home'],
    ['write me a sad song about losing my dog', "I'm losing my dog"],
    ['a song about my mom', "This one's for my mom"],
    ['coming back to the town that raised you and made you leave', "I'm coming back to the town that raised me"],
    ['im so tired of waiting', "I'm so tired of waiting"],
    ['friday night with the boys', 'Friday night with the boys'],
  ])('%s → %s', (brief, hook) => expect(best(brief)).toContain(hook));

  it.each([
    ['broken heart', /^I'm/], ['you and me against the world', /^I swear/], ['my husband cheated on me', /^I swear/],
    ['having no money', /I'm having/], ['midnight drive', /Nobody tells|still think/],
  ])('does not say nonsense about "%s"', (brief, wrong) => {
    expect(best(brief).length).toBeGreaterThan(0);
    for (const h of best(brief)) expect(h).not.toMatch(wrong);
  });

  it('cuts a long brief where a singer would breathe, never mid-thought', () => {
    const [p] = readPhrases('working the graveyard shift to build a future nobody sees yet');
    expect(p.text).toBe('working the graveyard shift');
    expect(readPhrases('holding on so tight, and never ever letting any of it go').length).toBeGreaterThan(0);
  });

  it('sings around a word it cannot use', () => {
    const [p] = readPhrases('chasing the light across the skyline');
    expect(cutBefore(p, (w) => w === 'skyline')?.text).toBe('chasing the light');
    expect(cutBefore(p, (w) => w === 'chasing')).toBeNull();
  });

  it('survives anything', () => {
    for (const junk of ['', '   ', '!!!', '🔥🔥🔥', 'a'.repeat(5000), '((((', '\u0000\u202e', '$& $1 \\1', '__proto__', 'song about', 'the', "'", '-- - --', 'і'.repeat(50)]) {
      expect(() => { readPhrases(junk).flatMap((p) => hooksFrom(p, 'common')); readThings(junk); titleFromHook(junk); }).not.toThrow();
      for (const p of readPhrases(junk)) expect(p.text.length).toBeLessThanOrEqual(200);
    }
  });
});

describe('readThings', () => {
  it('finds what the brief names, and only that', () => {
    expect(readThings('the harbor lighthouse where my father waited')).toEqual(['the harbor lighthouse']);
    expect(readThings('quitting my job to open a bakery')).toEqual(['my job', 'the bakery']);
    expect(readThings('everything went the way that it does')).toEqual([]);
    expect(readThings('when the lights go out, the world')).toEqual([]);
  });
});

describe('titleFromHook', () => {
  it('reads like a title', () => {
    expect(titleFromHook("I'm driving home after the funeral")).toBe("I'm Driving Home After the Funeral");
    expect(titleFromHook("I'm turning cold winters and empty pockets into gold records").split(' ').length).toBeLessThanOrEqual(8);
    expect(titleFromHook('')).toBe('');
  });
});

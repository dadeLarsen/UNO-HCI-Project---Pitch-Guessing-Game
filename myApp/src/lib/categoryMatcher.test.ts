import { describe, expect, it } from 'vitest';
import { matchCategories } from './categoryMatcher';
import { CATEGORY_PITCHES, categoryForPitch } from './pitchCategories';
import { PITCH_CATEGORIES } from './pitchCategories';

describe('pitch categories', () => {
  it('assigns every playable pitch to a category', () => {
    const pitches = Object.values(CATEGORY_PITCHES).flat();
    expect(new Set(pitches).size).toBe(pitches.length);
    for (const pitch of pitches) {
      expect(categoryForPitch(pitch)).not.toBeNull();
    }
    expect(categoryForPitch('made-up-pitch')).toBeNull();
  });

  it('keeps the requested pitch families together', () => {
    expect(CATEGORY_PITCHES.fastball).toEqual(['cutter', '4-seamer', '2-seamer']);
    expect(CATEGORY_PITCHES.offspeed).toEqual(['splitter', 'changeup', 'knuckleball', 'screwball']);
    expect(CATEGORY_PITCHES.breaking).toEqual(['slider', 'curveball', 'sweeper', 'slurve']);
    expect(PITCH_CATEGORIES).toHaveLength(3);
  });
});

describe('matchCategories', () => {
  it('recognizes spoken category names', () => {
    expect(matchCategories('fastball')[0].answer).toBe('Fastball');
    expect(matchCategories('off speed')[0].answer).toBe('Offspeed');
    expect(matchCategories('a breaking ball')[0].answer).toBe('Breaking ball');
    expect(matchCategories('breaker')[0].answer).toBe('Breaking ball');
  });

  it('counts a specific pitch as its category', () => {
    expect(matchCategories('curveball')[0].answer).toBe('Breaking ball');
    expect(matchCategories('slurve')[0].answer).toBe('Breaking ball');
    expect(matchCategories('sweeper')[0].answer).toBe('Breaking ball');
    expect(matchCategories('cutter')[0].answer).toBe('Fastball');
    expect(matchCategories('four seamer')[0].answer).toBe('Fastball');
    expect(matchCategories('knuckleball')[0].answer).toBe('Offspeed');
    expect(matchCategories('screwball')[0].answer).toBe('Offspeed');
  });

  it('does not double-score a category said two different ways', () => {
    expect(matchCategories('fastball')).toHaveLength(1);
    expect(matchCategories('fast ball')).toHaveLength(1);
    expect(matchCategories('breaking ball')).toHaveLength(1);
    expect(matchCategories('four seamer')).toHaveLength(1);
    expect(matchCategories('changeup')).toHaveLength(1);
  });

  it('marks the right category as correct', () => {
    const [match] = matchCategories('I think it was a breaking ball', 'breaking');
    expect(match.category).toBe('breaking');
    expect(match.isCorrect).toBe(true);
    expect(match.method).toBe('exact');
    expect(match.matchedWord).toBe('breaking ball');

    const [wrong] = matchCategories('offspeed', 'breaking');
    expect(wrong.isCorrect).toBe(false);
  });

  it('forgives small transcription errors', () => {
    const [match] = matchCategories('fastbawl', 'fastball');
    expect(match.category).toBe('fastball');
    expect(match.method).toBe('fuzzy');
    expect(match.isCorrect).toBe(true);
  });

  it('reports transcript offsets for the matched words', () => {
    const [match] = matchCategories('well off speed please', 'offspeed');
    expect(match.matchedWord).toBe('off speed');
    expect(match.startIndex).toBe(5);
    expect(match.endIndex).toBe(14);
  });

  it('ignores unrelated speech', () => {
    expect(matchCategories('hello there')).toEqual([]);
  });
});

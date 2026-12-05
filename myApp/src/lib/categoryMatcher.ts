import { CATEGORY_LABELS, PITCH_CATEGORIES, categoryForPitch } from './pitchCategories';
import type { PitchCategory } from './pitchCategories';
import { editDistance, matchPitches, normalizeWord, tokensForCandidate } from './pitchMatcher';
import type { MatchMethod } from './pitchMatcher';

/**
 * "General" mode answers: what the player can say instead of a specific pitch.
 * The first alias is the canonical spelling; the rest cover common variants,
 * sound-alikes and recognizer mistakes.
 */
const CATEGORY_ALIASES: Record<PitchCategory, string[]> = {
  fastball: ['fastball', 'fastballs', 'fast ball', 'fast balls', 'heater', 'heaters'],
  offspeed: [
    'offspeed',
    'offspeeds',
    'off speed',
    'off speeds',
    'off-speed',
    'offspeed pitch',
    'off speed pitch',
  ],
  breaking: [
    'breaking ball',
    'breakingballs',
    'breaking balls',
    'breakingball',
    'breaker',
    'breakers',
    'breaking',
  ],
};

/** Forgiving typo threshold, matching the pitch matcher's rules. */
function looksLikeWord(word: string, candidate: string): boolean {
  return word === candidate || editDistance(word, candidate) <= (candidate.length >= 7 ? 2 : 1);
}

export interface CategoryMatch {
  /** Canonical category id, e.g. "breaking". */
  category: PitchCategory;
  /** Category name shown in the UI, e.g. "Breaking ball". */
  answer: string;
  /** The word(s) from the transcript that triggered the match. */
  matchedWord: string;
  method: MatchMethod;
  isCorrect: boolean;
  startIndex: number;
  endIndex: number;
}

function makeMatch(
  category: PitchCategory,
  matchedWord: string,
  method: MatchMethod,
  isCorrect: boolean,
  startIndex: number,
  endIndex: number,
): CategoryMatch {
  return {
    category,
    answer: CATEGORY_LABELS[category],
    matchedWord,
    method,
    isCorrect,
    startIndex,
    endIndex,
  };
}

/** Scans a transcript for category names ("broken ball", "off speed", etc.). */
function matchCategoryWords(transcript: string, correctCategory: PitchCategory | ''): CategoryMatch[] {
  const tokens = Array.from(transcript.toLowerCase().matchAll(/[a-z0-9']+/g), match => {
    const raw = match[0];
    const start = match.index ?? 0;
    return { raw, normalized: normalizeWord(raw), start, end: start + raw.length };
  });
  const normalized = tokens.map(token => token.normalized);
  const matches: CategoryMatch[] = [];

  for (let i = 0; i < normalized.length; i++) {
    const word = normalized[i];
    if (!word) continue;

    let matchedThisWord = false;

    for (const category of PITCH_CATEGORIES) {
      if (matchedThisWord) break;
      const aliases = CATEGORY_ALIASES[category].map(normalizeWord);

      // The whole category name, possibly split across words ("breaking ball").
      const consumedExact = tokensForCandidate(normalized, i, aliases[0]);
      if (consumedExact) {
        matches.push(
          makeMatch(
            category,
            tokens.slice(i, i + consumedExact).map(token => token.raw).join(' '),
            'exact',
            category === correctCategory,
            tokens[i].start,
            tokens[i + consumedExact - 1].end,
          ),
        );
        for (let j = 1; j < consumedExact; j++) normalized[i + j] = '';
        i += consumedExact - 1;
        matchedThisWord = true;
        break;
      }

      // Variants and sound-alikes ("offspeeds", "heater", "breaker").
      const soundAlike = aliases
        .slice(1)
        .map(alias => ({ alias, consumed: tokensForCandidate(normalized, i, alias) }))
        .find(candidate => candidate.consumed > 0);
      if (soundAlike) {
        matches.push(
          makeMatch(
            category,
            tokens.slice(i, i + soundAlike.consumed).map(token => token.raw).join(' '),
            'sound-alike',
            category === correctCategory,
            tokens[i].start,
            tokens[i + soundAlike.consumed - 1].end,
          ),
        );
        for (let j = 1; j < soundAlike.consumed; j++) normalized[i + j] = '';
        i += soundAlike.consumed - 1;
        matchedThisWord = true;
        break;
      }
    }

    // Last chance: forgive small transcription errors ("fastbawl" -> fastball).
    if (!matchedThisWord && word.length >= 4) {
      for (const category of PITCH_CATEGORIES) {
        const closest = CATEGORY_ALIASES[category].find(alias => looksLikeWord(word, normalizeWord(alias)));
        if (closest) {
          matches.push(
            makeMatch(
              category,
              tokens[i].raw,
              'fuzzy',
              category === correctCategory,
              tokens[i].start,
              tokens[i].end,
            ),
          );
          break;
        }
      }
    }
  }

  return matches;
}

/**
 * Scores a general-mode round. Players can answer with either a category name
 * ("breaking ball") or a specific pitch ("curveball"), which is then mapped to
 * its category using the same pitch vocabulary as specific mode.
 */
export function matchCategories(transcript: string, correctCategory: PitchCategory | '' = ''): CategoryMatch[] {
  const categoryMatches = matchCategoryWords(transcript, correctCategory);
  const pitchMatches: CategoryMatch[] = matchPitches(transcript).flatMap(match => {
    const category = categoryForPitch(match.pitch);
    if (!category) return [];
    return [
      makeMatch(
        category,
        match.matchedWord,
        match.method,
        category === correctCategory,
        match.startIndex,
        match.endIndex,
      ),
    ];
  });

  const seenStarts = new Set<number>();
  return [...categoryMatches, ...pitchMatches]
    .sort((a, b) => a.startIndex - b.startIndex)
    .filter(match => {
      if (seenStarts.has(match.startIndex)) return false;
      seenStarts.add(match.startIndex);
      return true;
    });
}

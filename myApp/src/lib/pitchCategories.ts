/**
 * Pitch categories used by "general" mode.
 *
 * The keys are the pitch names that appear in pitchVideos.json, so every
 * playable pitch has exactly one category.
 */
export const PITCH_CATEGORIES = ['fastball', 'offspeed', 'breaking'] as const;

export type PitchCategory = (typeof PITCH_CATEGORIES)[number];

/** Player-facing wording for each category. */
export const CATEGORY_LABELS: Record<PitchCategory, string> = {
  fastball: 'Fastball',
  offspeed: 'Offspeed',
  breaking: 'Breaking ball',
};

/** Pitches that belong to each category (all of them have video clips). */
export const CATEGORY_PITCHES: Record<PitchCategory, readonly string[]> = {
  fastball: ['cutter', '4-seamer', '2-seamer'],
  offspeed: ['splitter', 'changeup', 'knuckleball', 'screwball'],
  breaking: ['slider', 'curveball', 'sweeper', 'slurve'],
};

const PITCH_TO_CATEGORY = new Map<string, PitchCategory>(
  PITCH_CATEGORIES.flatMap(category =>
    CATEGORY_PITCHES[category].map(pitch => [pitch, category] as const),
  ),
);

/** Maps a specific pitch name (e.g. "slurve") to its category, if we know it. */
export function categoryForPitch(pitch: string): PitchCategory | null {
  return PITCH_TO_CATEGORY.get(pitch) ?? null;
}

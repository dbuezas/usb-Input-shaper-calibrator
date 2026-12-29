import type { CorneringSettings, ShaperTaps } from '../input-shaper';
import { klipperScoreFromMagnitudeSpectrumFromTaps } from './klipper';
import { REMAINING_VIBRATION_TARGET } from '@/constants';
import { remainingVibrationScorer } from './remaining-vibration';

/** Lower is better in both. */
export type ShaperScoreMode = 'remaining_vibration' | 'klipper';

/** Prepares the spectrum once, for scoring many shapers on it. */
export const makeShaperScorer = (
  magnitudes: Float32Array,
  scoreMode: ShaperScoreMode,
  cornering: CorneringSettings,
  scoreRangeHz: [number, number]
): ((taps: ShaperTaps) => number) => {
  switch (scoreMode) {
    case 'remaining_vibration':
      return remainingVibrationScorer(magnitudes, scoreRangeHz);
    case 'klipper':
      return (taps) =>
        klipperScoreFromMagnitudeSpectrumFromTaps(magnitudes, taps, cornering, scoreRangeHz);
  }
};

export const scoreCandidateFromTaps = (
  magnitudes: Float32Array,
  taps: ShaperTaps,
  scoreMode: ShaperScoreMode,
  cornering: CorneringSettings,
  scoreRangeHz: [number, number]
) => makeShaperScorer(magnitudes, scoreMode, cornering, scoreRangeHz)(taps);

/**
 * The one shaper to pick from a list. Klipper's score already weighs max accel in, so its lowest
 * score. Remaining vibration does not: the highest max accel within REMAINING_VIBRATION_TARGET, or
 * the least ringing when none gets there.
 */
export const pickBest = <T extends { score: number; maxAccel: number }>(
  results: readonly T[],
  scoreMode: ShaperScoreMode
) => {
  let best: T | undefined;
  for (const r of results) {
    if (!best) best = r;
    else if (scoreMode === 'klipper') {
      if (r.score < best.score) best = r;
    } else {
      const ok = r.score <= REMAINING_VIBRATION_TARGET;
      const bestOk = best.score <= REMAINING_VIBRATION_TARGET;
      if (ok !== bestOk ? ok : ok ? r.maxAccel > best.maxAccel : r.score < best.score) best = r;
    }
  }
  return best;
};

/** How the plot and the stats show a score. */
export const SCORE_DISPLAY: Record<
  ShaperScoreMode,
  { label: string; plot: (score: number) => number; format: (score: number) => string }
> = {
  remaining_vibration: {
    label: 'Remaining vibration (%)',
    plot: (s) => s * 100,
    format: (s) => (Number.isFinite(s) ? `${(s * 100).toFixed(1)} %` : '—'),
  },
  klipper: {
    label: 'Score (Klipper)',
    plot: (s) => s,
    format: (s) => (Number.isFinite(s) ? s.toFixed(9) : '—'),
  },
};

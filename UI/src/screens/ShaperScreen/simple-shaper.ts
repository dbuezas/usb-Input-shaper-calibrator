// Simple mode: for each shaper, the frequency that gives the highest max accel while the ringing
// left stays under the chosen limit, also when the resonance drifts a bit.
import { FREQUENCY_SLIDER_RANGE_HZ, shaperF0RangeHz } from '@/constants';
import {
  ALL_SHAPER_TYPES,
  binToHz,
  computeMarlinShaperTaps,
  type CorneringSettings,
  type InputShaperType,
  type ShaperParams,
  type ShaperTaps,
} from './input-shaper';
import {
  estimateShaperVals,
  suggestedMaxAccelFromTaps,
  SHAPER_VIBRATION_REDUCTION,
  TEST_DAMPING_RATIOS,
} from './shaper-scores/klipper';

// One slider trades ringing against corner rounding. Right also covers more resonance drift.
export type Priority = 'sharp' | 'balanced' | 'no_ringing';

export const PRIORITIES: Record<
  Priority,
  { label: string; maxRinging: number; drift: number; description: string }
> = {
  sharp: {
    label: 'Sharp corners',
    maxRinging: 0.1,
    drift: 0.05,
    description:
      'Sharpest corners, so you can also print fastest. Up to 10 % ringing. Covers ±5 % resonance drift.',
  },
  balanced: {
    label: 'Balanced',
    maxRinging: 0.07,
    drift: 0.1,
    description: 'Some of both. Up to 7 % ringing. Covers ±10 % resonance drift.',
  },
  no_ringing: {
    label: 'No ringing',
    maxRinging: 0.03,
    drift: 0.15,
    description:
      'Least ringing, but rounder corners. Print slower to keep them sharp. Up to 3 % ringing. Covers ±15 % resonance drift.',
  },
};
export const PRIORITY_ORDER: Priority[] = ['sharp', 'balanced', 'no_ringing'];

// Klipper's defaults for the damping ratio and the EI tolerance.
const SIMPLE_ZETA = 0.1;
const SIMPLE_VTOL = 0.05;
const F_STEP_HZ = 0.5;

export type SimpleCandidate = {
  params: ShaperParams;
  taps: ShaperTaps;
  fEffHz: number;
  /** Worst fraction of the vibration left (Klipper's "vibrations"), over the drift band. */
  ringing: number;
  /** Acceleration where the corner rounding reaches 0.12 mm. */
  maxAccel: number;
  meetsTarget: boolean;
};

export type RingingOptions = {
  /** Evenly spaced factors from 1 − drift to 1 + drift; 3 is −drift, 0, +drift. */
  driftPoints?: number;
  /** See `estimateShaperVals`. 'centroid': the taps' centroid. */
  endT?: number | 'centroid';
  dampingRatios?: readonly number[];
};

/** Klipper's remaining-vibration estimate, worst case with the resonance moved by up to ±drift. */
export const ringingLeft = (
  freqsHz: number[],
  psd: number[],
  taps: Pick<ShaperTaps, 'a' | 't'>,
  drift: number,
  { driftPoints = 3, endT, dampingRatios = TEST_DAMPING_RATIOS }: RingingOptions = {}
) => {
  const end =
    endT === 'centroid'
      ? taps.a.reduce((s, a, i) => s + a * taps.t[i], 0) / taps.a.reduce((s, a) => s + a, 0)
      : endT;
  const threshold = Math.max(...psd) / SHAPER_VIBRATION_REDUCTION;
  let allSum = 0;
  for (const p of psd) allSum += Math.max(p - threshold, 0);
  if (allSum <= 0) return 0;
  // Skips the bins that cannot pass the threshold: the shaper's response is at most `bound` (taps
  // after `end` grow by at most e^(ζω·(t − end)) at the highest ζ and frequency). Same result.
  const lastT = end ?? taps.t[taps.t.length - 1];
  const zwMax = 2 * Math.PI * Math.max(...freqsHz) * (1 + drift) * Math.max(...dampingRatios);
  let bound = 0;
  for (let j = 0; j < taps.a.length; j++)
    bound += Math.abs(taps.a[j]) * Math.exp(zwMax * Math.max(0, taps.t[j] - lastT));
  bound /= Math.abs(taps.a.reduce((s, a) => s + a, 0));
  const freqsKept: number[] = [];
  const psdKept: number[] = [];
  for (let i = 0; i < psd.length; i++)
    if (psd[i] * bound > threshold) {
      freqsKept.push(freqsHz[i]);
      psdKept.push(psd[i]);
    }
  let worst = 0;
  for (let k = 0; k < driftPoints; k++) {
    const d = driftPoints > 1 ? 1 - drift + (2 * drift * k) / (driftPoints - 1) : 1;
    const shifted = freqsKept.map((f) => f * d);
    for (const dr of dampingRatios) {
      const vals = estimateShaperVals(taps.a, taps.t, dr, shifted, end);
      let remaining = 0;
      for (let i = 0; i < psdKept.length; i++)
        remaining += Math.max(vals[i] * psdKept[i] - threshold, 0);
      worst = Math.max(worst, remaining / allSum);
    }
  }
  return worst;
};

export const spectrumInRange = (
  magnitudes: Float32Array,
  rangeHz: readonly [number, number] = FREQUENCY_SLIDER_RANGE_HZ
) => {
  const fMin = Math.min(...rangeHz);
  const fMax = Math.max(...rangeHz);
  const freqsHz: number[] = [];
  const psd: number[] = [];
  for (let i = 0; i < magnitudes.length; i++) {
    const f = binToHz(i);
    if (f < fMin) continue;
    if (f > fMax) break;
    freqsHz.push(f);
    psd.push(magnitudes[i] * magnitudes[i]);
  }
  return { freqsHz, psd };
};

/** Every distinct shaper Marlin can run for this type (it rounds the tap spacing to FTM_FS). */
export const candidatesForType = (
  type: InputShaperType,
  ftmFs: number,
  zeta = SIMPLE_ZETA,
  vtol = SIMPLE_VTOL
) => {
  const [fMin, fMax] = shaperF0RangeHz(ftmFs);
  const byTaps = new Map<string, { params: ShaperParams; taps: ShaperTaps }>();
  for (let fHz = fMin; fHz <= fMax; fHz += F_STEP_HZ) {
    const params = { type, fHz, zeta, vtol };
    const taps = computeMarlinShaperTaps(params, ftmFs);
    const key = taps.t.join();
    // Keep the f0 closest to the effective notch, so the G-code says what Marlin really runs.
    const prev = byTaps.get(key);
    if (!prev || Math.abs(fHz - taps.fEffHz) < Math.abs(prev.params.fHz - taps.fEffHz))
      byTaps.set(key, { params, taps });
  }
  return [...byTaps.values()];
};

/** Best candidate per shaper type for the priority, sorted by max accel (highest first). */
export const rankShapers = (
  magnitudes: Float32Array,
  priority: Priority,
  cornering: CorneringSettings,
  ftmFs: number,
  types: readonly InputShaperType[] = ALL_SHAPER_TYPES
): SimpleCandidate[] => {
  const { maxRinging, drift } = PRIORITIES[priority];
  const { freqsHz, psd } = spectrumInRange(magnitudes);
  if (!psd.length || Math.max(...psd) <= 0) return [];

  const best = types.map((type) => {
    const all = candidatesForType(type, ftmFs).map(({ params, taps }): SimpleCandidate => {
      const ringing = ringingLeft(freqsHz, psd, taps, drift);
      return {
        params,
        taps,
        fEffHz: taps.fEffHz,
        ringing,
        maxAccel: suggestedMaxAccelFromTaps(taps, cornering),
        meetsTarget: ringing <= maxRinging,
      };
    });
    const ok = all.filter((c) => c.meetsTarget);
    return ok.length
      ? ok.reduce((a, b) => (b.maxAccel > a.maxAccel ? b : a))
      : all.reduce((a, b) => (b.ringing < a.ringing ? b : a));
  });

  return best.sort(
    (a, b) =>
      Number(b.meetsTarget) - Number(a.meetsTarget) ||
      (a.meetsTarget ? b.maxAccel - a.maxAccel : a.ringing - b.ringing)
  );
};

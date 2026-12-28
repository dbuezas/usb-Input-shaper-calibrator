// Custom shaper: up to CUSTOM_SHAPER_MAX_TAPS taps with free gains and free delays on the FTM_FS
// grid (Marlin runs every shaper as gains Ai at whole-sample delays Ni), fitted to the measured
// spectrum. Taps that are not needed end up with zero gain.
import {
  CUSTOM_SHAPER_DRIFT_POINTS,
  CUSTOM_SHAPER_MAX_TAPS,
  customShaperMaxDelaySamples,
} from '@/constants';
import {
  ALL_SHAPER_TYPES,
  isEiFamily,
  type CorneringSettings,
  type ShaperParams,
  type ShaperTaps,
} from './input-shaper';
import { suggestedMaxAccelFromTaps } from './shaper-scores/klipper';
import { candidatesForType, PRIORITIES, ringingLeft, spectrumInRange } from './simple-shaper';
import type { Priority } from './simple-shaper';

type Taps = Pick<ShaperTaps, 'a' | 't'>;

/** Gains and delays (in FTM_FS samples), as Marlin's Ai and Ni would hold them. */
export type CustomTaps = { a: number[]; n: number[] };

/**
 * What the fit aims for. `maxAccel`: the highest max accel with ringing ≤ maxRinging (Simple
 * mode's goal). `minRinging`: the least ringing with max accel ≥ minAccel.
 */
export type Goal =
  | { kind: 'maxAccel'; maxRinging: number }
  | { kind: 'minRinging'; minAccel: number };

export type Scored = { taps: Taps; ringing: number; maxAccel: number; meetsTarget: boolean };

export type FitOptions = {
  priority: Priority;
  cornering: CorneringSettings;
  ftmFs: number;
  /** Default: Simple mode's goal for the priority. */
  goal?: Goal;
  /** Search steps per start. */
  iterations?: number;
  /** Random starts, on top of one start from the best shaper of each standard type. */
  randomStarts?: number;
  seed?: number;
  driftPoints?: number;
  /** Damping ratios the ringing is checked at. Default: Klipper's. */
  dampingRatios?: readonly number[];
};

/** Merges taps at the same delay, drops zero gains, sorts by delay, starts at 0, sums to 1. */
export const normalizeTaps = ({ a, n }: CustomTaps): CustomTaps => {
  const byN = new Map<number, number>();
  for (let i = 0; i < a.length; i++) if (a[i] > 0) byN.set(n[i], (byN.get(n[i]) ?? 0) + a[i]);
  const ns = [...byN.keys()].sort((x, y) => x - y);
  const sum = ns.reduce((s, k) => s + byN.get(k)!, 0);
  return { a: ns.map((k) => byN.get(k)! / sum), n: ns.map((k) => k - ns[0]) };
};

export const toShaperTaps = (taps: CustomTaps, ftmFs: number): Taps => ({
  a: taps.a,
  t: taps.n.map((k) => k / ftmFs),
});

// Small, seedable PRNG (mulberry32), so a fit can be repeated.
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Scores shapers on a spectrum for a goal, and orders them: meeting the target first. */
export const makeScorer = (magnitudes: Float32Array, options: FitOptions) => {
  const { maxRinging, drift } = PRIORITIES[options.priority];
  const goal = options.goal ?? { kind: 'maxAccel', maxRinging };
  const { freqsHz, psd } = spectrumInRange(magnitudes);
  const points = options.driftPoints ?? CUSTOM_SHAPER_DRIFT_POINTS;
  const score = (taps: Taps): Scored => {
    // Measured at the first tap for every shaper (see estimateShaperVals): fair across lengths.
    const ringing = ringingLeft(freqsHz, psd, taps, drift, {
      driftPoints: points,
      endT: 0,
      dampingRatios: options.dampingRatios,
    });
    const maxAccel = suggestedMaxAccelFromTaps(taps, options.cornering);
    const meetsTarget =
      goal.kind === 'maxAccel' ? ringing <= goal.maxRinging : maxAccel >= goal.minAccel;
    return { taps, ringing, maxAccel, meetsTarget };
  };
  const isBetter = (x: Scored, y: Scored) => {
    if (x.meetsTarget !== y.meetsTarget) return x.meetsTarget;
    const byAccel = goal.kind === 'maxAccel' ? x.meetsTarget : !x.meetsTarget;
    return byAccel ? x.maxAccel > y.maxAccel : x.ringing < y.ringing;
  };
  return { score, isBetter };
};

/**
 * The best shaper of the standard types, scored like the custom one. By default with Simple
 * mode's ζ and vtol; `grid` also tries other values (Marlin takes them as M493 I and Q).
 */
export const bestStandard = (
  magnitudes: Float32Array,
  options: FitOptions,
  grid?: { zetas: readonly number[]; vtols: readonly number[] }
) => {
  const { score, isBetter } = makeScorer(magnitudes, options);
  let best: (Scored & { params: ShaperParams; fEffHz: number }) | undefined;
  for (const type of ALL_SHAPER_TYPES)
    for (const zeta of grid?.zetas ?? [undefined])
      for (const vtol of grid && isEiFamily(type) ? grid.vtols : [undefined])
        for (const { params, taps } of candidatesForType(type, options.ftmFs, zeta, vtol)) {
          const s = { ...score(taps), params, fEffHz: taps.fEffHz };
          if (!best || isBetter(s, best)) best = s;
        }
  return best;
};

/**
 * (1+1) evolution strategy with the 1/5 success rule, from the best shaper of each standard type
 * (so it never ends worse than those) and from random starts.
 */
export const fitCustomShaper = (magnitudes: Float32Array, options: FitOptions) => {
  const { ftmFs, iterations = 1500, randomStarts = 4, seed = 1 } = options;
  const random = rng(seed);
  const gauss = () =>
    Math.sqrt(-2 * Math.log(random() || 1e-12)) * Math.cos(2 * Math.PI * random());
  const maxN = customShaperMaxDelaySamples(ftmFs);
  const { score, isBetter } = makeScorer(magnitudes, options);
  const evaluate = (taps: CustomTaps) => {
    const custom = normalizeTaps(taps);
    return { custom, ...score(toShaperTaps(custom, ftmFs)) };
  };

  // Starts: the best of each standard type, padded to CUSTOM_SHAPER_MAX_TAPS with zero-gain taps.
  const starts: CustomTaps[] = [];
  for (const type of ALL_SHAPER_TYPES) {
    let best: Scored | undefined;
    for (const { taps } of candidatesForType(type, ftmFs)) {
      const s = score(taps);
      if (!best || isBetter(s, best)) best = s;
    }
    if (!best) continue;
    const n = best.taps.t.map((t) => Math.round(t * ftmFs));
    const a = [...best.taps.a];
    while (a.length < CUSTOM_SHAPER_MAX_TAPS) {
      a.push(0);
      n.push(Math.round(random() * maxN));
    }
    starts.push({ a, n });
  }
  for (let i = 0; i < randomStarts; i++)
    starts.push({
      a: Array.from({ length: CUSTOM_SHAPER_MAX_TAPS }, () => random()),
      n: [
        0,
        ...Array.from({ length: CUSTOM_SHAPER_MAX_TAPS - 1 }, () => Math.round(random() * maxN)),
      ],
    });

  let best: ReturnType<typeof evaluate> | undefined;
  for (const start of starts) {
    // Keeps CUSTOM_SHAPER_MAX_TAPS slots (zero gains included) while searching.
    let cur = { slots: start, scored: evaluate(start) };
    let sigmaN = 3;
    let sigmaA = 0.1;
    let successes = 0;
    for (let it = 1; it <= iterations; it++) {
      const a = cur.slots.a.map((v) => (random() < 0.5 ? Math.max(0, v + sigmaA * gauss()) : v));
      const n = cur.slots.n.map((v, i) =>
        i > 0 && random() < 0.5 ? Math.min(maxN, Math.max(0, Math.round(v + sigmaN * gauss()))) : v
      );
      // Sometimes switches a tap off, so fewer taps can win.
      if (random() < 0.05) a[Math.floor(random() * a.length)] = 0;
      if (!a.some((v) => v > 0)) continue;
      const scored = evaluate({ a, n });
      if (!isBetter(cur.scored, scored)) {
        cur = { slots: { a, n }, scored };
        successes++;
      }
      if (it % 20 === 0) {
        const f = successes / 20 > 0.2 ? 1.5 : 1 / 1.5;
        sigmaN = Math.min(maxN / 2, Math.max(0.5, sigmaN * f));
        sigmaA = Math.min(0.5, Math.max(0.002, sigmaA * f));
        successes = 0;
      }
    }
    if (!best || isBetter(cur.scored, best)) best = cur.scored;
  }
  return best!;
};

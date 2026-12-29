// Do the shaper scores order shapers the way the corner simulation does?
//   bun experiments/score-check.ts <klipper csv folder> [--shard i/n] [--axes N]
// For each printer axis: a grid of standard shapers, grouped by max accel (10 % wide groups). In each
// group, every score picks its best shaper; its regret is how much more wall ripple that shaper
// leaves in the corner simulation than the best one of the group. Advanced mode keeps a Pareto
// frontier of score against max accel, so this is the property it relies on.
import { FREQUENCY_SLIDER_RANGE_HZ } from '@/constants';
import {
  ALL_SHAPER_TYPES,
  computeMarlinShaperTaps,
  isEiFamily,
  type ShaperTaps,
} from '@/screens/ShaperScreen/input-shaper';
import { makeShaperScorer } from '@/screens/ShaperScreen/shaper-scores';
import {
  estimateShaperVals,
  suggestedMaxAccelFromTaps,
} from '@/screens/ShaperScreen/shaper-scores/klipper';
import { ringingLeft, spectrumInRange } from '@/screens/ShaperScreen/simple-shaper';
import { corner, FTM_FS, JD } from './cases';
import { loadKlipperCsvs, modesFromSpectrum } from './klipper-csv';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const [shard, shards] = (opt('--shard') ?? '0/1').split('/').map(Number);
const maxAxes = Number(opt('--axes') ?? 1e9);
const DRIFT = 0.1;

const centroid = (t: ShaperTaps) => t.a.reduce((s, a, i) => s + a * t.t[i], 0);
const residualRms = (
  freqs: number[],
  mags: number[],
  taps: ShaperTaps,
  weight: (f: number) => number
) => {
  const h = estimateShaperVals(taps.a, taps.t, 0.1, freqs, centroid(taps));
  let s = 0;
  for (let i = 0; i < freqs.length; i++) s += (h[i] * mags[i] * weight(freqs[i])) ** 2;
  return Math.sqrt(s / freqs.length);
};

type Metric = (c: { taps: ShaperTaps }) => number;

// One axis per printer axis group, the latest measurement.
const all = loadKlipperCsvs(args[0]);
const groups = new Map<string, (typeof all)[number]>();
for (const m of all) {
  const prev = groups.get(m.group);
  if (!prev || m.file > prev.file) groups.set(m.group, m);
}
const axes = [...groups.values()].sort((a, b) => a.file.localeCompare(b.file)).slice(0, maxAxes);

for (let n = shard; n < axes.length; n += shards) {
  const m = axes[n];
  const { freqsHz, psd } = spectrumInRange(m.magnitudes);
  const mags = psd.map(Math.sqrt);
  const modes = modesFromSpectrum(m.magnitudes, 0.1);
  // The app's two scores, then variants of the ringing estimate.
  const klipper = makeShaperScorer(m.magnitudes, 'klipper', JD, FREQUENCY_SLIDER_RANGE_HZ);
  const remaining = makeShaperScorer(
    m.magnitudes,
    'remaining_vibration',
    JD,
    FREQUENCY_SLIDER_RANGE_HZ
  );
  const metrics: Record<string, Metric> = {
    klipper: ({ taps }) => klipper(taps),
    remainingVibration: ({ taps }) => remaining(taps),
    klipperVibrs: ({ taps }) => ringingLeft(freqsHz, psd, taps, 0, { driftPoints: 1 }),
    simpleMode: ({ taps }) => ringingLeft(freqsHz, psd, taps, DRIFT),
    residualRms: ({ taps }) => residualRms(freqsHz, mags, taps, () => 1),
    residualRmsPerF: ({ taps }) => residualRms(freqsHz, mags, taps, (f) => 1 / f),
  };
  const cands: {
    taps: ShaperTaps;
    accel: number;
    ripple: number;
    scores: Record<string, number>;
  }[] = [];
  const seen = new Set<string>();
  for (const type of ALL_SHAPER_TYPES)
    for (let fHz = 20; fHz <= 150; fHz += 2.5)
      for (const zeta of [0, 0.05, 0.1, 0.15, 0.2])
        for (const vtol of isEiFamily(type) ? [0.02, 0.05, 0.1, 0.2] : [0.05]) {
          const taps = computeMarlinShaperTaps({ type, fHz, zeta, vtol }, FTM_FS);
          const key = taps.a.map((a) => a.toFixed(3)).join() + taps.t.join();
          if (seen.has(key)) continue;
          seen.add(key);
          const accel = suggestedMaxAccelFromTaps(taps, JD);
          const ripple = corner(taps, modes, DRIFT).rippleBandUm;
          const scores = Object.fromEntries(
            Object.entries(metrics).map(([k, f]) => [k, f({ taps })])
          );
          cands.push({ taps, accel, ripple, scores });
        }
  const bins = new Map<number, typeof cands>();
  for (const c of cands) {
    if (!(c.accel > 0)) continue;
    const b = Math.floor(Math.log(c.accel) / 0.1);
    (bins.get(b) ?? bins.set(b, []).get(b)!).push(c);
  }
  const regret: Record<string, number[]> = { random: [] };
  for (const k of Object.keys(metrics)) regret[k] = [];
  for (const group of bins.values()) {
    if (group.length < 8) continue;
    const best = Math.min(...group.map((c) => c.ripple));
    const median = [...group].sort((a, b) => a.ripple - b.ripple)[Math.floor(group.length / 2)]
      .ripple;
    regret.random.push(median / best - 1);
    for (const k of Object.keys(metrics)) {
      const pick = group.reduce((a, b) => (b.scores[k] < a.scores[k] ? b : a));
      regret[k].push(pick.ripple / best - 1);
    }
  }
  console.log(
    JSON.stringify({ file: m.file, peaks: modes.length, candidates: cands.length, regret })
  );
}

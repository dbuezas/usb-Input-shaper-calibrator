// Offline experiment: how much a custom shaper (src/screens/ShaperScreen/custom-shaper.ts) gains
// over the best standard Marlin shaper. Run from UI/, one JSON line per case on stdout:
//   bun experiments/custom-shaper.ts synthetic [--quick] [--shard i/n]
//   bun experiments/custom-shaper.ts klipper <folder of Klipper CSVs> [--quick] [--shard i/n]
// then `bun experiments/custom-shaper-report.ts <jsonl files>` for the tables.
//
// For each case and priority:
// - std: the best standard shaper for Simple mode's goal (ringing within the limit, then max accel),
//   with Simple mode's ζ 0.1 and vtol 0.05.
// - tuned: the same, also trying other ζ (the measured ones too) and vtol: what Marlin can already do.
// - equalRinging: the custom shaper with the highest max accel and no more ringing than std.
// - equalAccel: the custom shaper with the least ringing and no less max accel than std.
// Each is fitted on one spectrum ("fit") and checked on another ("check"): the noise-free
// spectrum for synthetic cases, another measurement of the same printer axis for Klipper data.
// Ringing is also checked with 1.5 times the drift (a resonance that moved more than planned).
import { ACTUAL_RESOLUTION, MAX_SPECTRUM_BINS } from '@/constants';
import {
  bestStandard,
  fitCustomShaper,
  makeScorer,
  type FitOptions,
  type Scored,
} from '@/screens/ShaperScreen/custom-shaper';
import { cornerCutMm, simulateCorner, wallRippleMm } from '@/screens/ShaperScreen/corner-sim';
import type { ShaperTaps } from '@/screens/ShaperScreen/input-shaper';
import {
  PRIORITIES,
  PRIORITY_ORDER,
  ringingLeft,
  spectrumInRange,
  type Priority,
} from '@/screens/ShaperScreen/simple-shaper';
import { loadKlipperCsvs, modesFromSpectrum, peaks } from './klipper-csv';

type Taps = Pick<ShaperTaps, 'a' | 't'>;
type Mode = { hz: number; zeta: number; gain: number };
type Case = {
  name: string;
  fit: Float32Array;
  check: Float32Array;
  /** Resonances for the corner simulation: known (synthetic) or read from the check spectrum. */
  modes?: Mode[];
  checkKind: 'truth' | 'other measurement' | 'same';
};

const SYNTHETIC: { name: string; modes: Mode[] }[] = [
  { name: 'single 55 Hz, ζ 0.06', modes: [{ hz: 55, zeta: 0.06, gain: 1 }] },
  { name: 'single 40 Hz, sharp ζ 0.03', modes: [{ hz: 40, zeta: 0.03, gain: 1 }] },
  { name: 'single 55 Hz, broad ζ 0.15', modes: [{ hz: 55, zeta: 0.15, gain: 1 }] },
  {
    name: 'two peaks 45 + 70 Hz',
    modes: [
      { hz: 45, zeta: 0.06, gain: 1 },
      { hz: 70, zeta: 0.06, gain: 1 },
    ],
  },
  {
    name: 'split peak 50 + 58 Hz',
    modes: [
      { hz: 50, zeta: 0.05, gain: 1 },
      { hz: 58, zeta: 0.05, gain: 0.8 },
    ],
  },
  {
    name: 'bed slinger 35 + 90 Hz',
    modes: [
      { hz: 35, zeta: 0.06, gain: 1 },
      { hz: 90, zeta: 0.06, gain: 0.5 },
    ],
  },
  {
    name: 'three modes 40 + 65 + 110 Hz',
    modes: [
      { hz: 40, zeta: 0.06, gain: 0.6 },
      { hz: 65, zeta: 0.06, gain: 1 },
      { hz: 110, zeta: 0.08, gain: 0.4 },
    ],
  },
];

const JD = { model: 'junction_deviation', value: 0.013 } as const;
const FTM_FS = 1000;
const PRINT_ACCEL = 5000;
const args = process.argv.slice(2);
const quick = args.includes('--quick');
const shardArg = args[args.indexOf('--shard') + 1];
const [shard, shards] = args.includes('--shard') ? shardArg.split('/').map(Number) : [0, 1];
// Damping ratios the ringing is fitted and checked at (default: Klipper's 0.075, 0.1, 0.15), or
// `measured`: the ζ of each peak of the fitted spectrum (from its half-power width).
const zetasArg = args.includes('--zetas') ? args[args.indexOf('--zetas') + 1] : undefined;
const zetasFor = (fit: Float32Array) =>
  zetasArg === 'measured'
    ? [...new Set(modesFromSpectrum(fit).map((m) => Number(m.zeta.toFixed(3))))]
    : zetasArg?.split(',').map(Number);

const synthSpectrum = (modes: Mode[], noise = 0, seed = 7) => {
  let s = seed;
  const random = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const mags = new Float32Array(MAX_SPECTRUM_BINS);
  for (let i = 0; i < mags.length; i++) {
    const f = i * ACTUAL_RESOLUTION;
    let m = 0.05;
    for (const { hz, zeta, gain } of modes) {
      const r = f / hz;
      m += gain / Math.sqrt((1 - r * r) ** 2 + (2 * zeta * r) ** 2);
    }
    const g = Math.sqrt(-2 * Math.log(random() || 1e-12)) * Math.cos(2 * Math.PI * random());
    mags[i] = m * Math.exp(noise * g);
  }
  return mags;
};

const cases = (): Case[] => {
  if (args[0] === 'synthetic')
    return SYNTHETIC.map(({ name, modes }) => ({
      name,
      modes,
      fit: synthSpectrum(modes, 0.15),
      check: synthSpectrum(modes),
      checkKind: 'truth',
    }));
  const all = loadKlipperCsvs(args[1]);
  const groups = new Map<string, typeof all>();
  for (const m of all) groups.set(m.group, [...(groups.get(m.group) ?? []), m]);
  return [...groups].map(([group, ms]) => {
    const fit = ms[ms.length - 1];
    // The latest other measurement whose main peak is within 10 %: same hardware, most likely.
    const mainHz = peaks(fit.magnitudes)[0]?.hz ?? 0;
    const other = ms
      .slice(0, -1)
      .reverse()
      .find((m) => Math.abs((peaks(m.magnitudes)[0]?.hz ?? 0) / mainHz - 1) <= 0.1);
    const check = other?.magnitudes ?? fit.magnitudes;
    return {
      name: `${group} (${fit.file})`,
      modes: modesFromSpectrum(check),
      fit: fit.magnitudes,
      check,
      checkKind: other ? 'other measurement' : 'same',
    };
  });
};

// Corner simulation: one path per mode, weighted by its gain (the deviations add up), with all
// resonances moved by `shift`.
const cornerAt = (taps: Taps, modes: Mode[], shift: number) => {
  const total = modes.reduce((s, m) => s + m.gain, 0);
  const paths = modes.map((m) =>
    simulateCorner(taps, { peakHz: m.hz * shift, zeta: m.zeta, measured: true }, PRINT_ACCEL, JD)
  );
  const points = paths[0].points.map((_, k) => {
    let x = 0;
    let y = 0;
    paths.forEach((p, j) => {
      x += (modes[j].gain / total) * p.points[k][0];
      y += (modes[j].gain / total) * p.points[k][1];
    });
    return [x, y] as [number, number];
  });
  return { cutUm: cornerCutMm({ points }) * 1000, rippleUm: wallRippleMm({ points }, 2) * 1000 };
};

/** At the nominal resonances, and the worst ripple with them moved across the drift band. */
const corner = (taps: Taps, modes: Mode[], drift: number) => {
  const nominal = cornerAt(taps, modes, 1);
  const shifts = [1 - drift, 1 - drift / 2, 1 + drift / 2, 1 + drift];
  const worst = Math.max(nominal.rippleUm, ...shifts.map((d) => cornerAt(taps, modes, d).rippleUm));
  return { ...nominal, rippleBandUm: worst };
};

const priorities: Priority[] = args[0] === 'synthetic' ? PRIORITY_ORDER : ['balanced'];
const list = cases().filter((_, i) => i % shards === shard);
for (const c of list) {
  const zetas = zetasFor(c.fit);
  for (const priority of priorities) {
    const base: FitOptions = {
      priority,
      cornering: JD,
      ftmFs: FTM_FS,
      iterations: quick ? 300 : 800,
      randomStarts: quick ? 1 : 4,
      dampingRatios: zetas,
    };
    const t0 = performance.now();
    const std = bestStandard(c.fit, base)!;
    const tuned = bestStandard(c.fit, base, {
      zetas: [...new Set([0.02, 0.04, 0.06, 0.08, 0.1, 0.15, ...(zetas ?? [])])],
      vtols: [0.02, 0.05, 0.1, 0.2],
    })!;
    // Compared with the tuned standard shaper: the gain that needs a new shaper in Marlin.
    const equalRinging = fitCustomShaper(c.fit, {
      ...base,
      goal: { kind: 'maxAccel', maxRinging: tuned.ringing },
    });
    const equalAccel = fitCustomShaper(c.fit, {
      ...base,
      goal: { kind: 'minRinging', minAccel: tuned.maxAccel },
    });
    const { score: onCheck } = makeScorer(c.check, base);
    const { freqsHz, psd } = spectrumInRange(c.check);
    const wide = (taps: Taps) =>
      ringingLeft(freqsHz, psd, taps, PRIORITIES[priority].drift * 1.5, {
        driftPoints: 21,
        endT: 0,
        dampingRatios: zetas,
      });
    const report = (s: Scored) => ({
      taps: s.taps.a.map((a, i) => [Number(a.toFixed(4)), Math.round(s.taps.t[i] * FTM_FS)]),
      maxAccel: Math.round(s.maxAccel),
      ringingFit: s.ringing,
      ringingCheck: onCheck(s.taps).ringing,
      ringingWide: wide(s.taps),
      ...(c.modes ? corner(s.taps, c.modes, PRIORITIES[priority].drift) : {}),
    });
    console.log(
      JSON.stringify({
        case: c.name,
        source: args[0],
        priority,
        checkKind: c.checkKind,
        peaks: peaks(c.fit).map((p) => Math.round(p.hz)),
        std: { type: std.params.type, fEffHz: Number(std.fEffHz.toFixed(1)), ...report(std) },
        tuned: {
          type: tuned.params.type,
          fEffHz: Number(tuned.fEffHz.toFixed(1)),
          zeta: tuned.params.zeta,
          vtol: tuned.params.vtol,
          ...report(tuned),
        },
        equalRinging: report(equalRinging),
        equalAccel: report(equalAccel),
        zetas,
        seconds: Number(((performance.now() - t0) / 1000).toFixed(1)),
      })
    );
  }
}

# Custom input shaper: offline evaluation

Question: would a shaper with free gains and delays, fitted to each printer's measured resonance,
beat Marlin's standard shapers (ZV, MZV, ZVD, ZVDD, ZVDDD, EI, 2HEI, 3HEI) by enough to add it to
Marlin?

Short answer: not with what I can measure offline. Compared with standard shapers whose ζ and vtol
are also chosen from the measurement (which Marlin already accepts as `M493 I` and `Q`), the custom
shaper leaves the simulated corner about the same (median 0 % wall ripple, −3 % corner cut). It is
clearly better on about a quarter of the axes and clearly worse on a sixth, and part of its gain on
the ringing metric disappears on a second measurement of the same axis. Real prints decide it, see
the end.

## What a custom shaper is here

- Up to 5 taps (`CUSTOM_SHAPER_MAX_TAPS`), as many as ZVDDD and 3HEI have.
- Gains ≥ 0 that add up to 1, delays in whole FTM_FS samples, the last one at most
  `4 * CALC_N1(0.5)` samples (104 at FTM_FS 1000). That is the delay buffer Marlin already has
  for ZVDDD and 3HEI (`ftm_shaping_max_i` and `ftm_shaping_ni_size` in
  `Marlin/src/module/ft_motion/shaping.h`), so in Marlin it would only mean filling `Ai[]` and
  `Ni[]` from G-code: no more RAM, and no more CPU than 3HEI.
- Fitted by `fitCustomShaper` (`src/screens/ShaperScreen/custom-shaper.ts`), a (1+1) evolution
  strategy started from the best shaper of each standard type, so it never ends worse than those
  on the metric it is fitted with. About 5 s per axis on one core.

## Data

- 7 synthetic spectra (one to three resonances), fitted with 15 % noise per bin and checked on the
  noise-free spectrum.
- 142 printer axes from 256 public Klipper CSVs (`resonances_*.csv`, `calibration_data_*.csv`,
  `psd_xyz` column) found with GitHub code search: Voron 2.4, Trident, V0, Switchwire, Ender 3,
  Ender 3 S1, Sovol SV01, Neptune 4 Pro, CR-10 and others. Half of them have two or more peaks
  above a quarter of the highest one. `experiments/fetch-klipper-csvs.ts` downloads them; they
  belong to their authors and are not in this repo. For 49 axes there is a second measurement of
  the same axis with the main peak within 10 %, used to check for overfitting.

## How the shapers are compared

- Ringing: Simple mode's metric (Klipper's remaining vibration, worst over the "balanced" drift
  band of ±10 %, 9 points), with the two changes below.
- Max accel: the acceleration where Klipper's smoothing reaches 0.12 mm.
- Corner simulation, independent of the metric: `simulateCorner` with the resonances of the
  spectrum (each peak's frequency, ζ from its half-power width, gain from its height), at
  5000 mm/s² and junction deviation 0.013 mm. Corner cut is the rounding; wall ripple is the
  ringing, the worst over the drift band.
- For each axis: the shaper Simple mode picks now (ζ 0.1, vtol 0.05), the best standard shaper
  with ζ and vtol also tried over a grid that includes the measured ζ ("tuned"), and the custom
  shaper fitted for the same max accel as the tuned one.

## Traps on the way

Each of these first made the custom shaper look far better than it is.

1. **Klipper's metric measures the vibration at the last tap.** The natural decay during the
   shaper counts as reduction, so a zero-gain tap at 75 ms "reduced" the ringing of an unshaped
   move to 7 %. The first fit reported +1000 % max accel this way, with 5 to 10 times more ripple
   in the corner simulation. Fix: `estimateShaperVals` takes `endT`, and the custom shaper and its
   comparisons measure every shaper at the same instant (`endT = 0`). Simple mode is unchanged.
2. **With a common instant, the worst of Klipper's test dampings (0.075, 0.1, 0.15) is always
   0.15.** The fit then cancels the vibration of a resonance with ζ 0.15 while real ones have
   0.02–0.06, and the corner simulation got worse while the metric improved. Fix: fit with the
   measured ζ (`--zetas measured`).
3. **The measured ζ is also what helps the standard shapers.** Without the "tuned" baseline, the
   custom shaper got the credit for using it.
4. **Overfitting.** Against the tuned shaper, the custom one cuts the ringing by 9 % (median) on the
   measurement it was fitted on, and by 2 % on another measurement of the same axis.
5. Two endless loops in `suggestedMaxAccelFromTaps` for shapers that barely round the corner (one
   tap, or nearly one): the bisection doubled to infinity, or kept an absolute tolerance of 1e-8 at
   accels of 1e8, which a double cannot reach. Fixed in `bisectMaxTrue`, with a test. Simple mode
   never reached them.

## Results

### Synthetic spectra (fitted with noise, checked on the noise-free spectrum)

Wall ripple: worst over the drift band, µm. Cut: corner cut, µm. At 5000 mm/s².

| Case                         | Priority   | Simple mode now | Tuned standard            | Custom, same accel as tuned           | Ripple now → tuned → custom | Cut now → tuned → custom |
| ---------------------------- | ---------- | --------------- | ------------------------- | ------------------------------------- | --------------------------- | ------------------------ |
| single 55 Hz, ζ 0.06         | sharp      | ZV 55.8 Hz      | EI 83.3 Hz ζ0.019 v0.2    | 0.47@0 0.53@9                         | 1.9 → 2.7 → 3.1             | 13 → 21 → 16             |
| single 55 Hz, ζ 0.06         | balanced   | MZV 53.8 Hz     | EI 71.4 Hz ζ0.019 v0.1    | 0.34@0 0.02@2 0.35@7 0.04@11 0.25@13  | 2.4 → 2.5 → 3.3             | 31 → 31 → 28             |
| single 55 Hz, ζ 0.06         | no_ringing | ZVD 55.8 Hz     | EI 62.5 Hz ζ0.019 v0.1    | 0.27@0 0.01@7 0.44@8 0.15@15 0.13@17  | 1.7 → 2.5 → 2.2             | 55 → 45 → 47             |
| single 40 Hz, sharp ζ 0.03   | sharp      | ZV 41.9 Hz      | ZV 41.7 Hz ζ0.02          | 0.47@0 0.33@12 0.20@13                | 17.8 → 14.4 → 14.2          | 16 → 17 → 21             |
| single 40 Hz, sharp ζ 0.03   | balanced   | ZVD 45.7 Hz     | MZV 41.7 Hz ζ0.02         | 0.38@0 0.37@10 0.25@17                | 14.8 → 20.0 → 18.4          | 62 → 41 → 37             |
| single 40 Hz, sharp ζ 0.03   | no_ringing | ZVD 41.9 Hz     | EI 45.5 Hz ζ0.02 v0.05    | 0.28@0 0.42@10 0.14@18 0.16@22        | 15.2 → 16.9 → 17.8          | 82 → 71 → 64             |
| single 55 Hz, broad ζ 0.15   | sharp      | MZV 53.8 Hz     | MZV 53.6 Hz ζ0.02         | 0.31@0 0.41@7 0.28@14                 | 0.8 → 1.4 → 1.5             | 32 → 34 → 34             |
| single 55 Hz, broad ζ 0.15   | balanced   | MZV 47.1 Hz     | EI 62.5 Hz ζ0.02 v0.1     | 0.27@0 0.06@1 0.39@8 0.12@14 0.17@16  | 1.7 → 1.5 → 2.1             | 49 → 47 → 45             |
| single 55 Hz, broad ζ 0.15   | no_ringing | 2HEI 62.8 Hz    | EI 55.6 Hz ζ0.02 v0.1     | 0.32@0 0.46@9 0.22@18                 | 0.5 → 1.7 → 1.0             | 79 → 64 → 62             |
| two peaks 45 + 70 Hz         | sharp      | MZV 53.8 Hz     | MZV 53.6 Hz ζ0.012        | 0.31@0 0.42@7 0.27@14                 | 6.8 → 6.1 → 6.2             | 31 → 33 → 32             |
| two peaks 45 + 70 Hz         | balanced   | MZV 47.1 Hz     | EI 62.5 Hz ζ0.012 v0.1    | 0.31@0 0.43@8 0.10@15 0.17@16         | 6.2 → 7.0 → 7.3             | 48 → 46 → 45             |
| two peaks 45 + 70 Hz         | no_ringing | 2HEI 62.8 Hz    | 3HEI 83.3 Hz ζ0.012 v0.05 | 0.25@0 0.22@6 0.27@11 0.12@16 0.14@20 | 4.0 → 6.5 → 6.4             | 78 → 69 → 64             |
| split peak 50 + 58 Hz        | sharp      | MZV 53.8 Hz     | MZV 53.6 Hz ζ0.038        | 0.38@0 0.29@5 0.33@12                 | 1.7 → 1.5 → 2.1             | 30 → 31 → 23             |
| split peak 50 + 58 Hz        | balanced   | ZVD 55.8 Hz     | EI 62.5 Hz ζ0.038 v0.1    | 0.32@0 0.41@7 0.19@14 0.08@17         | 1.8 → 1.7 → 2.4             | 53 → 43 → 38             |
| split peak 50 + 58 Hz        | no_ringing | 2HEI 62.8 Hz    | 3HEI 83.5 Hz ζ0.06 v0.05  | 0.29@0 0.21@6 0.27@11 0.09@14 0.14@20 | 1.4 → 1.8 → 1.6             | 78 → 66 → 62             |
| bed slinger 35 + 90 Hz       | sharp      | 3HEI 71.8 Hz    | 3HEI 83.3 Hz ζ0.018 v0.1  | 0.44@0 0.18@8 0.39@16                 | 15.3 → 16.4 → 10.0          | 69 → 58 → 56             |
| bed slinger 35 + 90 Hz       | balanced   | 3HEI 62.8 Hz    | 3HEI 83.3 Hz ζ0.018 v0.2  | 0.26@0 0.05@4 0.25@8 0.28@16 0.16@23  | 11.8 → 10.5 → 11.7          | 103 → 79 → 75            |
| bed slinger 35 + 90 Hz       | no_ringing | 3HEI 31.4 Hz    | 3HEI 71.4 Hz ζ0.018 v0.1  | 0.21@0 0.26@7 0.23@14 0.23@21 0.08@27 | 26.4 → 17.2 → 16.0          | 432 → 94 → 89            |
| three modes 40 + 65 + 110 Hz | sharp      | 2HEI 83.8 Hz    | EI 71.4 Hz ζ0.02 v0.1     | 0.32@0 0.46@7 0.22@14                 | 8.8 → 10.7 → 10.4           | 37 → 31 → 29             |
| three modes 40 + 65 + 110 Hz | balanced   | 2HEI 71.8 Hz    | 3HEI 100 Hz ζ0.02 v0.1    | 0.29@0 0.41@8 0.24@15 0.06@21         | 8.8 → 9.9 → 9.5             | 57 → 53 → 56             |
| three modes 40 + 65 + 110 Hz | no_ringing | 3HEI 71.8 Hz    | 3HEI 83.4 Hz ζ0.024 v0.1  | 0.20@0 0.25@7 0.24@12 0.21@18 0.10@24 | 6.0 → 7.0 → 7.4             | 95 → 84 → 82             |

### Real printers: 142 printer axes from public Klipper CSVs (balanced)

Median (25–75 %). Negative ripple / cut is better. At 5000 mm/s².

| Group    | Axes | 1. Tuned vs now: ripple | cut               | 2. Custom vs tuned, same accel: ripple | cut              | ripple > 10 % better / worse | Same ringing: max accel (metric) |
| -------- | ---- | ----------------------- | ----------------- | -------------------------------------- | ---------------- | ---------------------------- | -------------------------------- |
| all      | 142  | -1% (-11% … +14%)       | -4% (-16% … +6%)  | +0% (-10% … +6%)                       | -3% (-15% … +1%) | 35/142 / 24/142              | +8% (+2% … +17%)                 |
| 1 peak   | 65   | +1% (-6% … +30%)        | -1% (-16% … +4%)  | -5% (-16% … +1%)                       | -3% (-13% … +1%) | 24/65 / 4/65                 | +4% (+0% … +12%)                 |
| 2 peaks  | 38   | -1% (-13% … +9%)        | -6% (-16% … +7%)  | +0% (-12% … +8%)                       | -2% (-6% … +1%)  | 10/38 / 8/38                 | +8% (+3% … +17%)                 |
| 3+ peaks | 39   | -4% (-14% … +1%)        | -4% (-13% … +16%) | +5% (+1% … +14%)                       | -9% (-29% … +2%) | 1/39 / 12/39                 | +15% (+8% … +25%)                |

### Does it hold on another measurement of the same axis? (49 axes)

- Ringing (metric) of the custom shaper vs the tuned one, same accel: -9% (-28% … -5%) on the fitted measurement, -2% (-22% … +2%) on the other one.
- With 1.5× the drift (all 142 axes): -5% (-16% … +3%); worse than the tuned one in 55/142.

## Verdict

- Against what Simple mode picks now, the custom shaper looks good on the metric. Most of that is
  the measured ζ, which standard shapers can use too, and on the corner simulation even the tuned
  standard shapers are not clearly better than today's choice (median −1 % ripple, −4 % cut). The
  measured ζ is unreliable: noise narrows the peaks, so it comes out too low (0.02 for a true 0.06).
- On top of tuned standard shapers, the custom shaper adds little: +8 % max accel at the same
  ringing on the metric (+15 % with three or more peaks), and no change in the simulated corner on
  the median. With one peak it reduces the ripple by more than 10 % on 24 of 65 axes and makes it
  worse on 4; with three or more peaks it trades ripple for a sharper corner.
- So it does not promise enough for a Marlin PR yet. What would change that:
  1. Real prints (ringing towers, or the accelerometer on the toolhead after a corner) with a
     custom shaper fitted on that printer, against the best standard one. The models here (one
     mass per peak, ζ from the peak width, Klipper's smoothing) may favour or penalize it.
  2. A better ζ estimate (fitting a resonance curve to each peak instead of the half-power width).
  3. A fitting goal closer to the corner simulation, checked on a second measurement.

## How to run it

From `UI/`:

```sh
bun experiments/fetch-klipper-csvs.ts /tmp/klipper-csv
for i in 0 1 2 3 4 5 6; do bun experiments/custom-shaper.ts synthetic --zetas measured --shard $i/7 > /tmp/synth-$i.jsonl & done
for i in 0 1 2 3 4 5 6 7; do bun experiments/custom-shaper.ts klipper /tmp/klipper-csv --zetas measured --shard $i/8 > /tmp/klipper-$i.jsonl & done
wait
bun experiments/custom-shaper-report.ts /tmp/synth-*.jsonl /tmp/klipper-*.jsonl
```

About 10 minutes on 10 cores. `--quick` runs fewer search steps; without `--zetas` the fit uses
Klipper's test dampings (trap 2).

# Do the shaper scores pick the shaper that rings least?

Advanced mode keeps, for each shaper type, the shapers with the best score for their max accel
(a Pareto frontier). So the property a score needs is this: among shapers with about the same max
accel, the one with the best score should leave the least ringing on the wall.

`score-check.ts` tests that on public Klipper resonance CSVs (`fetch-klipper-csvs.ts` downloads
them; they belong to their authors, so they stay out of this repo):

```sh
bun experiments/fetch-klipper-csvs.ts <folder>
bun experiments/score-check.ts <folder> --shard 0/8   # … up to 7/8, one JSON line per axis
```

For each printer axis (the latest measurement of each), a grid of standard shapers: all 8 types,
f0 20–150 Hz, ζ 0–0.2, vtol 0.02–0.2 for the EI family. They are grouped by max accel in 10 % wide
groups. In each group every score picks its best shaper, and its regret is how much more wall
ripple that shaper leaves in the corner simulation (`cases.ts`, `corner-sim.ts`: the resonances
read from the spectrum, ±10 % drift) than the best shaper of the group.

## Result, 142 axes

| Score | Median regret | Mean regret | Within 10 % of the best |
|---|---|---|---|
| A random shaper of the group | 73 % | 274 % | 25 % |
| Klipper's score | 25 % | 112 % | 39 % |
| Variation (removed) | 25 % | 126 % | 38 % |
| Klipper's remaining vibration alone (last tap, no drift) | 25 % | 110 % | 40 % |
| Simple mode's ringing (last tap, ±drift) | 24 % | 112 % | 41 % |
| **Remaining vibration** (centroid, ±10 % drift) | **6 %** | **82 %** | **53 %** |
| RMS of the residual spectrum | 18 % | 150 % | 43 % |
| RMS of the residual spectrum / f | 17 % | 114 % | 45 % |

Klipper's score orders shapers of the same max accel no better than its remaining vibration alone,
so the smoothing term adds nothing there. What makes the difference is where the vibration is
measured: Klipper measures at the last tap, which counts the natural decay during a long shaper as
reduction. Measured at the taps' centroid, where the shaped move prints the same spot of the wall
as an unshaped one, the estimate follows the simulation.

The truth here is a simulation with resonances read off the spectrum, not a print: it still needs
a check on a printer.

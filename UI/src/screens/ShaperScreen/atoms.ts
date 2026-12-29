import { atom, type Getter } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import {
  DEFAULT_FTM_FS_HZ,
  DEFAULT_PRINT_ACCEL,
  FREQUENCY_SLIDER_RANGE_HZ,
  SHAPER_2HEI_MIN_VTOL,
  shaperF0RangeHz,
} from '@/constants';
import {
  ALL_SHAPER_TYPES,
  computeShaperResponse,
  type InputShaperType,
  type CorneringSettings,
  type ShaperParams,
  computeMarlinShaperTaps,
  applyShaperToMagnitudeSpectrumFromTaps,
  computeDelayCentroidSecondsFromTaps,
  type ShaperTaps,
} from './input-shaper';
import { spectrogramMaxHoldAtom } from '../MeasureScreen/atoms';
import { hostAtom } from '@/host-atom';
import { suggestedMaxAccelFromTaps } from './shaper-scores/klipper';
import type { OptimisationResult } from './shaper-optimiser.worker';
import { pickBest, scoreCandidateFromTaps, type ShaperScoreMode } from './shaper-scores';
import { rankShapers, type Priority } from './simple-shaper';

/** Marlin FTM_FS (trajectory sample rate, Hz) of the user's firmware build. */
export const ftmFsAtom = atom(DEFAULT_FTM_FS_HZ);

export const availableShapersAtom = atom<readonly InputShaperType[]>(
  (get) => get(hostAtom)?.shapers ?? ALL_SHAPER_TYPES
);

/** Picked shaper per printer axis, kept for the combined G-code output. */
export type GcodeAxis = 'x' | 'y' | 'z';
export const axisShaperResultsAtom = atom<Partial<Record<GcodeAxis, ShaperParams>>>({});

export const shaperPreviewParamsAtom = atom<ShaperParams>();
/** What the user picked last. Read it through `selectedShaperParamsAtom`, which keeps it valid. */
const pickedShaperParamsAtom = atom<ShaperParams>({
  type: 'zv',
  fHz: 55,
  zeta: 0.1,
  vtol: 0.1,
});

/** Used when the picked type is not in the firmware: the simplest one it has. */
const FALLBACK_ORDER: readonly InputShaperType[] = [
  'zv',
  'mzv',
  'zvd',
  'ei',
  'zvdd',
  '2hei',
  'zvddd',
  '3hei',
];

/** Makes a shaper valid for the firmware: a type it has, f0 within 20 Hz … FTM_FS/2 (Marlin
 * rejects M493 A outside it), and the minimum vtol of 2HEI. Returns `params` if already valid. */
export const validShaperParams = (
  params: ShaperParams,
  available: readonly InputShaperType[],
  ftmFs: number
): ShaperParams => {
  const type = available.includes(params.type)
    ? params.type
    : (FALLBACK_ORDER.find((t) => available.includes(t)) ?? params.type);
  const [fMin, fMax] = shaperF0RangeHz(ftmFs);
  const fHz = Math.min(fMax, Math.max(fMin, params.fHz));
  const vtol = type === '2hei' ? Math.max(SHAPER_2HEI_MIN_VTOL, params.vtol) : params.vtol;
  return type === params.type && fHz === params.fHz && vtol === params.vtol
    ? params
    : { ...params, type, fHz, vtol };
};

const readSelected = (get: Getter) =>
  validShaperParams(get(pickedShaperParamsAtom), get(availableShapersAtom), get(ftmFsAtom));

export const selectedShaperParamsAtom = atom(
  readSelected,
  (get, set, value: ShaperParams | ((old: ShaperParams) => ShaperParams)) =>
    set(pickedShaperParamsAtom, typeof value === 'function' ? value(readSelected(get)) : value)
);

export const shaperParamsAtom = atom(
  (get) => get(shaperPreviewParamsAtom) ?? get(selectedShaperParamsAtom),
  (_get, set, value: ShaperParams | ((old: ShaperParams) => ShaperParams)) =>
    set(selectedShaperParamsAtom, value)
);

export const shaperScoreModeAtom = atom<ShaperScoreMode>('remaining_vibration');

// Marlin's default: CLASSIC_JERK off, JUNCTION_DEVIATION_MM 0.013 (Configuration.h).
export const corneringSettingsAtom = atom<CorneringSettings>({
  model: 'junction_deviation',
  value: 0.013,
});

export const shaperTapsAtom = atom((get) =>
  computeMarlinShaperTaps(get(shaperParamsAtom), get(ftmFsAtom))
);

export const shapedSpectrumAtom = atom((get) =>
  applyShaperToMagnitudeSpectrumFromTaps(get(shaperTapsAtom), get(spectrogramMaxHoldAtom))
);

export const shaperResponseAtom = atom((get) =>
  computeShaperResponse(
    get(shaperParamsAtom),
    FREQUENCY_SLIDER_RANGE_HZ,
    get(ftmFsAtom),
    get(spectrogramMaxHoldAtom).length || undefined
  )
);

const getShaperStats = (get: Getter, taps: ShaperTaps) => {
  const corneringSettings = get(corneringSettingsAtom);
  const score = scoreCandidateFromTaps(
    get(spectrogramMaxHoldAtom),
    taps,
    get(shaperScoreModeAtom),
    corneringSettings,
    get(analysisRangeAtom)
  );
  const maxAccel = suggestedMaxAccelFromTaps(taps, corneringSettings);
  const delay = computeDelayCentroidSecondsFromTaps(taps);
  return { score, maxAccel, delay };
};

export const previewStatsAtom = atom((get) => {
  const params = get(shaperPreviewParamsAtom);
  if (!params) return undefined;
  return getShaperStats(get, computeMarlinShaperTaps(params, get(ftmFsAtom)));
});

export const shaperStatsAtom = atom((get) => {
  return getShaperStats(get, computeMarlinShaperTaps(get(shaperParamsAtom), get(ftmFsAtom)));
});
export const selectedParamsStatsAtom = atom((get) => {
  return getShaperStats(
    get,
    computeMarlinShaperTaps(get(selectedShaperParamsAtom), get(ftmFsAtom))
  );
});

export type HistoryMode = 'centroid_ms' | 'suggested_max_accel';

export const historyModeAtom = atom<HistoryMode>('suggested_max_accel');

export const optimisationHistoryAtom = atom<OptimisationResult[]>([]);

/** The history made with the current score mode (scores of another mode are on another scale). */
export const currentHistoryAtom = atom((get) => {
  const scoreMode = get(shaperScoreModeAtom);
  return get(optimisationHistoryAtom).filter((h) => h.scoreMode === scoreMode);
});

/** The shaper the type buttons jump to, for each type the optimiser ran. */
export const bestByTypeAtom = atom((get) => {
  const scoreMode = get(shaperScoreModeAtom);
  const byType: Partial<Record<string, OptimisationResult[]>> = {};
  for (const h of get(currentHistoryAtom)) (byType[h.params.type] ??= []).push(h);
  const out: Partial<Record<string, OptimisationResult>> = {};
  for (const [type, results] of Object.entries(byType)) out[type] = pickBest(results!, scoreMode);
  return out;
});

export const analysisRangeAtom = atom(FREQUENCY_SLIDER_RANGE_HZ);

/** Simple: the app picks the shaper from one priority choice. Advanced: every optimiser control. */
export const shaperUiModeAtom = atomWithStorage<'simple' | 'advanced'>('shaper-ui-mode', 'simple');

export const priorityAtom = atom<Priority>('balanced');

export const printAccelAtom = atomWithStorage('print-accel', DEFAULT_PRINT_ACCEL);

export const simpleRankingAtom = atom((get) =>
  rankShapers(
    get(spectrogramMaxHoldAtom),
    get(priorityAtom),
    get(corneringSettingsAtom),
    get(ftmFsAtom),
    get(availableShapersAtom)
  )
);

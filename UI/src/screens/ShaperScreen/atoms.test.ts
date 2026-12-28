import { describe, expect, it } from 'vitest';
import { createStore } from 'jotai';
import { SHAPER_2HEI_MIN_VTOL } from '@/constants';
import { hostAtom } from '@/host-atom';
import { ftmFsAtom, selectedShaperParamsAtom, validShaperParams } from './atoms';
import { ALL_SHAPER_TYPES, type ShaperParams } from './input-shaper';

const zv: ShaperParams = { type: 'zv', fHz: 55, zeta: 0.1, vtol: 0.1 };

describe('validShaperParams', () => {
  it('keeps a valid shaper as it is', () => {
    expect(validShaperParams(zv, ALL_SHAPER_TYPES, 1000)).toBe(zv);
  });

  it('picks the simplest type the firmware has', () => {
    expect(validShaperParams(zv, ['ei', 'mzv'], 1000).type).toBe('mzv');
  });

  it('keeps f0 within FTM_FS/2 and 2HEI above its minimum vtol', () => {
    expect(validShaperParams({ ...zv, fHz: 300 }, ALL_SHAPER_TYPES, 400).fHz).toBe(200);
    expect(validShaperParams({ ...zv, type: '2hei', vtol: 0 }, ALL_SHAPER_TYPES, 1000).vtol).toBe(
      SHAPER_2HEI_MIN_VTOL
    );
  });
});

describe('selectedShaperParamsAtom', () => {
  it('follows the shapers and FTM_FS of the host', () => {
    const store = createStore();
    store.set(selectedShaperParamsAtom, { ...zv, fHz: 300 });
    store.set(ftmFsAtom, 400);
    store.set(hostAtom, { name: 'OctoPrint', shapers: ['ei'] });
    expect(store.get(selectedShaperParamsAtom)).toMatchObject({ type: 'ei', fHz: 200 });
    // What the user picked comes back when the firmware allows it again.
    store.set(hostAtom, undefined);
    store.set(ftmFsAtom, 1000);
    expect(store.get(selectedShaperParamsAtom)).toMatchObject({ type: 'zv', fHz: 300 });
  });
});

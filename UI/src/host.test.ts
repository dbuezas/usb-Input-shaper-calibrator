import { describe, expect, it } from 'vitest';
import { parseHostInfo } from './host';
import { ALL_SHAPER_TYPES } from './screens/ShaperScreen/input-shaper';

const msg = (extra: object) => ({ type: 'resonance-tester:host', name: 'OctoPrint', ...extra });

describe('parseHostInfo', () => {
  it('reads the shapers (M493 C codes) and the sample rate', () => {
    const host = parseHostInfo(msg({ shapers: [0, 1, 8], ftmFs: 2000 }));
    expect(new Set(host?.shapers)).toEqual(new Set(['zv', 'mzv']));
    expect(host?.ftmFs).toBe(2000);
  });

  it('knows every shaper code', () => {
    expect(parseHostInfo(msg({ shapers: [1, 2, 3, 4, 5, 6, 7, 8] }))?.shapers).toEqual(
      ALL_SHAPER_TYPES
    );
  });

  it('leaves out what is missing or not valid', () => {
    for (const extra of [{}, { shapers: [], ftmFs: 0 }, { shapers: 'zv', ftmFs: '1000' }])
      expect(parseHostInfo(msg(extra))).toEqual({
        name: 'OctoPrint',
        shapers: undefined,
        ftmFs: undefined,
        accelerometer: false,
      });
  });

  it('ignores other messages', () => {
    for (const data of [null, 'x', {}, { type: 'other', name: 'a' }, msg({ name: '' })])
      expect(parseHostInfo(data)).toBeUndefined();
  });
});

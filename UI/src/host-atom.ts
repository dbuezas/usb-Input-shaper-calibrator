import { atom } from 'jotai';
import type { InputShaperType } from '@/screens/ShaperScreen/input-shaper';

/** The page that opened this app (see `src/host.ts`), if any. */
export type HostInfo = {
  /** Shown on the "Send to ..." and "Connect through ..." buttons. */
  name: string;
  /** Shapers in the printer's firmware. Undefined: not known, so all are offered. */
  shapers?: InputShaperType[];
  /** FTM_FS of the printer's firmware. */
  ftmFs?: number;
  /** The host can pass on the data of an accelerometer. */
  accelerometer?: boolean;
};
export const hostAtom = atom<HostInfo>();

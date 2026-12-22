// Lets a page that opened this app in a new window (such as the Marlin plugin for OctoPrint)
// tell it about the printer and receive the shapers. A new window, not an iframe: Web Serial needs
// a secure context, and an iframe in a plain http page is not one.
//
// Messages, sent with postMessage:
//   app -> host  { type: 'resonance-tester:ready' }                  on load
//   host -> app  { type: 'resonance-tester:host', name, ... }        reply; may be sent again
//   app -> host  { type: 'resonance-tester:results', results }       "Send to <name>" button
import { useEffect } from 'react';
import { useSetAtom } from 'jotai';
import { FTM_FS_RANGE_HZ } from '@/constants';
import { ftmFsAtom, hostAtom, type GcodeAxis, type HostInfo } from '@/screens/ShaperScreen/atoms';
import {
  ALL_SHAPER_TYPES,
  MARLIN_SHAPER_CODE,
  type ShaperParams,
} from '@/screens/ShaperScreen/input-shaper';

const MAX_NAME_LENGTH = 40;

export type HostResults = Partial<Record<GcodeAxis, ShaperParams>>;

/** Checks a message from the host. `shapers` has the codes of `M493 C`. */
export const parseHostInfo = (data: unknown): HostInfo | undefined => {
  if (typeof data !== 'object' || data === null) return undefined;
  const { type, name, shapers, ftmFs } = data as Record<string, unknown>;
  if (type !== 'resonance-tester:host' || typeof name !== 'string' || !name) return undefined;
  const known = Array.isArray(shapers)
    ? ALL_SHAPER_TYPES.filter((t) => shapers.includes(MARLIN_SHAPER_CODE[t]))
    : [];
  return {
    name: name.slice(0, MAX_NAME_LENGTH),
    shapers: known.length ? known : undefined,
    ftmFs:
      typeof ftmFs === 'number' && ftmFs >= FTM_FS_RANGE_HZ[0] && ftmFs <= FTM_FS_RANGE_HZ[1]
        ? ftmFs
        : undefined,
  };
};

const getOpener = () => window.opener as Window | null;

export const useHost = () => {
  const setHost = useSetAtom(hostAtom);
  const setFtmFs = useSetAtom(ftmFsAtom);
  useEffect(() => {
    const opener = getOpener();
    if (!opener) return;
    const onMessage = (e: MessageEvent<unknown>) => {
      if (e.source !== opener) return;
      const host = parseHostInfo(e.data);
      if (!host) return;
      setHost(host);
      if (host.ftmFs) setFtmFs(host.ftmFs);
    };
    window.addEventListener('message', onMessage);
    // The host can have any address (it is usually on the local network). Nothing here is secret.
    opener.postMessage({ type: 'resonance-tester:ready' }, '*');
    return () => window.removeEventListener('message', onMessage);
  }, [setHost, setFtmFs]);
};

/** Returns false if the window of the host was closed. */
export const sendResultsToHost = (results: HostResults) => {
  const opener = getOpener();
  if (!opener || opener.closed) return false;
  opener.postMessage({ type: 'resonance-tester:results', results }, '*');
  return true;
};

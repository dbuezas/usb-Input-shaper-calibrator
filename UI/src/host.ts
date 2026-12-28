// Lets a page that opened this app in a new window (such as the Marlin plugin for OctoPrint)
// tell it about the printer and receive the shapers. A new window, not an iframe: Web Serial needs
// a secure context, and an iframe in a plain http page is not one.
//
// Messages, sent with postMessage:
//   app -> host  { type: 'resonance-tester:ready' }                  on load
//   host -> app  { type: 'resonance-tester:host', name, ... }        reply; may be sent again
//   app -> host  { type: 'resonance-tester:results', results }       "Send to <name>" button
//
// `shapers` (host -> app) are `M493 C` codes. `results` has an entry per saved axis (x, y, z):
//   { type: 'mzv', code: 8, fHz, zeta, vtol }   type as the app names it, code for `M493 C`
//
// If the host has an accelerometer (`accelerometer: true` in its reply):
//   app -> host  { type: 'resonance-tester:accel-start' }            "Connect through <name>" button
//   host -> app  { type: 'resonance-tester:accel-state', running, error }
//   host -> app  { type: 'resonance-tester:accel-data', data }       Uint8Array, the bytes of the board
//   app -> host  { type: 'resonance-tester:accel-stop' }
// Once running, the host must keep sending data: after HOST_ACCELEROMETER_DATA_TIMEOUT_MS without
// any, or when its window closes, the app shows an error and disconnects.
import { useEffect } from 'react';
import { useSetAtom } from 'jotai';
import {
  FTM_FS_RANGE_HZ,
  HOST_ACCELEROMETER_DATA_TIMEOUT_MS,
  HOST_ACCELEROMETER_TIMEOUT_MS,
} from '@/constants';
import { hostAtom, type HostInfo } from '@/host-atom';
import type { SerialLikePort } from '@/screens/MeasureScreen/data-source';
import { ftmFsAtom, type GcodeAxis } from '@/screens/ShaperScreen/atoms';
import {
  ALL_SHAPER_TYPES,
  MARLIN_SHAPER_CODE,
  type ShaperParams,
} from '@/screens/ShaperScreen/input-shaper';

const MAX_NAME_LENGTH = 40;

export type HostResults = Partial<Record<GcodeAxis, ShaperParams & { code: number }>>;

/** Checks a message from the host. `shapers` has the codes of `M493 C`. */
export const parseHostInfo = (data: unknown): HostInfo | undefined => {
  if (typeof data !== 'object' || data === null) return undefined;
  const { type, name, shapers, ftmFs, accelerometer } = data as Record<string, unknown>;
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
    accelerometer: accelerometer === true,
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
export const sendResultsToHost = (saved: Partial<Record<GcodeAxis, ShaperParams>>) => {
  const opener = getOpener();
  if (!opener || opener.closed) return false;
  const results: HostResults = Object.fromEntries(
    Object.entries(saved).map(([axis, p]) => [axis, { ...p, code: MARLIN_SHAPER_CODE[p.type] }])
  );
  opener.postMessage({ type: 'resonance-tester:results', results }, '*');
  return true;
};

/** The accelerometer of the host, as a serial port. */
export const createHostPort = (): SerialLikePort => {
  const opener = getOpener();
  let onMessage: ((e: MessageEvent<unknown>) => void) | undefined;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  let isOpen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  const stopListening = () => {
    if (onMessage) window.removeEventListener('message', onMessage);
    onMessage = undefined;
    clearTimeout(timer);
    clearInterval(watchdog);
  };
  const readable = new ReadableStream<Uint8Array>({
    start: (c) => void (controller = c),
    cancel: stopListening, // data can still arrive before close() is called
  });

  const close = () => {
    // Called again when the next connection replaces this one, and must not stop that one
    if (isOpen) opener?.postMessage({ type: 'resonance-tester:accel-stop' }, '*');
    isOpen = false;
    stopListening();
    return Promise.resolve();
  };

  const open = () =>
    new Promise<void>((resolve, reject) => {
      if (!opener || opener.closed) {
        reject(new Error('The window that opened this app was closed'));
        return;
      }
      const fail = (message: string) => {
        void close();
        reject(new Error(message)); // no effect once open
        controller.error(new Error(message));
      };
      timer = setTimeout(() => fail('No answer'), HOST_ACCELEROMETER_TIMEOUT_MS);
      let lastData = 0;
      onMessage = (e) => {
        if (e.source !== opener || typeof e.data !== 'object' || e.data === null) return;
        const { type, running, error, data } = e.data as Record<string, unknown>;
        if (type === 'resonance-tester:accel-data' && data instanceof Uint8Array) {
          lastData = Date.now();
          controller.enqueue(data);
        } else if (type === 'resonance-tester:accel-state') {
          if (running !== true) {
            fail(typeof error === 'string' && error ? error : 'The accelerometer stopped');
          } else if (!watchdog) {
            clearTimeout(timer);
            lastData = Date.now();
            watchdog = setInterval(() => {
              if (opener.closed) fail('The window that opened this app was closed');
              else if (Date.now() - lastData > HOST_ACCELEROMETER_DATA_TIMEOUT_MS)
                fail('No data from the accelerometer');
            }, 500);
            resolve();
          }
        }
      };
      window.addEventListener('message', onMessage);
      isOpen = true;
      opener.postMessage({ type: 'resonance-tester:accel-start' }, '*');
    });

  return { readable, open, close };
};

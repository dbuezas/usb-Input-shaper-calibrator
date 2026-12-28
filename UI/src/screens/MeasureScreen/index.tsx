import { useEffect, useState } from 'react';
import { atom, useAtom, useAtomValue, useSetAtom, type Atom } from 'jotai';
import { atomFamily } from 'jotai-family';
import Spectrogram, { SpectrogramControls } from './Spectrogram';
import { SerialDataSource } from '@/screens/MeasureScreen/data-source';
import { SimulationPort } from '@/screens/MeasureScreen/simulation-port';
import { Button } from '@/components/ui/button';
import { ExplainTooltip } from '@/components/ExplainTooltip';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  measureAxisAtom,
  historicPeakAtom,
  historicPeakFrequencyAtom,
  peakAtom,
  peakFrequencyAtom,
  sampleRateAtom,
  spectrogramMaxHoldAtom,
} from './atoms';
import { Slider } from '@/components/ui/slider';
import { DEFAULT_SAMPLE_RATE } from '@/constants';
import { createHostPort } from '@/host';
import { hostAtom } from '@/host-atom';

const DEFAULT_SIMULATION_SWEEP_S = 20;

// Sensors the simulator can pretend to be (sample rate it reports, like the firmware does).
const SIMULATED_SENSORS = [
  { name: 'ADXL345', sampleRate: DEFAULT_SAMPLE_RATE },
  { name: 'LIS2DW12', sampleRate: 1600 },
];

const adxlDataAtom = atom<Int16Array<ArrayBufferLike>>();
const frequencyAtom = atom(0);

const formattedAxisValueAtom = atomFamily((i: number) =>
  atom((get) => {
    const data = get(adxlDataAtom);
    const value = data?.[i];
    if (value === undefined) return '';
    if (value >= 0) return '+' + String(value);
    return String(value);
  })
);

const formattedFrequencyAtom = atom((get) => get(frequencyAtom).toFixed(1));

const AtomValue = ({ atom }: { atom: Atom<string> }) => {
  const value = useAtomValue(atom);
  return <>{value}</>;
};

type ConnectionKind = 'usb' | 'host' | 'simulation';

/** The one record of the current connection; the rest of the screen is derived from it. */
type Connection = {
  kind: ConnectionKind;
  source: SerialDataSource;
  simulationPort: SimulationPort | null;
  connected: boolean;
};

export default function MeasureScreen() {
  const [connection, setConnection] = useState<Connection>();
  const isConnected = !!connection?.connected;
  const connectedKind = connection?.kind;
  const dataSource = connection?.source;
  const simulationPort = connection?.simulationPort;
  const host = useAtomValue(hostAtom);
  const setAdxlData = useSetAtom(adxlDataAtom);
  const setFrequency = useSetAtom(frequencyAtom);
  const [sampleRate, setSampleRate] = useAtom(sampleRateAtom);
  const clearMaxHold = useSetAtom(spectrogramMaxHoldAtom);
  const clearPeak = useSetAtom(peakAtom);
  const clearHistoricPeak = useSetAtom(historicPeakAtom);
  const [status, setStatus] = useState('Disconnected');
  const [selectedAxis, setSelectedAxis] = useAtom(measureAxisAtom);
  const [simulationSweepSeconds, setSimulationSweepSeconds] = useState(DEFAULT_SIMULATION_SWEEP_S);
  const [simulationSampleRate, setSimulationSampleRate] = useState(DEFAULT_SAMPLE_RATE);

  useEffect(() => {
    return () => void dataSource?.stop();
  }, [dataSource]);

  const connect = async (kind: ConnectionKind) => {
    if (kind === 'usb' && !('serial' in navigator)) {
      setStatus(
        'Web Serial is not available. Use Chrome, Edge or Opera (over HTTPS or localhost).'
      );
      return;
    }
    await dataSource?.stop();

    const port =
      kind === 'simulation'
        ? new SimulationPort({
            sweepSeconds: simulationSweepSeconds,
            sampleRate: simulationSampleRate,
          })
        : kind === 'host'
          ? createHostPort()
          : await navigator.serial.requestPort();
    // Each update only applies while this source is still the current one.
    const update = (next: (c: Connection) => Connection | undefined) =>
      setConnection((c) => (c?.source === source ? next(c) : c));
    const source = new SerialDataSource(
      port,
      (data) => setAdxlData(data),
      (freq, rate) => {
        setFrequency(freq);
        setSampleRate(rate);
      },
      (stat) => setStatus(stat),
      () => update(() => undefined)
    );
    source.setSelectedAxis(selectedAxis);
    setConnection({
      kind,
      source,
      simulationPort: port instanceof SimulationPort ? port : null,
      connected: false,
    });
    setStatus('Connecting');

    const success = await source.start();
    update((c) => (success ? { ...c, connected: true } : undefined));
    return success;
  };

  const disconnect = () => dataSource?.stop();

  type TopTile = {
    key: string;
    title: string;
    value: React.ReactNode;
    tooltip?: { title: React.ReactNode; accurate: React.ReactNode; intuition: React.ReactNode };
  };

  const topTiles = (
    [
      {
        key: 'axes',
        title: 'Axes',
        tooltip: {
          title: 'Axes',
          accurate: (
            <>
              Latest raw accelerometer sample on each axis from the connected sensor (e.g.
              <code className="font-mono">ADXL345</code>).
            </>
          ),
          intuition: <>A quick sanity check that the sensor is alive and oriented as expected.</>,
        },
        value: (
          <div className="space-y-1 text-left font-mono text-xs">
            <div>
              <span className="text-muted-foreground">X:</span>{' '}
              <AtomValue atom={formattedAxisValueAtom(0)} />
            </div>
            <div>
              <span className="text-muted-foreground">Y:</span>{' '}
              <AtomValue atom={formattedAxisValueAtom(1)} />
            </div>
            <div>
              <span className="text-muted-foreground">Z:</span>{' '}
              <AtomValue atom={formattedAxisValueAtom(2)} />
            </div>
          </div>
        ),
      },
      {
        key: 'peak',
        title: 'Peak',
        tooltip: {
          title: 'Peak',
          accurate: (
            <>
              Highest peak seen so far in this session. This is usually the “main ringing”
              frequency. If it’s stable, it’s a good starting point for input shaper tuning.
            </>
          ),
          intuition: (
            <>
              <i>now</i> is the instantaneous dominant resonance frequency detected from the live
              spectrum for the selected axis.
            </>
          ),
        },
        value: (
          <>
            <div>
              <span data-testid="historic-peak">
                <AtomValue atom={historicPeakFrequencyAtom} />
              </span>{' '}
              Hz
            </div>
            <div className="text-muted-foreground mt-1 text-xs">
              now:{' '}
              <span>
                <AtomValue atom={peakFrequencyAtom} />
              </span>{' '}
              Hz
            </div>
          </>
        ),
      },
      {
        key: 'acq',
        title: 'Acquisition',
        tooltip: {
          title: 'Acquisition',
          accurate: (
            <>
              Current sampling / acquisition rate reported by the data source (how often samples
              arrive).
            </>
          ),
          intuition: (
            <>If this is low or unstable, the plots and peak detection will be less reliable.</>
          ),
        },
        value: (
          <>
            <span data-testid="measured-sample-rate">
              <AtomValue atom={formattedFrequencyAtom} />
            </span>{' '}
            Hz
            <div className="text-muted-foreground mt-1 text-xs">
              expected: <span data-testid="expected-sample-rate">{sampleRate}</span> Hz
            </div>
          </>
        ),
      },
    ] satisfies TopTile[]
  ).map((tile) => (
    <Card key={tile.key} className="w-full flex-1 text-center sm:min-w-0">
      <CardHeader className="p-3">
        <ExplainTooltip
          title={tile.tooltip.title}
          accurate={tile.tooltip.accurate}
          intuition={tile.tooltip.intuition}
        >
          <CardTitle className="underline decoration-dotted underline-offset-2">
            {tile.title}
          </CardTitle>
        </ExplainTooltip>
      </CardHeader>
      <CardContent className="px-6 pb-2 font-mono">
        <div>{tile.value}</div>
      </CardContent>
    </Card>
  ));

  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <aside className="border-border bg-card w-full rounded-xl border p-5 shadow-sm md:w-80 md:overflow-auto">
        <div className="text-left">
          <h3 className="text-lg font-semibold">Measure Axis</h3>
          <div className="text-muted-foreground text-sm">
            Connect and make a frequency sweep before moving on to optimize shaper.
          </div>
        </div>
        <div className="mt-5">
          <ExplainTooltip
            title="Axis"
            accurate={
              <>Selects which accelerometer axis is used for the spectrogram and peak detection.</>
            }
            intuition={
              <>
                Pick the axis that matches the direction you’re exciting (X test → <b>X</b> axis is
                usually most informative).
              </>
            }
            side="right"
            sideOffset={8}
          >
            <div className="text-muted-foreground text-sm underline decoration-dotted underline-offset-2">
              Axis
            </div>
          </ExplainTooltip>
          <div className="border-border mt-2 grid w-full grid-cols-3 gap-1 rounded-md border p-1">
            {(['x', 'y', 'z'] as const).map((axis) => (
              <ExplainTooltip
                key={axis}
                title={`${axis.toUpperCase()} axis`}
                accurate={
                  <>
                    Uses the <b>{axis.toUpperCase()}</b> channel for plots and peak detection.
                  </>
                }
                intuition={
                  <>Choose the axis that shows the clearest resonance peak for your test move.</>
                }
              >
                <Button
                  type="button"
                  size="sm"
                  variant={selectedAxis === axis ? 'secondary' : 'ghost'}
                  className="h-8 px-3"
                  aria-pressed={selectedAxis === axis}
                  onClick={() => {
                    setSelectedAxis(axis);
                    dataSource?.setSelectedAxis(axis);

                    // In simulation mode, switching axis should restart the sweep from t=0.
                    simulationPort?.restart();

                    // Axis changes invalidate max-hold + peak stats.
                    clearMaxHold(new Float32Array());
                    clearPeak(undefined);
                    clearHistoricPeak(undefined);
                  }}
                >
                  {axis.toUpperCase()}
                </Button>
              </ExplainTooltip>
            ))}
          </div>
        </div>
        <div className="mt-5 flex flex-col gap-3">
          {!isConnected ? (
            <>
              {host?.accelerometer && (
                <ExplainTooltip
                  title={`Connect through ${host.name}`}
                  accurate={
                    <>
                      Reads the accelerometer plugged into the computer that runs {host.name}. Works
                      in any browser.
                    </>
                  }
                  intuition={
                    <>Use this when the accelerometer is not plugged into this computer.</>
                  }
                  side="right"
                  sideOffset={8}
                >
                  <Button onClick={() => void connect('host')}>Connect through {host.name}</Button>
                </ExplainTooltip>
              )}
              <ExplainTooltip
                title="Connect"
                accurate={
                  <>
                    Opens the browser’s <b>Web Serial</b> picker and starts reading accelerometer
                    data from the selected USB serial device.
                  </>
                }
                intuition={
                  <>Use this when your printer/MCU is plugged in and streaming ADXL data.</>
                }
                side="right"
                sideOffset={8}
              >
                <Button onClick={() => void connect('usb')}>Connect</Button>
              </ExplainTooltip>

              <ExplainTooltip
                title="Simulate"
                accurate={
                  <>
                    Uses a built-in simulated serial port that emits <i>synthetic</i> accelerometer
                    samples.
                  </>
                }
                intuition={
                  <>
                    Great for testing the UI without hardware; the numbers won’t match a real
                    printer.
                  </>
                }
                side="right"
                sideOffset={8}
              >
                <Button variant="secondary" onClick={() => void connect('simulation')}>
                  Simulate
                </Button>
              </ExplainTooltip>
            </>
          ) : (
            <ExplainTooltip
              title="Disconnect"
              accurate={<>Stops the current data source and releases the serial port.</>}
              intuition={<>Use this before unplugging the device or switching to another port.</>}
              side="right"
              sideOffset={8}
            >
              <Button onClick={() => void disconnect()}>Disconnect</Button>
            </ExplainTooltip>
          )}
        </div>

        {/* Only show simulation controls while the simulator is actively running. */}
        {isConnected && connectedKind === 'simulation' && (
          <div className="border-border mt-3 rounded-lg border p-3">
            <ExplainTooltip
              title="Simulation sweep"
              accurate={
                <>
                  Controls how many seconds the simulated resonance sweep takes to go from{' '}
                  <b>min</b> to <b>max</b> frequency before wrapping.
                </>
              }
              intuition={
                <>Lower values sweep faster (more “animated”), higher values sweep slower.</>
              }
              side="right"
              sideOffset={8}
            >
              <label className="text-muted-foreground text-sm underline decoration-dotted underline-offset-2">
                Simulation sweep: {simulationSweepSeconds.toFixed(1)} s
              </label>
            </ExplainTooltip>
            <div className="mt-3">
              <Slider
                min={0.5}
                max={60}
                step={0.5}
                value={[simulationSweepSeconds]}
                onValueChange={(v) => {
                  const next = v[0] ?? DEFAULT_SIMULATION_SWEEP_S;
                  setSimulationSweepSeconds(next);
                  simulationPort?.setSweepSeconds(next);
                }}
                className="w-full"
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-sm">Simulated sensor:</span>
              {SIMULATED_SENSORS.map((sensor) => (
                <Button
                  key={sensor.name}
                  type="button"
                  size="sm"
                  variant={simulationSampleRate === sensor.sampleRate ? 'secondary' : 'ghost'}
                  aria-pressed={simulationSampleRate === sensor.sampleRate}
                  onClick={() => {
                    setSimulationSampleRate(sensor.sampleRate);
                    simulationPort?.setSampleRate(sensor.sampleRate);
                    clearMaxHold(new Float32Array());
                    clearHistoricPeak(undefined);
                  }}
                >
                  {sensor.name} ({sensor.sampleRate} Hz)
                </Button>
              ))}
            </div>
          </div>
        )}

        <div className="bg-muted mt-5 rounded-lg p-3">
          <ExplainTooltip
            title="Status"
            accurate={
              <>
                Connection and acquisition state reported by the data source (<i>connecting</i>,
                <i> streaming</i>, errors).
              </>
            }
            intuition={
              <>
                If it’s stuck on <b>Connecting</b>, it usually means the wrong device, no firmware
                streaming, or the port is busy.
              </>
            }
            side="right"
            sideOffset={8}
          >
            <div className="text-muted-foreground text-sm underline decoration-dotted underline-offset-2">
              Status
            </div>
          </ExplainTooltip>
          <div className="mt-1 text-lg">
            <span className={isConnected ? 'text-primary font-bold' : 'text-destructive font-bold'}>
              {status}
            </span>
          </div>
        </div>

        <div className="mt-3">
          <SpectrogramControls />
        </div>
        {!isConnected && (
          <div className="text-muted-foreground mt-2 text-xs">
            Connect or simulate to start acquisition.
          </div>
        )}

        <div className="text-muted-foreground mt-8 text-sm leading-relaxed">
          <p className="my-2">Make sure your device is connected and running the firmware.</p>
          <p className="my-2">
            {host?.accelerometer
              ? `Connect needs a browser with the Web Serial API (Chrome, Edge, Opera). Connect through ${host.name} works in any browser.`
              : 'This app requires a browser that supports the Web Serial API (Chrome, Edge, Opera).'}
          </p>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <div className="flex flex-wrap gap-4">{topTiles}</div>

        <div className="mt-4">
          <Spectrogram dataSource={dataSource} />
        </div>

        {!isConnected && (
          <div className="text-muted-foreground mt-2 text-sm">
            No data yet — click <span className="font-medium">Connect</span> or{' '}
            <span className="font-medium">Simulate</span> to start acquisition.
          </div>
        )}
      </main>
    </div>
  );
}

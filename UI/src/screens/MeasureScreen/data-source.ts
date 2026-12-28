import { serialChannel, type RawDataMessage } from './messages';
import SerialWorker from './serial-worker?worker';
import { BATCH_SIZE, SERIAL_BAUD_RATE } from '@/constants';
const serialWorker = new SerialWorker();

export interface DataSource {
  start(): Promise<boolean>;
  stop(): Promise<void>;
  setSelectedAxis(axis: 'x' | 'y' | 'z'): void;
}

export type SerialLikePort = {
  readable?: ReadableStream<Uint8Array>;
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
};

export class SerialDataSource implements DataSource {
  private port: SerialPort | SerialLikePort;
  private reader: ReadableStreamDefaultReader<Uint8Array<ArrayBufferLike>> | undefined;
  private onData: (data: Int16Array) => void;
  private onFrequency: (freq: number, sampleRate: number) => void;
  private onStatus: (status: string) => void;
  private onEnd: () => void;
  private reading: Promise<void> | undefined;

  /** `onEnd` is called once the port is closed again, however that happened (stop, a read error,
   * the device going away), so it is the one place to learn that the connection is over. */
  constructor(
    port: SerialPort | SerialLikePort,
    onData: (data: Int16Array) => void,
    onFrequency: (freq: number, sampleRate: number) => void,
    onStatus: (status: string) => void,
    onEnd: () => void
  ) {
    this.port = port;
    this.onData = onData;
    this.onFrequency = onFrequency;
    this.onStatus = onStatus;
    this.onEnd = onEnd;

    // Set up worker message listener
    serialChannel.addEventListener('message', (e: MessageEvent<RawDataMessage>) => {
      const { data, frequency: workerFrequency, sampleRate } = e.data;
      this.onData(data);
      this.onFrequency(workerFrequency, sampleRate);
    });
  }

  async start(): Promise<boolean> {
    try {
      await this.port.open({ baudRate: SERIAL_BAUD_RATE });
      // Drop bytes and the sample rate of a previous connection.
      serialWorker.postMessage({ type: 'reset' });

      this.onStatus('Connected');

      const reader = this.port.readable?.getReader();
      if (!reader) {
        this.onStatus('Failed to get reader');
        await this.port.close();
        return false;
      }
      this.reader = reader;

      const startReading = async () => {
        try {
          let buffer_i = 0;
          const buffer = new Uint8Array(BATCH_SIZE);
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            for (let i = 0; i < value.length; i++) {
              buffer[buffer_i++] = value[i];
              if (buffer_i === BATCH_SIZE) {
                serialWorker.postMessage({ type: 'rawData', data: buffer });
                buffer_i = 0;
              }
            }
          }
        } catch (error) {
          console.error('Read error:', error);
          this.onStatus(error instanceof Error ? error.message : 'Read error');
        } finally {
          reader.releaseLock();
          this.reader = undefined;
          await this.port.close().catch((error: unknown) => console.error('Close error:', error));
          this.onEnd();
        }
      };

      this.reading = startReading();
      return true;
    } catch (error) {
      console.error('Connection error:', error);
      this.onStatus(error instanceof Error ? error.message : 'Connection failed');
      return false;
    }
  }

  /** Ends the read loop, which closes the port. Does nothing if it already ended. */
  async stop(): Promise<void> {
    if (!this.reader) return;
    await this.reader.cancel().catch((error: unknown) => console.error('Cancel error:', error));
    await this.reading;
    this.onStatus('Disconnected');
  }

  setSelectedAxis(axis: 'x' | 'y' | 'z'): void {
    serialWorker.postMessage({ type: 'setSelectedAxis', axis });
  }
}

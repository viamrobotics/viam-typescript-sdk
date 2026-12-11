import { createClient, type Transport } from '@connectrpc/connect';
import { RobotService } from '../gen/robot/v1/robot_connect';

const timeoutBlob = new Blob(
  [
    `self.onmessage = function(e) {
    setTimeout(() => self.postMessage(""), e.data);
  };`,
  ],
  { type: 'text/javascript' },
);

export default class GRPCConnectionManager {
  public connecting: Promise<void> | undefined;

  /** Bumped by stop() and each heartbeat(), so only the latest heartbeat keeps running. */
  private heartbeatGeneration = 0;
  private stopWorker: (() => void) | undefined;
  private heartbeatTimeout: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private deferredTransport: () => Transport,
    private onDisconnect: () => void,
    private heartbeatIntervalMs = 10_000,
  ) {}

  private get client() {
    const transport = this.deferredTransport();
    return createClient(RobotService, transport);
  }

  /** Stops the heartbeat, so a connection that was replaced or closed is no longer checked. */
  public stop(): void {
    this.heartbeatGeneration += 1;
    this.stopWorker?.();
    this.stopWorker = undefined;
    // Without a Worker, the next beat is a timer: clear it so it doesn't keep a Node process alive.
    clearTimeout(this.heartbeatTimeout);
    this.heartbeatTimeout = undefined;
  }

  public heartbeat() {
    this.stop();
    const generation = this.heartbeatGeneration;
    const isCurrent = (): boolean => generation === this.heartbeatGeneration;

    let worker: Worker | undefined;
    const doHeartbeat = async () => {
      if (!isCurrent()) {
        return;
      }
      try {
        /*
         * Bounded so a call that never settles (a silent network drop, or an access token provider
         * that hangs) counts as a lost connection instead of stalling the heartbeat for good.
         */
        await this.client.getOperations({}, { timeoutMs: this.heartbeatIntervalMs });
      } catch {
        // A stopped heartbeat's call failing says nothing about the current connection.
        if (isCurrent()) {
          this.stop();
          this.onDisconnect();
        }
        return;
      }
      if (!isCurrent()) {
        return;
      }

      if (worker) {
        worker.postMessage(this.heartbeatIntervalMs);
      } else {
        this.heartbeatTimeout = setTimeout(() => {
          doHeartbeat().catch(console.error); // eslint-disable-line no-console
        }, this.heartbeatIntervalMs);
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (globalThis.Worker !== undefined) {
      const url = globalThis.URL.createObjectURL(timeoutBlob);
      const heartbeatWorker = new Worker(url);
      worker = heartbeatWorker;
      this.stopWorker = (): void => {
        heartbeatWorker.terminate();
      };
      URL.revokeObjectURL(url);
      worker.addEventListener('message', () => {
        doHeartbeat().catch(console.error); // eslint-disable-line no-console
      });
    }

    doHeartbeat().catch(console.error); // eslint-disable-line no-console
  }

  /**
   * Checks the connection with one call, then starts the heartbeat.
   *
   * @param timeoutMs - Deadline for that call. Undefined or 0 means no deadline.
   */
  public async start(timeoutMs?: number) {
    if (this.connecting) {
      await this.connecting;
    }
    const generation = this.heartbeatGeneration;

    this.connecting = new Promise<void>((resolve, reject) => {
      (async () => {
        await this.client.getOperations(
          {},
          { timeoutMs: timeoutMs !== undefined && timeoutMs > 0 ? timeoutMs : undefined },
        );
      })()
        .then(resolve)
        .catch(reject)
        .finally(() => {
          this.connecting = undefined;
        });
    });

    try {
      await this.connecting;
    } finally {
      this.connecting = undefined;
    }

    // stop() was called during the check: the connection was given up on, so don't watch it.
    if (generation !== this.heartbeatGeneration) {
      return;
    }
    this.heartbeat();
  }
}

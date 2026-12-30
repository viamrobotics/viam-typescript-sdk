import type { Client } from '@connectrpc/connect';
import { EventDispatcher, MachineConnectionEvent } from '../../events';
import { StreamService } from '../../gen/stream/v1/stream_connect';
import {
  AddStreamRequest,
  RemoveStreamRequest,
  GetStreamOptionsRequest,
  SetStreamOptionsRequest,
  type Resolution,
} from '../../gen/stream/v1/stream_pb';
import type { RobotClient } from '../../robot';
import type { Options } from '../../types';
import type { Stream } from './stream';

/*
 * Returns a valid SDP video/audio track name as defined in RFC 4566 (https://www.rfc-editor.org/rfc/rfc4566)
 * where track names should not include colons.
 */
const getValidSDPTrackName = (name: string) => {
  return name.replaceAll(':', '+');
};

/**
 * A gRPC-web client for a Stream.
 *
 * @group Clients
 */
export class StreamClient extends EventDispatcher<{ track: RTCTrackEvent }> implements Stream {
  private client: Client<typeof StreamService>;
  private readonly options: Options;
  private streams: Set<string>;
  private readonly robotClient: RobotClient;

  /**
   * Currently this is emitting events for every track that we receive. In the future we'll want to
   * partition here and have individual events for each stream.
   */
  private readonly onTrack = (event: RTCTrackEvent): void => {
    this.emit('track', event);
  };

  private readonly onConnected = (): void => {
    for (const name of this.streams.values()) {
      // A failed re-add stays listed, so the next reconnect tries again. The camera may still be
      // starting after a robot restart.
      this.add(name).catch(() => undefined);
    }
  };

  /** The last add or remove queued for each stream. A stream's calls run one at a time, in order. */
  private readonly queues = new Map<string, Promise<void>>();

  constructor(client: RobotClient, options: Options = {}) {
    super();
    this.client = client.createServiceClient(StreamService);
    this.options = options;
    this.streams = new Set();
    this.robotClient = client;

    client.on('track', this.onTrack);
    client.on(MachineConnectionEvent.CONNECTED, this.onConnected);
  }

  /**
   * Detaches this client from its robot client. It stops emitting `track` events and no longer
   * re-adds its streams after a reconnect. Streams it added stay open: remove them first.
   */
  close(): void {
    this.robotClient.off('track', this.onTrack);
    this.robotClient.off(MachineConnectionEvent.CONNECTED, this.onConnected);
  }

  /**
   * Starts a stream, and re-adds it after every reconnect until it is removed. Waits for an earlier
   * add or remove of the same stream to finish first.
   *
   * @param name - The name of a camera component.
   */
  async add(name: string): Promise<void> {
    return this.enqueue(name, async () => {
      const request = new AddStreamRequest({
        name: getValidSDPTrackName(name),
      });
      this.options.requestLogger?.(request);
      try {
        await this.client.addStream(request);
      } catch {
        // Try again with just the resource name
        request.name = name;
        this.options.requestLogger?.(request);
        await this.client.addStream(request);
      }
      this.streams.add(name);
    });
  }

  /**
   * Stops a stream, which is no longer re-added after a reconnect even if this call throws. Waits
   * for an earlier add or remove of the same stream to finish first, so the robot never receives
   * the remove before the add.
   *
   * @param name - The name of a camera component.
   */
  async remove(name: string): Promise<void> {
    return this.enqueue(name, async () => {
      const request = new RemoveStreamRequest({
        name: getValidSDPTrackName(name),
      });
      this.options.requestLogger?.(request);
      try {
        await this.client.removeStream(request);
      } catch {
        // Try again with just the resource name
        request.name = name;
        this.options.requestLogger?.(request);
        await this.client.removeStream(request);
      } finally {
        this.streams.delete(name);
      }
    });
  }

  private enqueue(name: string, call: () => Promise<void>): Promise<void> {
    const previous = this.queues.get(name) ?? Promise.resolve();
    // Runs whether the previous call succeeded or failed: its caller already received the outcome.
    const next = previous.then(call, call);
    this.queues.set(name, next);

    const forget = (): void => {
      if (this.queues.get(name) === next) {
        this.queues.delete(name);
      }
    };
    void next.then(forget, forget);

    return next;
  }

  /**
   * Get the available livestream resolutions for a camera component. If the stream client cannot
   * find any available resolutions, an empty list will be returned.
   *
   * @param resourceName - The name of a camera component.
   * @returns A list of available resolutions for livestreaming.
   */
  async getOptions(resourceName: string): Promise<Resolution[]> {
    const fetchOptions = async (name: string): Promise<Resolution[]> => {
      const request = new GetStreamOptionsRequest({ name });
      this.options.requestLogger?.(request);
      try {
        const response = await this.client.getStreamOptions(request);
        return response.resolutions;
      } catch {
        return [];
      }
    };

    const trackName = getValidSDPTrackName(resourceName);
    let resolutions = await fetchOptions(trackName);
    if (resolutions.length > 0) {
      return resolutions;
    }
    // Second attempt with resource name
    resolutions = await fetchOptions(resourceName);
    return resolutions;
  }

  /**
   * Set the livestream options for a camera component. This will change the resolution of the
   * stream to the specified width and height.
   *
   * @param name - The name of a camera component.
   * @param width - The width of the resolution.
   * @param height - The height of the resolution.
   */
  async setOptions(name: string, width: number, height: number) {
    const request = new SetStreamOptionsRequest({
      name: getValidSDPTrackName(name),
      resolution: {
        width,
        height,
      },
    });
    this.options.requestLogger?.(request);
    try {
      await this.client.setStreamOptions(request);
    } catch {
      // Try again with just the resource name
      request.name = name;
      this.options.requestLogger?.(request);
      await this.client.setStreamOptions(request);
    }
  }

  /**
   * Reset the livestream options for a camera component. This will reset the resolution to the
   * default component attributes.
   *
   * @param name - The name of a camera component.
   */
  async resetOptions(name: string) {
    const request = new SetStreamOptionsRequest({
      name: getValidSDPTrackName(name),
    });
    this.options.requestLogger?.(request);
    try {
      await this.client.setStreamOptions(request);
    } catch {
      // Try again with just the resource name
      request.name = name;
      this.options.requestLogger?.(request);
      await this.client.setStreamOptions(request);
    }
  }

  private STREAM_TIMEOUT = 5000;

  /**
   * Get a stream by name from a StreamClient. Will time out if stream is not received within 5
   * seconds.
   *
   * @param name - The name of a camera component.
   */
  getStream = async (name: string): Promise<MediaStream> => {
    const streamPromise = new Promise<MediaStream>((resolve, reject) => {
      const handleTrack = (event: RTCTrackEvent) => {
        const [stream] = event.streams;

        if (!stream) {
          this.off('track', handleTrack);
          reject(new Error('Received track event with no streams'));
        } else if (stream.id === name || stream.id === getValidSDPTrackName(name)) {
          // `add` requests a remote camera's stream with `+` in place of `:`, so its track can carry either name.
          this.off('track', handleTrack);
          resolve(stream);
        }
      };

      this.on('track', handleTrack);

      setTimeout(() => {
        this.off('track', handleTrack);
        reject(new Error(`Did not receive a stream after ${this.STREAM_TIMEOUT} ms`));
      }, this.STREAM_TIMEOUT);
    });

    await this.add(name);

    return streamPromise;
  };
}

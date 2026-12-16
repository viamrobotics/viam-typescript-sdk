// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type RobotClient } from '../../robot';
vi.mock('../../robot');

vi.mock('../../gen/stream/v1/stream_pb_service');

import {
  ConnectError,
  createClient,
  createRouterTransport,
  type Transport,
} from '@connectrpc/connect';
import { EventDispatcher, MachineConnectionEvent } from '../../events';
import { StreamService } from '../../gen/stream/v1/stream_connect';
import {
  AddStreamResponse,
  GetStreamOptionsResponse,
  SetStreamOptionsResponse,
} from '../../gen/stream/v1/stream_pb';
import { StreamClient } from './client';

let mockTransport: Transport;

describe('StreamClient', () => {
  let robotClient: RobotClient;
  let streamClient: StreamClient;

  beforeEach(() => {
    vi.useFakeTimers();

    robotClient = new EventDispatcher() as RobotClient;
    robotClient.createServiceClient = vi
      .fn()
      .mockImplementation(() => createClient(StreamService, mockTransport));
    streamClient = new StreamClient(robotClient);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('webrtc track will cause the client to emit an event', async () => {
    return new Promise<void>((done) => {
      streamClient.on('track', (data) => {
        expect((data as unknown as { mock: true }).mock).eq(true);
        done();
      });

      robotClient.emit('track', { mock: true } as unknown as RTCTrackEvent);
    });
  });

  it('close stops forwarding webrtc tracks', () => {
    const onTrack = vi.fn();
    streamClient.on('track', onTrack);

    robotClient.emit('track', {} as RTCTrackEvent);
    expect(onTrack).toHaveBeenCalledOnce();

    streamClient.close();
    robotClient.emit('track', {} as RTCTrackEvent);
    expect(onTrack).toHaveBeenCalledOnce();
  });

  it('close stops re-adding streams after a reconnect', async () => {
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        addStream: () => new AddStreamResponse(),
      });
    });
    streamClient = new StreamClient(robotClient);
    await streamClient.add('fakecam');

    const addStream = vi.spyOn(streamClient, 'add');
    robotClient.emit(MachineConnectionEvent.CONNECTED, {});
    expect(addStream).toHaveBeenCalledExactlyOnceWith('fakecam');

    streamClient.close();
    robotClient.emit(MachineConnectionEvent.CONNECTED, {});
    expect(addStream).toHaveBeenCalledOnce();
  });

  it('getStream creates and returns a new stream', async () => {
    const fakeCamName = 'fakecam';
    const fakeStream = { id: fakeCamName };
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        addStream: () => {
          streamClient.emit('track', { streams: [fakeStream] } as unknown as RTCTrackEvent);
          return new AddStreamResponse();
        },
      });
    });

    streamClient = new StreamClient(robotClient);

    const addStream = vi.spyOn(streamClient, 'add');
    await expect(streamClient.getStream(fakeCamName)).resolves.toStrictEqual(fakeStream);
    expect(addStream).toHaveBeenCalledExactlyOnceWith(fakeCamName);
  });

  it('getStream fails when add stream fails', async () => {
    const fakeCamName = 'fakecam';
    const error = new Error('could not add stream');
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        addStream: () => {
          throw ConnectError.from(error);
        },
      });
    });

    streamClient = new StreamClient(robotClient);

    const addStream = vi.spyOn(streamClient, 'add');
    await expect(streamClient.getStream(fakeCamName)).rejects.toThrow(error.message);
    expect(addStream).toHaveBeenCalledExactlyOnceWith(fakeCamName);
  });

  it('getStream fails when timeout exceeded', async () => {
    const fakeCamName = 'fakecam';
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        addStream: () => {
          return new AddStreamResponse();
        },
      });
    });

    streamClient = new StreamClient(robotClient);

    const addStream = vi.spyOn(streamClient, 'add');
    const promise = streamClient.getStream(fakeCamName);
    vi.runAllTimers();
    await expect(promise).rejects.toThrow('Did not receive a stream after 5000 ms');
    expect(addStream).toHaveBeenCalledExactlyOnceWith(fakeCamName);
  });

  it('getStream can add the same stream twice', async () => {
    const fakeCamName = 'fakecam';
    const fakeStream = { id: fakeCamName };
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        addStream: () => {
          streamClient.emit('track', { streams: [fakeStream] } as unknown as RTCTrackEvent);
          return new AddStreamResponse();
        },
      });
    });

    streamClient = new StreamClient(robotClient);

    const addStream = vi.spyOn(streamClient, 'add');
    await expect(streamClient.getStream(fakeCamName)).resolves.toStrictEqual(fakeStream);
    await expect(streamClient.getStream(fakeCamName)).resolves.toStrictEqual(fakeStream);
    expect(addStream).toHaveBeenCalledTimes(2);
    expect(addStream).toHaveBeenCalledWith(fakeCamName);
  });

  it('getOptions returns an array of resolutions if GetStreamOptions succeeds', async () => {
    const fakeCamName = 'fakecam';
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        getStreamOptions: () => {
          return new GetStreamOptionsResponse({
            resolutions: Array.from({ length: 5 }, () => ({})),
          });
        },
      });
    });
    streamClient = new StreamClient(robotClient);
    await expect(streamClient.getOptions(fakeCamName)).resolves.toHaveLength(5);
  });

  it('getOptions returns an empty array if GetStreamOptions fails', async () => {
    const fakeCamName = 'fakecam';
    const error = new Error('could not get stream options');
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        getStreamOptions: () => {
          throw ConnectError.from(error);
        },
      });
    });

    streamClient = new StreamClient(robotClient);
    await expect(streamClient.getOptions(fakeCamName)).resolves.toHaveLength(0);
  });

  it('setOptions does not throw if SetStreamOptions succeeds', async () => {
    const fakeCamName = 'fakecam';
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        setStreamOptions: () => {
          return new SetStreamOptionsResponse();
        },
      });
    });

    streamClient = new StreamClient(robotClient);
    await expect(streamClient.setOptions(fakeCamName, 1920, 1080)).resolves.toBeUndefined();
  });

  it('setOptions throws error if SetStreamOptions fails', async () => {
    const fakeCamName = 'fakecam';
    const error = new Error('could not set stream options');
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        setStreamOptions: () => {
          throw ConnectError.from(error);
        },
      });
    });

    streamClient = new StreamClient(robotClient);
    await expect(streamClient.setOptions(fakeCamName, 1920, 1080)).rejects.toThrow(error.message);
  });

  it('resetOptions does not throw if SetStreamOptions succeeds', async () => {
    const fakeCamName = 'fakecam';
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        setStreamOptions: () => {
          return new SetStreamOptionsResponse();
        },
      });
    });

    streamClient = new StreamClient(robotClient);
    await expect(streamClient.resetOptions(fakeCamName)).resolves.toBeUndefined();
  });

  it('resetOptions throws error if SetStreamOptions fails', async () => {
    const fakeCamName = 'fakecam';
    const error = new Error('could not set stream options');
    mockTransport = createRouterTransport(({ service }) => {
      service(StreamService, {
        setStreamOptions: () => {
          throw ConnectError.from(error);
        },
      });
    });

    streamClient = new StreamClient(robotClient);
    await expect(streamClient.resetOptions(fakeCamName)).rejects.toThrow(error.message);
  });
});

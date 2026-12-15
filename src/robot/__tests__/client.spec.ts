// @vitest-environment happy-dom

import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArmService } from '../../gen/component/arm/v1/arm_connect';
import { RobotService } from '../../gen/robot/v1/robot_connect';
import { ArmClient } from '../../components/arm/client';
import { RobotClient } from '../client';
import SessionManager from '../session-manager';
import { DIAL_TIMEOUT } from '../../constants';
import { MachineConnectionEvent } from '../../events';
import * as rpcModule from '../../rpc';
import { setDebugLogWriter, type DebugLogEntry } from '../../debug';
import { createMockRobotServiceTransport } from './mocks/robot-service';
import {
  TEST_HOST,
  TEST_LOCAL_HOST,
  TEST_SIGNALING_ADDRESS,
} from '../../__tests__/fixtures/test-constants';
import {
  baseDialConfig,
  TEST_DIAL_TIMEOUT_MS,
  TEST_MAX_RETRY_ATTEMPTS,
  TEST_TIMER_ADVANCE_MS,
} from './fixtures/dial-configs';
import { createMockDataChannel, createMockPeerConnection } from '../../__tests__/mocks/webrtc';
import * as errors from '../../__tests__/fixtures/errors';

vi.mock('../../rpc', async () => {
  const actual = await vi.importActual('../../rpc');
  return {
    ...actual,
    dialWebRTC: vi.fn(),
    dialDirect: vi.fn(),
  };
});

const setupClientMocks = () => {
  vi.mocked(rpcModule.dialWebRTC).mockResolvedValue({
    transport: createMockRobotServiceTransport(),
    peerConnection: createMockPeerConnection(),
    dataChannel: createMockDataChannel(),
  });

  return new RobotClient();
};

const setupEventListenerMocks = () => {
  const pcAddEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>();
  const pcRemoveEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>();
  const dcAddEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>();
  const dcRemoveEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>();

  const peerConnection = createMockPeerConnection(
    vi.fn(),
    pcAddEventListener,
    pcRemoveEventListener,
    'connected',
  );

  const dataChannel = createMockDataChannel(
    vi.fn(),
    dcAddEventListener,
    dcRemoveEventListener,
    'open',
  );

  const transport = createMockRobotServiceTransport();

  vi.mocked(rpcModule.dialWebRTC).mockResolvedValue({
    transport,
    peerConnection,
    dataChannel,
  });

  const client = new RobotClient();

  return {
    client,
    peerConnection,
    pcAddEventListener,
    pcRemoveEventListener,
    dcAddEventListener,
    dcRemoveEventListener,
    dataChannel,
  };
};

describe('RobotClient', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('event listeners', () => {
    type EventListenerMocks = ReturnType<typeof setupEventListenerMocks>;

    it.each([
      {
        eventType: 'iceconnectionstatechange',
        getAddSpy: (mocks: EventListenerMocks) => mocks.pcAddEventListener,
        getRemoveSpy: (mocks: EventListenerMocks) => mocks.pcRemoveEventListener,
        description: 'peer connection iceconnectionstatechange',
      },
      {
        eventType: 'close',
        getAddSpy: (mocks: EventListenerMocks) => mocks.dcAddEventListener,
        getRemoveSpy: (mocks: EventListenerMocks) => mocks.dcRemoveEventListener,
        description: 'data channel close',
      },
      {
        eventType: 'track',
        getAddSpy: (mocks: EventListenerMocks) => mocks.pcAddEventListener,
        getRemoveSpy: (mocks: EventListenerMocks) => mocks.pcRemoveEventListener,
        description: 'peer connection track',
      },
    ])(
      'should properly manage $description handlers during reconnection',
      async ({ eventType, getAddSpy, getRemoveSpy }) => {
        // Arrange
        const mocks = setupEventListenerMocks();
        const addSpy = getAddSpy(mocks);
        const removeSpy = getRemoveSpy(mocks);

        await mocks.client.dial({
          ...baseDialConfig,
          host: TEST_HOST,
          signalingAddress: TEST_SIGNALING_ADDRESS,
        });

        // Verify initial handler was added
        const firstCallArgs = addSpy.mock.calls.find((call) => call[0] === eventType);
        const firstHandler = firstCallArgs?.[1];
        expect(firstHandler).toBeDefined();

        const firstConnectionCalls = addSpy.mock.calls.filter((call) => call[0] === eventType);
        expect(firstConnectionCalls).toHaveLength(1);

        addSpy.mockClear();
        removeSpy.mockClear();

        // Act - reconnect
        await mocks.client.connect();

        // Assert - old handler should be removed before new handler is added
        const removeCallArgs = removeSpy.mock.calls.find((call) => call[0] === eventType);
        expect(removeCallArgs).toBeDefined();
        expect(removeCallArgs?.[1]).toBe(firstHandler);

        // Assert - new handler should be added
        const secondCallArgs = addSpy.mock.calls.find((call) => call[0] === eventType);
        expect(secondCallArgs).toBeDefined();

        // Assert - only one handler added and one removed during reconnection
        const totalAddCalls = addSpy.mock.calls.filter((call) => call[0] === eventType);
        const totalRemoveCalls = removeSpy.mock.calls.filter((call) => call[0] === eventType);
        expect(totalAddCalls).toHaveLength(1);
        expect(totalRemoveCalls).toHaveLength(1);
      },
    );

    it('should not accumulate handlers over multiple reconnections', async () => {
      // Arrange
      const mocks = setupEventListenerMocks();

      await mocks.client.dial({
        ...baseDialConfig,
        host: TEST_HOST,
        signalingAddress: TEST_SIGNALING_ADDRESS,
      });

      // Act - perform 5 reconnections
      await mocks.client.connect();
      await mocks.client.connect();
      await mocks.client.connect();
      await mocks.client.connect();
      await mocks.client.connect();

      // Assert
      const iceAddCalls = mocks.pcAddEventListener.mock.calls.filter(
        (call) => call[0] === 'iceconnectionstatechange',
      );
      const iceRemoveCalls = mocks.pcRemoveEventListener.mock.calls.filter(
        (call) => call[0] === 'iceconnectionstatechange',
      );

      expect(iceAddCalls).toHaveLength(6);
      expect(iceRemoveCalls).toHaveLength(5);
      expect(iceAddCalls.length - iceRemoveCalls.length).toBe(1);
    });

    it('should clean up all event handlers when disconnecting', async () => {
      // Arrange
      const mocks = setupEventListenerMocks();

      await mocks.client.dial({
        ...baseDialConfig,
        host: TEST_HOST,
        signalingAddress: TEST_SIGNALING_ADDRESS,
      });

      mocks.pcRemoveEventListener.mockClear();
      mocks.dcRemoveEventListener.mockClear();

      // Act
      await mocks.client.disconnect();

      // Assert
      const iceRemoveCalls = mocks.pcRemoveEventListener.mock.calls.filter(
        (call) => call[0] === 'iceconnectionstatechange',
      );
      const trackRemoveCalls = mocks.pcRemoveEventListener.mock.calls.filter(
        (call) => call[0] === 'track',
      );
      const dcRemoveCalls = mocks.dcRemoveEventListener.mock.calls.filter(
        (call) => call[0] === 'close',
      );

      expect(iceRemoveCalls.length).toBeGreaterThanOrEqual(1);
      expect(trackRemoveCalls.length).toBeGreaterThanOrEqual(1);
      expect(dcRemoveCalls.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('dial error handling', () => {
    interface DisconnectedEvent {
      error?: Error;
    }

    const setupDisconnectedEventCapture = (client: RobotClient) => {
      const events: DisconnectedEvent[] = [];
      client.on(MachineConnectionEvent.DISCONNECTED, (event) => {
        events.push(event as DisconnectedEvent);
      });
      return events;
    };

    it('should return client instance when WebRTC connection succeeds', async () => {
      // Arrange
      const client = setupClientMocks();

      // Act
      const result = await client.dial({
        ...baseDialConfig,
        noReconnect: true,
      });

      // Assert
      expect(result).toBe(client);
    });

    it('should throw error when both WebRTC and gRPC connections fail', async () => {
      // Arrange
      const client = new RobotClient();
      const webrtcError = new Error('WebRTC connection failed');

      vi.mocked(rpcModule.dialWebRTC).mockRejectedValue(webrtcError);

      // Act & Assert
      await expect(
        client.dial({
          ...baseDialConfig,
          noReconnect: true,
        }),
      ).rejects.toThrow('Failed to connect via all methods');
    });

    it('should emit DISCONNECTED events for both failures before throwing', async () => {
      // Arrange
      const client = new RobotClient();
      const webrtcError = new Error('WebRTC connection failed');
      const events = setupDisconnectedEventCapture(client);

      vi.mocked(rpcModule.dialWebRTC).mockRejectedValue(webrtcError);

      // Act
      try {
        await client.dial({
          ...baseDialConfig,
          noReconnect: true,
        });
      } catch {
        // Expected to throw
      }

      // Assert
      expect(events.length).toBeGreaterThanOrEqual(2);
      const webrtcEvent = events.find(
        (event) => event.error?.message === 'WebRTC connection failed',
      );
      expect(webrtcEvent).toBeDefined();
      expect(webrtcEvent?.error).toBe(webrtcError);
    });

    it('should emit DISCONNECTED event when gRPC fails and throw', async () => {
      // Arrange
      const client = new RobotClient();
      const events = setupDisconnectedEventCapture(client);

      // Act
      try {
        await client.dial({
          host: TEST_HOST,
          noReconnect: true,
        });
      } catch {
        // Expected to throw
      }

      // Assert
      expect(events.length).toBeGreaterThanOrEqual(1);
      expect(events[0]).toBeDefined();
      expect(events[0]?.error).toBeInstanceOf(Error);
    });

    it('should include both errors in thrown error cause', async () => {
      // Arrange
      const client = new RobotClient();
      const webrtcError = new Error('WebRTC connection failed');

      vi.mocked(rpcModule.dialWebRTC).mockRejectedValue(webrtcError);

      // Act
      let caughtError: Error | undefined;
      try {
        await client.dial({
          ...baseDialConfig,
          noReconnect: true,
        });
      } catch (error) {
        caughtError = error as Error;
      }

      // Assert
      expect(caughtError).toBeDefined();
      expect(caughtError).toBeInstanceOf(Error);
      expect(caughtError!.message).toBe('Failed to connect via all methods');
      expect(caughtError!.cause).toBeDefined();
      expect(Array.isArray(caughtError!.cause)).toBe(true);
      const causes = caughtError!.cause as Error[];
      expect(causes).toHaveLength(2);
      expect(causes[0]).toBe(webrtcError);
      expect(causes[1]).toBeInstanceOf(Error);
    });

    it('should convert non-Error objects to Errors before throwing', async () => {
      // Arrange
      const client = new RobotClient();
      const webrtcError = 'string error';

      vi.mocked(rpcModule.dialWebRTC).mockRejectedValue(webrtcError);

      // Act
      let caughtError: Error | undefined;
      try {
        await client.dial({
          ...baseDialConfig,
          noReconnect: true,
        });
      } catch (error) {
        caughtError = error as Error;
      }

      // Assert
      expect(caughtError).toBeDefined();
      expect(caughtError).toBeInstanceOf(Error);
      expect(caughtError!.cause).toBeDefined();
      expect(Array.isArray(caughtError!.cause)).toBe(true);
      const causes = caughtError!.cause as Error[];
      expect(causes.length).toBeGreaterThan(0);
      const [firstCause] = causes;
      expect(firstCause).toBeInstanceOf(Error);
      expect(firstCause?.message).toBe('string error');
    });

    it('should fallback to gRPC when WebRTC fails and emit WebRTC error', async () => {
      // Arrange
      const client = new RobotClient();
      const webrtcError = new Error('WebRTC connection failed');
      const events = setupDisconnectedEventCapture(client);

      vi.mocked(rpcModule.dialWebRTC).mockRejectedValue(webrtcError);
      vi.mocked(rpcModule.dialDirect).mockResolvedValue(createMockRobotServiceTransport());

      // Act
      const result = await client.dial({
        ...baseDialConfig,
        host: TEST_LOCAL_HOST,
        noReconnect: true,
      });

      // Assert
      expect(result).toBe(client);
      expect(events.length).toBeGreaterThanOrEqual(1);
      const webrtcEvent = events.find(
        (event) => event.error?.message === 'WebRTC connection failed',
      );
      expect(webrtcEvent).toBeDefined();
    });

    it('should return client instance when only gRPC connection is used', async () => {
      // Arrange
      const client = new RobotClient();
      vi.mocked(rpcModule.dialDirect).mockResolvedValue(createMockRobotServiceTransport());

      // Act
      const result = await client.dial({
        host: TEST_LOCAL_HOST,
        noReconnect: true,
      });

      // Assert
      expect(result).toBe(client);
    });

    it('should throw error when only gRPC connection is attempted and fails', async () => {
      // Arrange
      const client = new RobotClient();
      const grpcError = new Error('gRPC connection failed');

      vi.mocked(rpcModule.dialDirect).mockRejectedValue(grpcError);

      // Act & Assert
      await expect(
        client.dial({
          host: TEST_LOCAL_HOST,
          noReconnect: true,
        }),
      ).rejects.toThrow('Failed to connect via all methods');
    });

    it('should include only gRPC error when WebRTC is not configured', async () => {
      // Arrange
      const client = new RobotClient();
      const grpcError = new Error('gRPC connection failed');

      vi.mocked(rpcModule.dialDirect).mockRejectedValue(grpcError);

      // Act
      let caughtError: Error | undefined;
      try {
        await client.dial({
          host: TEST_LOCAL_HOST,
          noReconnect: true,
        });
      } catch (error) {
        caughtError = error as Error;
      }

      // Assert
      expect(caughtError).toBeDefined();
      expect(caughtError!.message).toBe('Failed to connect via all methods');
      expect(caughtError!.cause).toBeDefined();
      expect(Array.isArray(caughtError!.cause)).toBe(true);
      const causes = caughtError!.cause as Error[];
      expect(causes).toHaveLength(1);
      expect(causes[0]).toBe(grpcError);
    });
  });

  describe('concurrent dial prevention', () => {
    it('should abort previous dial attempt when a new dial is called', async () => {
      // Arrange
      vi.useFakeTimers();
      const client = new RobotClient();
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);

      // First call simulates slow connection that would retry
      dialWebRTCMock.mockImplementationOnce(async () => {
        return new Promise((_, reject) => {
          setTimeout(() => {
            reject(errors.createUnavailableError());
          }, TEST_DIAL_TIMEOUT_MS);
        });
      });

      dialWebRTCMock.mockResolvedValueOnce({
        transport: createMockRobotServiceTransport(),
        peerConnection: createMockPeerConnection(),
        dataChannel: createMockDataChannel(),
      });

      // Act - start first dial attempt (will be aborted by second dial)
      void client.dial({
        ...baseDialConfig,
        noReconnect: false,
        reconnectMaxAttempts: TEST_MAX_RETRY_ATTEMPTS,
      });

      await vi.advanceTimersByTimeAsync(TEST_TIMER_ADVANCE_MS);
      const secondDialPromise = client.dial({
        ...baseDialConfig,
        noReconnect: false,
        reconnectMaxAttempts: TEST_MAX_RETRY_ATTEMPTS,
      });

      await vi.runOnlyPendingTimersAsync();

      // Assert - second dial should succeed
      await expect(secondDialPromise).resolves.toBe(client);

      // If both dials ran concurrently, we'd see many more calls due to retries
      // With abort, the first dial stops retrying, so we see fewer calls
      expect(dialWebRTCMock.mock.calls.length).toBeLessThan(10);
    });

    it('should allow sequential dial calls', async () => {
      // Arrange
      vi.useFakeTimers();
      const client = new RobotClient();
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC).mockResolvedValue({
        transport: createMockRobotServiceTransport(),
        peerConnection: createMockPeerConnection(),
        dataChannel: createMockDataChannel(),
      });

      // Act
      const firstResult = await client.dial({
        ...baseDialConfig,
        noReconnect: true,
      });

      const secondResult = await client.dial({
        ...baseDialConfig,
        noReconnect: true,
      });

      // Assert
      expect(firstResult).toBe(client);
      expect(secondResult).toBe(client);
      expect(dialWebRTCMock).toHaveBeenCalledTimes(2);
    });

    it('should abort in-progress dial when disconnect is called', async () => {
      // Arrange
      vi.useFakeTimers();
      const client = new RobotClient();
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC).mockImplementation(async () => {
        return new Promise((_, reject) => {
          setTimeout(() => {
            reject(errors.createUnavailableError());
          }, TEST_DIAL_TIMEOUT_MS);
        });
      });

      // Act - store promise and add rejection handler immediately
      const dialPromise = client
        .dial({
          ...baseDialConfig,
          noReconnect: false,
          reconnectMaxAttempts: TEST_MAX_RETRY_ATTEMPTS,
        })
        .catch(() => {
          /* Expected to fail - suppress unhandled rejection */
        });

      await client.disconnect();
      await vi.runAllTimersAsync();
      await dialPromise;

      // Assert - verify that dialWebRTC wasn't called excessively (disconnect should stop retries)
      expect(dialWebRTCMock.mock.calls.length).toBeLessThanOrEqual(TEST_MAX_RETRY_ATTEMPTS);
    });
  });

  describe('superseded dial', () => {
    const webRTCConnection = () => ({
      transport: createMockRobotServiceTransport(),
      peerConnection: createMockPeerConnection(),
      dataChannel: createMockDataChannel(),
    });

    it('drops a WebRTC connection that finishes after its dial was replaced', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      const stale = webRTCConnection();
      const current = webRTCConnection();
      let releaseFirst: (() => void) | undefined;
      dialWebRTCMock
        .mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              releaseFirst = () => {
                resolve(stale);
              };
            }),
        )
        .mockResolvedValueOnce(current);
      const client = new RobotClient();

      const first = client.dial({
        host: 'first.viam.cloud',
        signalingAddress: 'https://first-signaling.viam.com',
        credentials: { type: 'access-token', payload: 'static-first' },
        noReconnect: true,
      });
      await vi.waitFor(() => {
        expect(releaseFirst).toBeDefined();
      });
      const second = client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
        credentials: { type: 'access-token', payload: 'static-second' },
        noReconnect: true,
      });
      releaseFirst!();
      await expect(first).resolves.toBe(client);
      await expect(second).resolves.toBe(client);

      expect(dialWebRTCMock).toHaveBeenCalledTimes(2);
      expect(dialWebRTCMock.mock.calls[1]?.[1]).toBe('second.viam.cloud');
      expect(dialWebRTCMock.mock.calls[1]?.[2]?.accessToken).toBe('static-second');
      expect(stale.peerConnection.close).toHaveBeenCalled();
      expect(stale.dataChannel.close).toHaveBeenCalled();
      expect(client.peerConnection).toBe(current.peerConnection);
    });

    it('dials the replacing target when a direct connection check finishes late', async () => {
      const dialDirectMock = vi.mocked(rpcModule.dialDirect);
      dialDirectMock.mockReset();
      let releaseCheck: (() => void) | undefined;
      const slowTransport = createRouterTransport(({ service }) => {
        service(RobotService, {
          resourceNames: () => ({ resources: [] }),
          getOperations: async () =>
            new Promise((resolve) => {
              releaseCheck = () => {
                resolve({ operations: [] });
              };
            }),
        });
      });
      dialDirectMock
        .mockResolvedValueOnce(slowTransport)
        .mockResolvedValueOnce(createMockRobotServiceTransport());
      const client = new RobotClient();

      const first = client.dial({ host: 'first.local', noReconnect: true });
      await vi.waitFor(() => {
        expect(releaseCheck).toBeDefined();
      });
      const second = client.dial({ host: 'second.local', noReconnect: true });
      releaseCheck!();
      await expect(first).resolves.toBe(client);
      await expect(second).resolves.toBe(client);

      expect(dialDirectMock).toHaveBeenCalledTimes(2);
      expect(dialDirectMock.mock.calls[1]?.[0]).toBe('second.local');
      await client.disconnect();
    });

    it('connects again when the connect it waited on failed', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      dialWebRTCMock.mockResolvedValueOnce(webRTCConnection());
      const client = new RobotClient();
      await client.dial({ ...baseDialConfig, noReconnect: true });

      dialWebRTCMock
        .mockRejectedValueOnce(new Error('signaling failed'))
        .mockResolvedValueOnce(webRTCConnection());
      const failing = client.connect();
      const waiting = client.connect();

      await expect(failing).rejects.toThrow('signaling failed');
      // Before, the waiting call returned success without a connection.
      await expect(waiting).resolves.toBeUndefined();
      expect(dialWebRTCMock).toHaveBeenCalledTimes(3);
    });

    it('does not emit DISCONNECTED when a replaced dial fails for another reason', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      let failFirst: (() => void) | undefined;
      dialWebRTCMock
        .mockImplementationOnce(
          async () =>
            new Promise((_resolve, reject) => {
              failFirst = () => {
                reject(new Error('signaling failed'));
              };
            }),
        )
        .mockResolvedValueOnce(webRTCConnection());
      const client = new RobotClient();
      const disconnectedEvents: unknown[] = [];
      client.on(MachineConnectionEvent.DISCONNECTED, (event) => {
        disconnectedEvents.push(event);
      });

      const first = client.dial({
        host: 'first.viam.cloud',
        signalingAddress: 'https://first-signaling.viam.com',
        noReconnect: true,
      });
      await vi.waitFor(() => {
        expect(failFirst).toBeDefined();
      });
      const second = client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
        noReconnect: true,
      });
      failFirst!();
      await Promise.allSettled([first]);
      await expect(second).resolves.toBe(client);

      expect(disconnectedEvents).toHaveLength(0);
      expect(dialWebRTCMock.mock.calls.at(-1)?.[1]).toBe('second.viam.cloud');
    });

    it('does not connect after disconnect() is called while a connect waits on a dial', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      let releaseDial: (() => void) | undefined;
      dialWebRTCMock
        .mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              releaseDial = () => {
                resolve(webRTCConnection());
              };
            }),
        )
        .mockResolvedValue(webRTCConnection());
      const client = new RobotClient();

      const dial = client.dial({ ...baseDialConfig, noReconnect: true });
      await vi.waitFor(() => {
        expect(releaseDial).toBeDefined();
      });
      // A connect() (or a reconnect) made during the dial waits for it.
      const waiting = client.connect();
      const disconnecting = client.disconnect();
      releaseDial!();

      // Cancelled by disconnect(), it resolves like a cancelled dial() rather than rejecting.
      await expect(waiting).resolves.toBeUndefined();
      await disconnecting;
      await Promise.allSettled([dial]);

      // Before, the waiting connect dialed again after the disconnect.
      expect(dialWebRTCMock).toHaveBeenCalledTimes(1);
      expect(client.peerConnection).toBeUndefined();
    });

    it('does not connect again when the connect it waited on succeeded', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      dialWebRTCMock.mockResolvedValue(webRTCConnection());
      const client = new RobotClient();
      await client.dial({ ...baseDialConfig, noReconnect: true });

      await Promise.all([client.connect(), client.connect()]);

      expect(dialWebRTCMock).toHaveBeenCalledTimes(2);
    });

    it('applies the options of a dial when it waited on a connect to the same target', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      dialWebRTCMock.mockResolvedValueOnce(webRTCConnection());
      const client = new RobotClient();
      await client.dial({ ...baseDialConfig, noReconnect: true });

      let releaseConnect: (() => void) | undefined;
      dialWebRTCMock
        .mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              releaseConnect = () => {
                resolve(webRTCConnection());
              };
            }),
        )
        .mockResolvedValueOnce(webRTCConnection());
      const connecting = client.connect();
      await vi.waitFor(() => {
        expect(releaseConnect).toBeDefined();
      });
      const dial = client.dial({ ...baseDialConfig, noReconnect: true, priority: 7 });
      releaseConnect!();
      await connecting;
      await expect(dial).resolves.toBe(client);

      // Before, the dial returned on the connect it waited on, without its priority.
      expect(dialWebRTCMock).toHaveBeenCalledTimes(3);
      expect(dialWebRTCMock.mock.calls[2]?.[2]?.webrtcOptions?.additionalSdpFields).toEqual({
        'x-priority': 7,
      });
    });

    it('keeps waiting on the dial that replaced the dial a connect waited on', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      let releaseFirst: (() => void) | undefined;
      dialWebRTCMock
        .mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              releaseFirst = () => {
                resolve(webRTCConnection());
              };
            }),
        )
        // The replacing dial's first attempt fails, so it waits out a backoff delay.
        .mockRejectedValueOnce(new Error('signaling failed'))
        .mockResolvedValue(webRTCConnection());
      const client = new RobotClient();

      const first = client.dial({ ...baseDialConfig, noReconnect: false });
      await vi.waitFor(() => {
        expect(releaseFirst).toBeDefined();
      });
      const waiting = client.connect();
      const second = client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
        reconnectMaxAttempts: 3,
      });
      releaseFirst!();
      await Promise.allSettled([first]);
      await expect(second).resolves.toBe(client);
      await expect(waiting).resolves.toBeUndefined();

      // Before, the connect dialed on its own during the replacing dial's backoff delay.
      expect(dialWebRTCMock).toHaveBeenCalledTimes(3);
      expect(dialWebRTCMock.mock.calls.slice(1).map((call) => call[1])).toEqual([
        'second.viam.cloud',
        'second.viam.cloud',
      ]);
    });

    it('does not treat a dropped connection as connected', async () => {
      const { client, dcAddEventListener } = setupEventListenerMocks();
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      await client.dial({ ...baseDialConfig, noReconnect: true });
      const onClose = dcAddEventListener.mock.calls.find((call) => call[0] === 'close')?.[1];
      onClose?.(new Event('close'));
      dialWebRTCMock.mockClear();

      // This dial fails before it connects, leaving the previous target in place.
      const failingDial = client.dial({ host: 'remote.viam.cloud', noReconnect: true });
      const waiting = client.connect();
      await expect(failingDial).rejects.toThrow('Failed to connect via all methods');
      await expect(waiting).resolves.toBeUndefined();

      // Before, the connect returned on the dropped connection without dialing.
      expect(dialWebRTCMock).toHaveBeenCalledOnce();
    });

    it('does not reconnect or report a failed reconnect after disconnect()', async () => {
      const { client, dcAddEventListener } = setupEventListenerMocks();
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      await client.dial({ ...baseDialConfig, noReconnect: false, reconnectMaxAttempts: 5 });
      const onClose = dcAddEventListener.mock.calls.find((call) => call[0] === 'close')?.[1];
      dialWebRTCMock.mockClear();
      // The first reconnect attempt fails, so backOff waits before the next one.
      dialWebRTCMock.mockRejectedValueOnce(new Error('signaling failed'));
      const connected: unknown[] = [];
      const reconnectionFailed: unknown[] = [];
      client.on(MachineConnectionEvent.CONNECTED, (event) => connected.push(event));
      client.on(MachineConnectionEvent.RECONNECTION_FAILED, (event) =>
        reconnectionFailed.push(event),
      );

      onClose?.(new Event('close'));
      await vi.waitFor(() => {
        expect(dialWebRTCMock).toHaveBeenCalledOnce();
      });
      await client.disconnect();
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });

      // Before, the next attempt connected again behind the disconnect.
      expect(dialWebRTCMock).toHaveBeenCalledOnce();
      expect(connected).toHaveLength(0);
      // Before, the reconnect that disconnect() ended was reported as failed.
      expect(reconnectionFailed).toHaveLength(0);
    });

    /** A data channel that keeps real listeners, and fires 'close' on them when closed. */
    const listeningDataChannel = () => {
      const closeListeners = new Set<(event: Event) => void>();
      const fireClose = () => {
        for (const listener of closeListeners) {
          listener(new Event('close'));
        }
      };
      const dataChannel = createMockDataChannel(
        vi.fn(() => {
          queueMicrotask(fireClose);
        }),
        vi.fn((type: string, listener: (event: Event) => void) => {
          if (type === 'close') {
            closeListeners.add(listener);
          }
        }),
        vi.fn((type: string, listener: (event: Event) => void) => {
          if (type === 'close') {
            closeListeners.delete(listener);
          }
        }),
      );
      return { dataChannel, fireClose };
    };

    it('ignores the old data channel closing after dial() has switched to a new connection', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      const old = listeningDataChannel();
      const current = webRTCConnection();
      dialWebRTCMock
        .mockResolvedValueOnce({ ...webRTCConnection(), dataChannel: old.dataChannel })
        .mockResolvedValueOnce(current)
        .mockResolvedValue(webRTCConnection());
      const client = new RobotClient();
      await client.dial({ ...baseDialConfig, noReconnect: false });
      await client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
      });

      // The close event from the first connection's data channel arrives after the second is up.
      old.fireClose();
      await new Promise((resolve) => {
        setTimeout(resolve, 200);
      });

      // Before, it started a reconnect that replaced the new connection.
      expect(dialWebRTCMock).toHaveBeenCalledTimes(2);
      expect(client.peerConnection).toBe(current.peerConnection);
    });

    it('does not keep retrying after a dial that replaced a connection fails', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      const old = listeningDataChannel();
      dialWebRTCMock
        .mockResolvedValueOnce({ ...webRTCConnection(), dataChannel: old.dataChannel })
        .mockRejectedValue(new Error('signaling failed'));
      const client = new RobotClient();
      const reconnecting: unknown[] = [];
      client.on(MachineConnectionEvent.RECONNECTING, (event) => reconnecting.push(event));
      await client.dial({ ...baseDialConfig, noReconnect: false, reconnectMaxAttempts: 5 });

      await expect(
        client.dial({
          host: 'second.viam.cloud',
          signalingAddress: 'https://second-signaling.viam.com',
          reconnectMaxAttempts: 1,
        }),
      ).rejects.toThrow('Failed to connect via all methods');
      dialWebRTCMock.mockClear();
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });

      // Before, closing the old connection started a reconnect that kept dialing the failed target.
      expect(dialWebRTCMock).not.toHaveBeenCalled();
      expect(reconnecting).toHaveLength(0);
    });

    it('stops a reconnect waiting to retry when dial() is called', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      const old = listeningDataChannel();
      const current = webRTCConnection();
      dialWebRTCMock
        .mockResolvedValueOnce({ ...webRTCConnection(), dataChannel: old.dataChannel })
        // The reconnect's first attempt fails, so it waits before the next one.
        .mockRejectedValueOnce(new Error('signaling failed'))
        .mockResolvedValueOnce(current)
        .mockResolvedValue(webRTCConnection());
      const client = new RobotClient();
      const reconnectionFailed: unknown[] = [];
      client.on(MachineConnectionEvent.RECONNECTION_FAILED, (event) =>
        reconnectionFailed.push(event),
      );
      await client.dial({ ...baseDialConfig, noReconnect: false, reconnectMaxAttempts: 5 });

      old.fireClose();
      await vi.waitFor(() => {
        expect(dialWebRTCMock).toHaveBeenCalledTimes(2);
      });
      await client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
        priority: 7,
      });
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });

      // Before, the reconnect's next attempt replaced the dial's connection, without its priority.
      expect(dialWebRTCMock).toHaveBeenCalledTimes(3);
      expect(client.peerConnection).toBe(current.peerConnection);
      expect(reconnectionFailed).toHaveLength(0);
    });

    it('does not start a reconnect when the connection drops while dial() replaces it', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      const old = listeningDataChannel();
      dialWebRTCMock
        .mockResolvedValueOnce({ ...webRTCConnection(), dataChannel: old.dataChannel })
        .mockRejectedValue(new Error('signaling failed'));
      const client = new RobotClient();
      const reconnecting: unknown[] = [];
      client.on(MachineConnectionEvent.RECONNECTING, (event) => reconnecting.push(event));
      await client.dial({ ...baseDialConfig, noReconnect: false, reconnectMaxAttempts: 5 });

      const dial = client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
        reconnectMaxAttempts: 1,
      });
      // The old connection drops on its own before the dial closes it.
      old.fireClose();
      await expect(dial).rejects.toThrow('Failed to connect via all methods');
      dialWebRTCMock.mockClear();
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });

      // Before, a reconnect waited on the dial, then dialed its target after it failed.
      expect(dialWebRTCMock).not.toHaveBeenCalled();
      expect(reconnecting).toHaveLength(0);
    });

    it('does not reconnect when the connection drops while disconnect() waits on a connect', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      dialWebRTCMock.mockResolvedValueOnce(webRTCConnection());
      const client = new RobotClient();
      await client.dial({ ...baseDialConfig, noReconnect: false, reconnectMaxAttempts: 5 });

      const dropping = listeningDataChannel();
      let releaseConnect: (() => void) | undefined;
      dialWebRTCMock
        .mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              releaseConnect = () => {
                resolve({ ...webRTCConnection(), dataChannel: dropping.dataChannel });
              };
            }),
        )
        .mockResolvedValue(webRTCConnection());
      const connecting = client.connect();
      await vi.waitFor(() => {
        expect(releaseConnect).toBeDefined();
      });
      // The connection the connect makes drops at once, before disconnect() resumes.
      client.on(MachineConnectionEvent.CONNECTED, () => {
        dropping.fireClose();
      });
      const disconnecting = client.disconnect();
      releaseConnect!();
      await connecting;
      await disconnecting;
      dialWebRTCMock.mockClear();
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });

      // Before, the drop started a reconnect that connected after disconnect().
      expect(dialWebRTCMock).not.toHaveBeenCalled();
      expect(client.peerConnection).toBeUndefined();
    });

    it('reconnects a dial made right after disconnect() when its connection drops', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      let releaseFirst: (() => void) | undefined;
      const second = listeningDataChannel();
      dialWebRTCMock
        .mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              releaseFirst = () => {
                resolve(webRTCConnection());
              };
            }),
        )
        .mockResolvedValueOnce({ ...webRTCConnection(), dataChannel: second.dataChannel })
        .mockResolvedValue(webRTCConnection());
      const client = new RobotClient();
      const reconnecting: unknown[] = [];
      client.on(MachineConnectionEvent.RECONNECTING, (event) => reconnecting.push(event));

      const first = client.dial({ ...baseDialConfig, noReconnect: true });
      await vi.waitFor(() => {
        expect(releaseFirst).toBeDefined();
      });
      // disconnect() and the next dial both wait on the first dial's connect.
      const disconnecting = client.disconnect();
      const next = client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
        reconnectMaxAttempts: 3,
      });
      releaseFirst!();
      await Promise.allSettled([first, disconnecting]);
      await expect(next).resolves.toBe(client);

      second.fireClose();

      // Before, the dial's connection was left marked closed, so its drop was never reconnected.
      expect(reconnecting).toHaveLength(1);
      await client.disconnect();
    });

    it('emits CONNECTING for a dial that takes over from a reconnect waiting to retry', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      const old = listeningDataChannel();
      dialWebRTCMock
        .mockResolvedValueOnce({ ...webRTCConnection(), dataChannel: old.dataChannel })
        // The reconnect's first attempt fails, so it waits before the next one.
        .mockRejectedValueOnce(new Error('signaling failed'))
        .mockResolvedValue(webRTCConnection());
      const client = new RobotClient();
      await client.dial({ ...baseDialConfig, noReconnect: false, reconnectMaxAttempts: 5 });
      old.fireClose();
      await vi.waitFor(() => {
        expect(dialWebRTCMock).toHaveBeenCalledTimes(2);
      });
      const connecting: unknown[] = [];
      client.on(MachineConnectionEvent.CONNECTING, (event) => connecting.push(event));

      await client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
      });

      // Before, the reconnect it replaced kept isReconnecting set, which hid the dial's CONNECTING.
      expect(connecting).toHaveLength(1);
    });

    it('still reconnects after a disconnect() that threw', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      const next = listeningDataChannel();
      dialWebRTCMock
        .mockResolvedValueOnce({
          ...webRTCConnection(),
          peerConnection: createMockPeerConnection(
            vi.fn().mockImplementationOnce(() => {
              throw new Error('close failed');
            }),
          ),
        })
        .mockResolvedValueOnce({ ...webRTCConnection(), dataChannel: next.dataChannel })
        .mockResolvedValue(webRTCConnection());
      const client = new RobotClient();
      const reconnecting: unknown[] = [];
      client.on(MachineConnectionEvent.RECONNECTING, (event) => reconnecting.push(event));
      await client.dial({ ...baseDialConfig, noReconnect: true });
      await expect(client.disconnect()).rejects.toThrow('close failed');

      await client.dial({ ...baseDialConfig, noReconnect: false, reconnectMaxAttempts: 3 });
      next.fireClose();

      // Before, the throw left disconnecting set, so drops were ignored for good.
      expect(reconnecting).toHaveLength(1);
      await client.disconnect();
    });

    it('stops a reconnect partway through a connect when dial() takes over and fails', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      const old = listeningDataChannel();
      let releaseConnect: (() => void) | undefined;
      dialWebRTCMock
        .mockResolvedValueOnce({ ...webRTCConnection(), dataChannel: old.dataChannel })
        // The reconnect's first attempt fails, so it waits before the next one.
        .mockRejectedValueOnce(new Error('signaling failed'))
        // The app's connect() hangs until released.
        .mockImplementationOnce(
          async () =>
            new Promise((resolve) => {
              releaseConnect = () => {
                resolve(webRTCConnection());
              };
            }),
        )
        .mockRejectedValue(new Error('signaling failed'));
      const client = new RobotClient();
      await client.dial({ ...baseDialConfig, noReconnect: false, reconnectMaxAttempts: 5 });

      old.fireClose();
      await vi.waitFor(() => {
        expect(dialWebRTCMock).toHaveBeenCalledTimes(2);
      });
      const connecting = client.connect();
      await vi.waitFor(() => {
        expect(releaseConnect).toBeDefined();
      });
      // Let the reconnect's next attempt start: it waits on the app's connect.
      await new Promise((resolve) => {
        setTimeout(resolve, 1000);
      });
      const dial = client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
        reconnectMaxAttempts: 1,
      });
      releaseConnect!();
      await connecting;
      await expect(dial).rejects.toThrow('Failed to connect via all methods');
      await new Promise((resolve) => {
        setTimeout(resolve, 500);
      });

      // The first dial, the reconnect's failed attempt, the app's connect() and the failed dial.
      // Before, the reconnect's next attempt then dialed the failed dial's target too.
      expect(dialWebRTCMock).toHaveBeenCalledTimes(4);
    });

    it('emits DISCONNECTED once when disconnect() ends a reconnect partway through a connect', async () => {
      const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC);
      dialWebRTCMock.mockReset();
      const old = listeningDataChannel();
      let failAttempt: (() => void) | undefined;
      dialWebRTCMock
        .mockResolvedValueOnce({ ...webRTCConnection(), dataChannel: old.dataChannel })
        .mockImplementationOnce(
          async () =>
            new Promise((_resolve, reject) => {
              failAttempt = () => {
                reject(new Error('signaling failed'));
              };
            }),
        );
      const client = new RobotClient();
      await client.dial({ ...baseDialConfig, noReconnect: false, reconnectMaxAttempts: 5 });
      const disconnected: unknown[] = [];
      client.on(MachineConnectionEvent.DISCONNECTED, (event) => disconnected.push(event));

      old.fireClose();
      await vi.waitFor(() => {
        expect(failAttempt).toBeDefined();
      });
      const disconnecting = client.disconnect();
      failAttempt!();
      await disconnecting;

      // Before, the reconnect's failed attempt emitted DISCONNECTED too.
      expect(disconnected).toHaveLength(1);
    });

    it('stops the heartbeat of a direct dial replaced after its connection check', async () => {
      const dialDirectMock = vi.mocked(rpcModule.dialDirect);
      dialDirectMock.mockReset();
      let releaseCheck: (() => void) | undefined;
      // The connection check waits to be released; later calls (a heartbeat) answer at once.
      const staleTransport = createRouterTransport(({ service }) => {
        service(RobotService, {
          getOperations: async () =>
            releaseCheck
              ? { operations: [] }
              : new Promise((resolve) => {
                  releaseCheck = () => {
                    resolve({ operations: [] });
                  };
                }),
        });
      });
      const getOperations = vi.fn(() => ({ operations: [] }));
      const currentTransport = createRouterTransport(({ service }) => {
        service(RobotService, { getOperations, resourceNames: () => ({ resources: [] }) });
      });
      dialDirectMock.mockResolvedValueOnce(staleTransport).mockResolvedValueOnce(currentTransport);
      const client = new RobotClient();

      const first = client.dial({ host: 'first.local', noReconnect: true });
      await vi.waitFor(() => {
        expect(releaseCheck).toBeDefined();
      });
      const second = client.dial({ host: 'second.local', noReconnect: true });
      vi.useFakeTimers();
      releaseCheck!();
      await Promise.allSettled([first]);
      await expect(second).resolves.toBe(client);
      getOperations.mockClear();
      await vi.advanceTimersByTimeAsync(30_000);

      // One heartbeat, every 10s. Before, the replaced dial's heartbeat ran too.
      expect(getOperations).toHaveBeenCalledTimes(3);

      await client.disconnect();
      getOperations.mockClear();
      await vi.advanceTimersByTimeAsync(30_000);

      // Before, disconnect() left the heartbeat running.
      expect(getOperations).not.toHaveBeenCalled();
    });
  });

  describe('retry logic on error', () => {
    const setupReconnectingEventCapture = (client: RobotClient) => {
      const events: unknown[] = [];
      client.on(MachineConnectionEvent.RECONNECTING, (event) => events.push(event));
      return events;
    };

    const setupReconnectionFailedEventCapture = (client: RobotClient) => {
      const events: unknown[] = [];
      client.on(MachineConnectionEvent.RECONNECTION_FAILED, (event) => events.push(event));
      return events;
    };

    const setupConnectedEventCapture = (client: RobotClient) => {
      const events: unknown[] = [];
      client.on(MachineConnectionEvent.CONNECTED, (event) => events.push(event));
      return events;
    };

    describe('dial() - non-retryable errors', () => {
      it.each([
        { error: errors.createCanceledError(), description: 'Canceled' },
        {
          error: errors.createInvalidArgumentError(),
          description: 'InvalidArgument',
        },
        { error: errors.createNotFoundError(), description: 'NotFound' },
        {
          error: errors.createAlreadyExistsError(),
          description: 'AlreadyExists',
        },
        {
          error: errors.createPermissionDeniedError(),
          description: 'PermissionDenied',
        },
        {
          error: errors.createFailedPreconditionError(),
          description: 'FailedPrecondition',
        },
        { error: errors.createOutOfRangeError(), description: 'OutOfRange' },
        {
          error: errors.createUnimplementedError(),
          description: 'Unimplemented',
        },
        {
          error: errors.createUnauthenticatedError(),
          description: 'Unauthenticated',
        },
        {
          error: errors.createConfigurationError(),
          description: 'configuration error',
        },
        {
          error: errors.createCannotDialError(),
          description: 'cannot dial error',
        },
      ])('should not retry on $description', async ({ error }) => {
        // Arrange
        vi.useFakeTimers();
        const client = new RobotClient();

        const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC).mockRejectedValue(error);

        // Mock dialDirect to also fail immediately to prevent fallback from starting heartbeat
        vi.mocked(rpcModule.dialDirect).mockRejectedValue(error);

        // Act
        const dialPromise = client.dial({
          ...baseDialConfig,
          noReconnect: true,
        });

        // Assert
        await expect(dialPromise).rejects.toThrow();
        expect(dialWebRTCMock).toHaveBeenCalledTimes(1);
      });
    });

    describe('dial() - retryable errors', () => {
      it.each([
        { error: errors.createUnavailableError(), description: 'Unavailable' },
        {
          error: errors.createDeadlineExceededError(),
          description: 'DeadlineExceeded',
        },
        { error: errors.createAbortedError(), description: 'Aborted' },
        { error: errors.createInternalError(), description: 'Internal' },
        { error: errors.createUnknownError(), description: 'Unknown' },
        { error: errors.createNetworkError(), description: 'network error' },
        { error: errors.createTimeoutError(), description: 'timeout error' },
      ])('should retry on $description up to max attempts', async ({ error }) => {
        // Arrange
        vi.useFakeTimers();
        const client = new RobotClient();
        const maxAttempts = 3;

        const dialWebRTCMock = vi.mocked(rpcModule.dialWebRTC).mockRejectedValue(error);

        // Act
        const dialPromise = client.dial({
          ...baseDialConfig,
          noReconnect: false,
          reconnectMaxAttempts: maxAttempts,
        });

        // Ensure promise rejection is handled to prevent unhandled rejections
        // The backOff library creates internal promises that reject asynchronously
        dialPromise.catch(() => {
          // Expected rejection - handled to prevent unhandled rejection warnings
        });

        // Run timers to allow backOff to complete
        await vi.runAllTimersAsync();

        // Assert - await the rejection to ensure it's handled
        await expect(dialPromise).rejects.toThrow();
        expect(dialWebRTCMock).toHaveBeenCalledTimes(maxAttempts);
      });

      it('should succeed on retry after transient error', async () => {
        // Arrange
        vi.useFakeTimers();
        const client = new RobotClient();

        const dialWebRTCMock = vi
          .mocked(rpcModule.dialWebRTC)
          .mockRejectedValueOnce(errors.createUnavailableError())
          .mockRejectedValueOnce(errors.createUnavailableError())
          .mockResolvedValueOnce({
            transport: createMockRobotServiceTransport(),
            peerConnection: createMockPeerConnection(),
            dataChannel: createMockDataChannel(),
          });

        // Act
        const dialPromise = client.dial({
          ...baseDialConfig,
          noReconnect: false,
          reconnectMaxAttempts: TEST_MAX_RETRY_ATTEMPTS,
        });

        await vi.runAllTimersAsync();

        // Assert
        await expect(dialPromise).resolves.toBeDefined();
        expect(dialWebRTCMock).toHaveBeenCalledTimes(3);
      });
    });

    describe('reconnection - non-retryable errors', () => {
      it.each([
        { error: errors.createCanceledError(), description: 'Canceled' },
        {
          error: errors.createInvalidArgumentError(),
          description: 'InvalidArgument',
        },
        { error: errors.createNotFoundError(), description: 'NotFound' },
        {
          error: errors.createAlreadyExistsError(),
          description: 'AlreadyExists',
        },
        {
          error: errors.createPermissionDeniedError(),
          description: 'PermissionDenied',
        },
        {
          error: errors.createFailedPreconditionError(),
          description: 'FailedPrecondition',
        },
        { error: errors.createOutOfRangeError(), description: 'OutOfRange' },
        {
          error: errors.createUnimplementedError(),
          description: 'Unimplemented',
        },
        {
          error: errors.createUnauthenticatedError(),
          description: 'Unauthenticated',
        },
        {
          error: errors.createConfigurationError(),
          description: 'configuration error',
        },
      ])('should not retry reconnection on $description', async ({ error }) => {
        // Arrange
        vi.useFakeTimers();
        let closeHandler: ((event: Event) => void) | undefined;

        const dcAddEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>(
          (event: string, handler: (event: unknown) => void) => {
            if (event === 'close') {
              closeHandler = handler;
            }
          },
        );

        const dataChannel = createMockDataChannel(vi.fn(), dcAddEventListener, vi.fn(), 'open');

        const dialWebRTCMock = vi
          .mocked(rpcModule.dialWebRTC)
          .mockResolvedValueOnce({
            transport: createMockRobotServiceTransport(),
            peerConnection: createMockPeerConnection(),
            dataChannel,
          })
          .mockRejectedValue(error);

        const client = new RobotClient();

        await client.dial({
          ...baseDialConfig,
          noReconnect: false,
          reconnectMaxAttempts: TEST_MAX_RETRY_ATTEMPTS,
        });

        // Reset mock call count after initial connection
        dialWebRTCMock.mockClear();

        const reconnectingEvents = setupReconnectingEventCapture(client);
        const reconnectionFailedEvents = setupReconnectionFailedEventCapture(client);

        // Act - trigger disconnect through data channel close event
        expect(closeHandler).toBeDefined();
        closeHandler!(new Event('close'));

        // Wait for backoff attempts to complete
        await vi.runAllTimersAsync();
        await vi.runOnlyPendingTimersAsync();

        // Assert
        expect(dialWebRTCMock).toHaveBeenCalledTimes(1);
        expect(reconnectingEvents).toHaveLength(1);
        expect(reconnectionFailedEvents).toHaveLength(1);
      });

      it('should retry non-retryable errors while shouldRetryOnError returns true', async () => {
        // Arrange
        vi.useFakeTimers();
        let closeHandler: ((event: Event) => void) | undefined;
        const shouldRetry = true;

        const dcAddEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>(
          (event: string, handler: (event: unknown) => void) => {
            if (event === 'close') {
              closeHandler = handler;
            }
          },
        );

        const dataChannel = createMockDataChannel(vi.fn(), dcAddEventListener, vi.fn(), 'open');

        const dialWebRTCMock = vi
          .mocked(rpcModule.dialWebRTC)
          .mockResolvedValueOnce({
            transport: createMockRobotServiceTransport(),
            peerConnection: createMockPeerConnection(),
            dataChannel,
          })
          .mockRejectedValue(errors.createNotFoundError());

        const client = new RobotClient();

        await client.dial({
          ...baseDialConfig,
          noReconnect: false,
          reconnectMaxAttempts: 3,
          shouldRetryOnError: () => shouldRetry,
        });

        // Reset mock call count after initial connection
        dialWebRTCMock.mockClear();

        // Act - trigger disconnect through data channel close event
        expect(closeHandler).toBeDefined();
        closeHandler!(new Event('close'));

        // Wait for backoff attempts to complete
        await vi.runAllTimersAsync();
        await vi.runOnlyPendingTimersAsync();

        // Assert - should retry all 3 attempts despite NotFound being non-retryable
        expect(dialWebRTCMock).toHaveBeenCalledTimes(3);
      });

      it('should not retry non-retryable errors when shouldRetryOnError returns false', async () => {
        // Arrange
        vi.useFakeTimers();
        let closeHandler: ((event: Event) => void) | undefined;
        const shouldRetry = false;

        const dcAddEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>(
          (event: string, handler: (event: unknown) => void) => {
            if (event === 'close') {
              closeHandler = handler;
            }
          },
        );

        const dataChannel = createMockDataChannel(vi.fn(), dcAddEventListener, vi.fn(), 'open');

        const dialWebRTCMock = vi
          .mocked(rpcModule.dialWebRTC)
          .mockResolvedValueOnce({
            transport: createMockRobotServiceTransport(),
            peerConnection: createMockPeerConnection(),
            dataChannel,
          })
          .mockRejectedValue(errors.createNotFoundError());

        const client = new RobotClient();

        await client.dial({
          ...baseDialConfig,
          noReconnect: false,
          reconnectMaxAttempts: 3,
          shouldRetryOnError: () => shouldRetry,
        });

        // Reset mock call count after initial connection
        dialWebRTCMock.mockClear();

        // Act
        expect(closeHandler).toBeDefined();
        closeHandler!(new Event('close'));

        await vi.runAllTimersAsync();
        await vi.runOnlyPendingTimersAsync();

        // Assert - should stop after 1 attempt, same as no callback
        expect(dialWebRTCMock).toHaveBeenCalledTimes(1);
      });
    });

    describe('reconnection - retryable errors', () => {
      it.each([
        { error: errors.createUnavailableError(), description: 'Unavailable' },
        {
          error: errors.createDeadlineExceededError(),
          description: 'DeadlineExceeded',
        },
        { error: errors.createAbortedError(), description: 'Aborted' },
        { error: errors.createInternalError(), description: 'Internal' },
        { error: errors.createUnknownError(), description: 'Unknown' },
      ])('should retry reconnection on $description error', async ({ error }) => {
        // Arrange
        vi.useFakeTimers();
        let closeHandler: ((event: Event) => void) | undefined;

        const dcAddEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>(
          (event: string, handler: (event: unknown) => void) => {
            if (event === 'close') {
              closeHandler = handler;
            }
          },
        );

        const dataChannel = createMockDataChannel(vi.fn(), dcAddEventListener, vi.fn(), 'open');

        const dialWebRTCMock = vi
          .mocked(rpcModule.dialWebRTC)
          .mockResolvedValueOnce({
            transport: createMockRobotServiceTransport(),
            peerConnection: createMockPeerConnection(),
            dataChannel,
          })
          .mockRejectedValue(error);

        const client = new RobotClient();

        await client.dial({
          ...baseDialConfig,
          noReconnect: false,
          reconnectMaxAttempts: 3,
        });

        // Reset mock call count after initial connection
        dialWebRTCMock.mockClear();

        const reconnectingEvents = setupReconnectingEventCapture(client);
        const reconnectionFailedEvents = setupReconnectionFailedEventCapture(client);

        // Act
        expect(closeHandler).toBeDefined();
        closeHandler!(new Event('close'));

        // Wait for backoff attempts to complete
        await vi.runAllTimersAsync();
        await vi.runOnlyPendingTimersAsync();

        // Assert
        expect(dialWebRTCMock).toHaveBeenCalledTimes(3);
        expect(reconnectingEvents).toHaveLength(1);
        expect(reconnectionFailedEvents).toHaveLength(1);
      });

      it('should succeed on reconnection retry after transient error', async () => {
        // Arrange
        vi.useFakeTimers();
        let closeHandler: ((event: Event) => void) | undefined;

        const dcAddEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>(
          (event: string, handler: (event: unknown) => void) => {
            if (event === 'close') {
              closeHandler = handler;
            }
          },
        );

        const dataChannel = createMockDataChannel(vi.fn(), dcAddEventListener, vi.fn(), 'open');

        const dialWebRTCMock = vi
          .mocked(rpcModule.dialWebRTC)
          .mockResolvedValueOnce({
            transport: createMockRobotServiceTransport(),
            peerConnection: createMockPeerConnection(),
            dataChannel,
          })
          .mockRejectedValueOnce(errors.createUnavailableError())
          .mockRejectedValueOnce(errors.createUnavailableError())
          .mockRejectedValueOnce(errors.createUnavailableError())
          .mockResolvedValueOnce({
            transport: createMockRobotServiceTransport(),
            peerConnection: createMockPeerConnection(),
            dataChannel,
          });

        const client = new RobotClient();

        await client.dial({
          ...baseDialConfig,
          noReconnect: false,
          reconnectMaxAttempts: 10,
        });

        // Reset mock call count after initial connection
        dialWebRTCMock.mockClear();

        const reconnectingEvents = setupReconnectingEventCapture(client);
        const reconnectionFailedEvents = setupReconnectionFailedEventCapture(client);
        const connectedEvents = setupConnectedEventCapture(client);

        // Act
        expect(closeHandler).toBeDefined();
        closeHandler!(new Event('close'));

        // Wait for reconnection to succeed
        await vi.runAllTimersAsync();
        await vi.runOnlyPendingTimersAsync();

        // Assert
        expect(dialWebRTCMock).toHaveBeenCalledTimes(4);
        expect(reconnectingEvents).toHaveLength(1);
        expect(connectedEvents).toHaveLength(1);
        expect(reconnectionFailedEvents).toHaveLength(0);
      });
    });

    describe('WebRTC to gRPC fallback', () => {
      it('should not retry gRPC on non-retryable error after WebRTC fails', async () => {
        // Arrange
        vi.useFakeTimers();
        const client = new RobotClient();

        const dialWebRTCMock = vi
          .mocked(rpcModule.dialWebRTC)
          .mockRejectedValue(errors.createUnavailableError());

        const dialDirectMock = vi
          .mocked(rpcModule.dialDirect)
          .mockRejectedValue(errors.createPermissionDeniedError());

        // Act
        const dialPromise = client.dial({
          host: 'test.local',
          signalingAddress: TEST_SIGNALING_ADDRESS,
          noReconnect: false,
          reconnectMaxAttempts: TEST_MAX_RETRY_ATTEMPTS,
        });

        // Ensure promise rejection is handled to prevent unhandled rejections
        // The backOff library creates internal promises that reject asynchronously
        dialPromise.catch(() => {
          // Expected rejection - handled to prevent unhandled rejection warnings
        });

        // Run timers to allow backOff to complete
        await vi.runAllTimersAsync();

        // Assert - await the rejection to ensure it's handled
        await expect(dialPromise).rejects.toThrow();
        expect(dialWebRTCMock).toHaveBeenCalledTimes(TEST_MAX_RETRY_ATTEMPTS);
        expect(dialDirectMock).toHaveBeenCalledTimes(1);
      });

      it('should retry both WebRTC and gRPC on retryable errors', async () => {
        // Arrange
        vi.useFakeTimers();
        const client = new RobotClient();
        const maxAttempts = 3;

        const dialWebRTCMock = vi
          .mocked(rpcModule.dialWebRTC)
          .mockRejectedValue(errors.createUnavailableError());

        const dialDirectMock = vi
          .mocked(rpcModule.dialDirect)
          .mockRejectedValue(errors.createUnavailableError());

        // Act
        const dialPromise = client.dial({
          host: 'test.local',
          signalingAddress: TEST_SIGNALING_ADDRESS,
          noReconnect: false,
          reconnectMaxAttempts: maxAttempts,
        });

        // Ensure promise rejection is handled to prevent unhandled rejections
        // The backOff library creates internal promises that reject asynchronously
        dialPromise.catch(() => {
          // Expected rejection - handled to prevent unhandled rejection warnings
        });

        // Run timers to allow backOff to complete
        await vi.runAllTimersAsync();

        // Assert - await the rejection to ensure it's handled
        await expect(dialPromise).rejects.toThrow();
        expect(dialWebRTCMock).toHaveBeenCalledTimes(maxAttempts);
        expect(dialDirectMock).toHaveBeenCalledTimes(maxAttempts);
      });
    });
  });

  describe('channel closed', () => {
    const setupClosableConnection = () => {
      const pcAddEventListener = vi.fn<(type: string, handler: (event: unknown) => void) => void>();
      const peerConnection = createMockPeerConnection(vi.fn(), pcAddEventListener);
      let closeChannel: ((reason: Error) => void) | undefined;
      const closed = new Promise<Error>((resolve) => {
        closeChannel = resolve;
      });

      return {
        connection: {
          transport: createMockRobotServiceTransport(),
          peerConnection,
          dataChannel: createMockDataChannel(),
          whenClosed: closed,
        },
        closeChannel: (): void => {
          closeChannel!(new rpcModule.ConnectionClosedError('data channel closed'));
        },
        fireIceState: (state: RTCIceConnectionState): void => {
          (peerConnection as unknown as { iceConnectionState: string }).iceConnectionState = state;
          for (const [type, handler] of pcAddEventListener.mock.calls) {
            if (type === 'iceconnectionstatechange') {
              handler({});
            }
          }
        },
      };
    };

    const captureEvents = (client: RobotClient, eventType: MachineConnectionEvent) => {
      const events: unknown[] = [];
      client.on(eventType, (event) => events.push(event));
      return events;
    };

    it('reconnects when the channel closes without a peer connection or data channel event', async () => {
      vi.useFakeTimers();
      const first = setupClosableConnection();
      const second = setupClosableConnection();
      vi.mocked(rpcModule.dialWebRTC)
        .mockReset()
        .mockResolvedValueOnce(first.connection)
        .mockResolvedValueOnce(second.connection);
      const client = new RobotClient();
      const reconnecting = captureEvents(client, MachineConnectionEvent.RECONNECTING);
      await client.dial(baseDialConfig);

      first.closeChannel();
      await vi.advanceTimersByTimeAsync(TEST_TIMER_ADVANCE_MS);

      expect(client.peerConnection).toBe(second.connection.peerConnection);
      expect(reconnecting).toHaveLength(1);
      expect(rpcModule.dialWebRTC).toHaveBeenCalledTimes(2);
    });

    it('reports the reason the channel closed with DISCONNECTED', async () => {
      const closable = setupClosableConnection();
      vi.mocked(rpcModule.dialWebRTC).mockReset().mockResolvedValueOnce(closable.connection);
      const client = new RobotClient();
      const disconnected = captureEvents(client, MachineConnectionEvent.DISCONNECTED);
      await client.dial({ ...baseDialConfig, noReconnect: true });

      closable.closeChannel();
      const reason = await closable.connection.whenClosed;

      expect(disconnected).toEqual([{ error: reason }]);
    });

    it('reports DISCONNECTED once when the ICE state and the channel both report the loss', async () => {
      const closable = setupClosableConnection();
      vi.mocked(rpcModule.dialWebRTC).mockReset().mockResolvedValueOnce(closable.connection);
      const client = new RobotClient();
      const disconnected = captureEvents(client, MachineConnectionEvent.DISCONNECTED);
      await client.dial({ ...baseDialConfig, noReconnect: true });

      closable.fireIceState('closed');
      closable.closeChannel();
      await closable.connection.whenClosed;

      expect(disconnected).toHaveLength(1);
    });

    it('reports nothing more when the channel closes after disconnect()', async () => {
      const closable = setupClosableConnection();
      vi.mocked(rpcModule.dialWebRTC).mockReset().mockResolvedValueOnce(closable.connection);
      const client = new RobotClient();
      const disconnected = captureEvents(client, MachineConnectionEvent.DISCONNECTED);
      await client.dial(baseDialConfig);

      await client.disconnect();
      closable.closeChannel();
      await closable.connection.whenClosed;

      expect(disconnected).toHaveLength(1);
      expect(rpcModule.dialWebRTC).toHaveBeenCalledTimes(1);
    });

    it('ignores a replaced connection whose channel closes later', async () => {
      const first = setupClosableConnection();
      const second = setupClosableConnection();
      vi.mocked(rpcModule.dialWebRTC)
        .mockReset()
        .mockResolvedValueOnce(first.connection)
        .mockResolvedValueOnce(second.connection);
      const client = new RobotClient();
      const reconnecting = captureEvents(client, MachineConnectionEvent.RECONNECTING);
      const disconnected = captureEvents(client, MachineConnectionEvent.DISCONNECTED);
      await client.dial(baseDialConfig);
      await client.connect();

      first.closeChannel();
      await first.connection.whenClosed;

      expect(reconnecting).toHaveLength(0);
      expect(disconnected).toHaveLength(0);
      expect(client.peerConnection).toBe(second.connection.peerConnection);
    });
  });

  describe('debug logging', () => {
    afterEach(() => {
      setDebugLogWriter(undefined);
    });

    it('logs dial_started when a connection attempt begins', async () => {
      // Arrange
      const writer = vi.fn<(entry: DebugLogEntry) => void>();
      setDebugLogWriter(writer);
      const client = setupClientMocks();

      // Act
      await client.dial({ ...baseDialConfig, noReconnect: true });

      // Assert
      const startedEntries = writer.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.event === 'dial_started');
      expect(startedEntries.length).toBeGreaterThanOrEqual(1);
      const entry = startedEntries[0]!;
      expect(entry.connectionId).toBeDefined();
      expect(entry.host).toBeDefined();
      expect(entry.method).toBeDefined();
    });

    it('logs dial_success after a successful connection', async () => {
      // Arrange
      const writer = vi.fn<(entry: DebugLogEntry) => void>();
      setDebugLogWriter(writer);
      const client = setupClientMocks();

      // Act
      await client.dial({ ...baseDialConfig, noReconnect: true });

      // Assert
      const successEntries = writer.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.event === 'dial_success');
      expect(successEntries).toHaveLength(1);
      expect(successEntries[0]!.connectionId).toBeDefined();
    });

    it('dial_started and dial_success share the same connectionId', async () => {
      // Arrange
      const writer = vi.fn<(entry: DebugLogEntry) => void>();
      setDebugLogWriter(writer);
      const client = setupClientMocks();

      // Act
      await client.dial({ ...baseDialConfig, noReconnect: true });

      // Assert
      const entries = writer.mock.calls.map(([entry]) => entry);
      const startedId = entries.find((entry) => entry.event === 'dial_started')?.connectionId;
      const successId = entries.find((entry) => entry.event === 'dial_success')?.connectionId;
      expect(startedId).toBeDefined();
      expect(startedId).toBe(successId);
    });

    it('logs dial_failed when a connection attempt fails', async () => {
      // Arrange
      const writer = vi.fn<(entry: DebugLogEntry) => void>();
      setDebugLogWriter(writer);
      const client = new RobotClient();
      vi.mocked(rpcModule.dialWebRTC).mockRejectedValue(new Error('WebRTC failed'));

      // Act — baseDialConfig uses TEST_HOST (non-local), so gRPC fallback also fails
      try {
        await client.dial({ ...baseDialConfig, noReconnect: true });
      } catch {
        // Expected to throw
      }

      // Assert
      const failedEntries = writer.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.event === 'dial_failed');
      expect(failedEntries.length).toBeGreaterThanOrEqual(1);
      expect(failedEntries[0]!.error).toBeDefined();
      expect(failedEntries[0]!.connectionId).toBeDefined();
    });

    it('logs client_closed when disconnect is called', async () => {
      // Arrange
      const writer = vi.fn<(entry: DebugLogEntry) => void>();
      setDebugLogWriter(writer);
      const client = setupClientMocks();
      await client.dial({ ...baseDialConfig, noReconnect: true });

      // Act
      await client.disconnect();

      // Assert
      const closedEntries = writer.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.event === 'client_closed');
      expect(closedEntries).toHaveLength(1);
    });

    it('logs client_closed with the connectionId from the prior connection', async () => {
      // Arrange
      const writer = vi.fn<(entry: DebugLogEntry) => void>();
      setDebugLogWriter(writer);
      const client = setupClientMocks();
      await client.dial({ ...baseDialConfig, noReconnect: true });

      // Act
      await client.disconnect();

      // Assert
      const entries = writer.mock.calls.map(([entry]) => entry);
      const successId = entries.find((entry) => entry.event === 'dial_success')?.connectionId;
      const closedId = entries.find((entry) => entry.event === 'client_closed')?.connectionId;
      expect(successId).toBeDefined();
      expect(closedId).toBe(successId);
    });

    it('logs client_closed with undefined connectionId when disconnecting before any connection', async () => {
      // Arrange
      const writer = vi.fn<(entry: DebugLogEntry) => void>();
      setDebugLogWriter(writer);
      const client = new RobotClient();

      // Act
      await client.disconnect();

      // Assert
      const closedEntries = writer.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.event === 'client_closed');
      expect(closedEntries).toHaveLength(1);
      expect(closedEntries[0]!.connectionId).toBeUndefined();
    });

    it('logs ice_disconnected when the ICE connection enters the disconnected state', async () => {
      // Arrange
      const writer = vi.fn<(entry: DebugLogEntry) => void>();
      setDebugLogWriter(writer);
      const mocks = setupEventListenerMocks();
      await mocks.client.dial({ ...baseDialConfig, noReconnect: true });

      const iceHandler = mocks.pcAddEventListener.mock.calls.find(
        ([event]) => event === 'iceconnectionstatechange',
      )?.[1] as (() => void) | undefined;
      expect(iceHandler).toBeDefined();

      // Act — simulate the ICE state moving to 'disconnected'
      (mocks.peerConnection as unknown as Record<string, unknown>).iceConnectionState =
        'disconnected';
      iceHandler!();

      // Assert
      const disconnectedEntries = writer.mock.calls
        .map(([entry]) => entry)
        .filter((entry) => entry.event === 'ice_disconnected');
      expect(disconnectedEntries).toHaveLength(1);
      expect(disconnectedEntries[0]!.connectionId).toBeDefined();
    });
  });

  describe('access token provider', () => {
    const createProvider = () => {
      let count = 0;
      return {
        type: 'access-token-provider' as const,
        getAccessToken: vi.fn((): string | Promise<string> => {
          count += 1;
          return `token-${count}`;
        }),
      };
    };

    it('asks the provider for a fresh signaling token on every WebRTC dial', async () => {
      const client = setupClientMocks();
      const provider = createProvider();

      await client.dial({ ...baseDialConfig, credentials: provider });
      await client.connect();

      const calls = vi.mocked(rpcModule.dialWebRTC).mock.calls;
      expect(calls.at(-2)?.[2]?.accessToken).toBe('token-1');
      expect(calls.at(-1)?.[2]?.accessToken).toBe('token-2');
    });

    it('saves the new creds even when their token lookup fails', async () => {
      const client = setupClientMocks();
      await client.dial({ ...baseDialConfig, credentials: createProvider() });

      const next = createProvider();
      next.getAccessToken
        .mockImplementationOnce(() => {
          throw new Error('offline');
        })
        .mockReturnValueOnce('next-token');
      await expect(client.connect({ creds: next })).rejects.toMatchObject({ code: Code.Unknown });

      // A reconnect calls connect() with no options; it must use the creds that were just tried.
      await client.connect();
      expect(next.getAccessToken).toHaveBeenCalledTimes(2);
      expect(vi.mocked(rpcModule.dialWebRTC).mock.calls.at(-1)?.[2]?.accessToken).toBe(
        'next-token',
      );
    });

    it('times out a hung provider on a connect() with no options', async () => {
      vi.useFakeTimers();
      try {
        const client = setupClientMocks();
        const provider = createProvider();
        await client.dial({ ...baseDialConfig, credentials: provider });

        // A reconnect calls connect() with no dialTimeoutMs; the lookup must still be bounded.
        provider.getAccessToken.mockImplementation(
          async () =>
            new Promise<string>(() => {
              // never settles
            }),
        );
        const outcome = client.connect().then(
          () => undefined,
          (error: unknown) => error,
        );
        await vi.advanceTimersByTimeAsync(DIAL_TIMEOUT);
        await expect(outcome).resolves.toMatchObject({ code: Code.DeadlineExceeded });
      } finally {
        vi.useRealTimers();
      }
    });

    const dialAndDropWithProvider = async (provider: ReturnType<typeof createProvider>) => {
      vi.useFakeTimers();
      let closeHandler: ((event: Event) => void) | undefined;
      const dataChannel = createMockDataChannel(
        vi.fn(),
        vi.fn((event: string, handler: (event: unknown) => void) => {
          if (event === 'close') {
            closeHandler = handler;
          }
        }),
        vi.fn(),
        'open',
      );
      vi.mocked(rpcModule.dialWebRTC).mockResolvedValue({
        transport: createMockRobotServiceTransport(),
        peerConnection: createMockPeerConnection(),
        dataChannel,
      });

      const client = new RobotClient();
      await client.dial({
        ...baseDialConfig,
        credentials: provider,
        noReconnect: false,
        reconnectMaxAttempts: 3,
      });
      vi.mocked(rpcModule.dialWebRTC).mockClear();

      const failed: unknown[] = [];
      client.on(MachineConnectionEvent.RECONNECTION_FAILED, (event) => failed.push(event));

      expect(closeHandler).toBeDefined();
      closeHandler!(new Event('close'));
      await vi.runAllTimersAsync();

      return { failed };
    };

    it('keeps reconnecting when the provider throws a plain error', async () => {
      const provider = createProvider();
      provider.getAccessToken.mockReturnValueOnce('initial-token').mockImplementationOnce(() => {
        throw new TypeError('Failed to fetch');
      });

      const { failed } = await dialAndDropWithProvider(provider);

      // First attempt's lookup failed; the retry got a token and dialed.
      expect(vi.mocked(rpcModule.dialWebRTC)).toHaveBeenCalledTimes(1);
      expect(failed).toHaveLength(0);
    });

    it("keeps reconnecting when the provider's own refresh was aborted", async () => {
      const provider = createProvider();
      provider.getAccessToken.mockReturnValueOnce('initial-token').mockImplementationOnce(() => {
        throw new DOMException('The operation was aborted.', 'AbortError');
      });

      const { failed } = await dialAndDropWithProvider(provider);

      expect(vi.mocked(rpcModule.dialWebRTC)).toHaveBeenCalledTimes(1);
      expect(failed).toHaveLength(0);
    });

    it('keeps reconnecting when a plain provider error mentions "invalid"', async () => {
      const provider = createProvider();
      provider.getAccessToken.mockReturnValueOnce('initial-token').mockImplementationOnce(() => {
        throw new Error('invalid_grant');
      });

      const { failed } = await dialAndDropWithProvider(provider);

      expect(vi.mocked(rpcModule.dialWebRTC)).toHaveBeenCalledTimes(1);
      expect(failed).toHaveLength(0);
    });

    it('applies the usual retry checks to a ConnectError the provider throws', async () => {
      const provider = createProvider();
      provider.getAccessToken.mockReturnValueOnce('initial-token').mockImplementation(() => {
        throw new ConnectError('invalid client configuration', Code.Unknown);
      });

      const { failed } = await dialAndDropWithProvider(provider);

      expect(vi.mocked(rpcModule.dialWebRTC)).not.toHaveBeenCalled();
      expect(provider.getAccessToken).toHaveBeenCalledTimes(2);
      expect(failed).toHaveLength(1);
    });

    it('stops reconnecting when the provider throws an Unauthenticated ConnectError', async () => {
      const provider = createProvider();
      provider.getAccessToken.mockReturnValueOnce('initial-token').mockImplementation(() => {
        throw new ConnectError('session ended', Code.Unauthenticated);
      });

      const { failed } = await dialAndDropWithProvider(provider);

      expect(vi.mocked(rpcModule.dialWebRTC)).not.toHaveBeenCalled();
      expect(provider.getAccessToken).toHaveBeenCalledTimes(2);
      expect(failed).toHaveLength(1);
    });

    it('gives signaling only the dial time the token lookup left', async () => {
      vi.useFakeTimers();
      const client = setupClientMocks();
      const provider = createProvider();
      provider.getAccessToken.mockImplementation(
        async () =>
          new Promise<string>((resolve) => {
            setTimeout(() => {
              resolve('slow-token');
            }, 300);
          }),
      );

      const dialing = client.dial({
        ...baseDialConfig,
        credentials: provider,
        noReconnect: true,
        dialTimeoutMs: TEST_DIAL_TIMEOUT_MS,
      });
      await vi.advanceTimersByTimeAsync(300);
      await dialing;

      const opts = vi.mocked(rpcModule.dialWebRTC).mock.calls.at(-1)?.[2];
      expect(opts?.accessToken).toBe('slow-token');
      expect(opts?.dialTimeoutMs).toBe(TEST_DIAL_TIMEOUT_MS - 300);
    });

    it('keeps a disabled dial timeout disabled after the token lookup', async () => {
      const client = setupClientMocks();

      await client.dial({
        ...baseDialConfig,
        credentials: createProvider(),
        noReconnect: true,
        dialTimeoutMs: 0,
      });

      expect(vi.mocked(rpcModule.dialWebRTC).mock.calls.at(-1)?.[2]?.dialTimeoutMs).toBe(0);
    });

    it('dials only the replacing target when a dial supersedes the token lookup', async () => {
      const client = setupClientMocks();
      vi.mocked(rpcModule.dialWebRTC).mockClear();
      let releaseToken: ((token: string) => void) | undefined;
      const slowProvider = {
        type: 'access-token-provider' as const,
        getAccessToken: async () =>
          new Promise<string>((resolve) => {
            releaseToken = resolve;
          }),
      };
      const secondProvider = createProvider();

      const first = client.dial({
        host: 'first.viam.cloud',
        signalingAddress: 'https://first-signaling.viam.com',
        credentials: slowProvider,
        noReconnect: true,
      });
      await vi.waitFor(() => {
        expect(releaseToken).toBeDefined();
      });

      // Overwrites the client's host fields while the first connect awaits its token.
      const second = client.dial({
        host: 'second.viam.cloud',
        signalingAddress: 'https://second-signaling.viam.com',
        credentials: secondProvider,
        noReconnect: true,
      });
      releaseToken!('first-token');
      await expect(first).resolves.toBe(client);
      await expect(second).resolves.toBe(client);

      // The first dial stopped after its lookup; only the second target was dialed.
      const calls = vi.mocked(rpcModule.dialWebRTC).mock.calls;
      expect(calls).toHaveLength(1);
      expect(calls[0]?.[0]).toBe('https://second-signaling.viam.com');
      expect(calls[0]?.[1]).toBe('second.viam.cloud');
      expect(calls[0]?.[2]?.accessToken).toBe('token-1');

      // A reconnect uses the second dial's creds.
      await client.connect();
      expect(calls.at(-1)?.[1]).toBe('second.viam.cloud');
      expect(calls.at(-1)?.[2]?.accessToken).toBe('token-2');
    });

    it('asks the provider for no token before a direct gRPC dial', async () => {
      vi.mocked(rpcModule.dialDirect).mockResolvedValue(createMockRobotServiceTransport());
      const client = new RobotClient();
      const provider = createProvider();

      await client.dial({ host: TEST_LOCAL_HOST, noReconnect: true, credentials: provider });

      // No lookup before the dial whose token is thrown away: the first call is the connection check's.
      const [dialOrder] = vi.mocked(rpcModule.dialDirect).mock.invocationCallOrder;
      const [firstLookupOrder] = provider.getAccessToken.mock.invocationCallOrder;
      expect(firstLookupOrder).toBeGreaterThan(dialOrder!);
      await client.disconnect();
    });

    it('times out a hung provider on a direct gRPC dial', async () => {
      vi.useFakeTimers();
      try {
        vi.mocked(rpcModule.dialDirect).mockResolvedValue(createMockRobotServiceTransport());
        const client = new RobotClient();
        const provider = createProvider();
        provider.getAccessToken.mockImplementation(
          async () =>
            new Promise<string>(() => {
              // never settles
            }),
        );

        const outcome = client
          .dial({
            host: TEST_LOCAL_HOST,
            noReconnect: true,
            credentials: provider,
            dialTimeoutMs: TEST_DIAL_TIMEOUT_MS,
          })
          .then(
            () => undefined,
            (error: unknown) => error,
          );
        await vi.advanceTimersByTimeAsync(TEST_DIAL_TIMEOUT_MS);

        const error = await outcome;
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).cause).toEqual([
          expect.objectContaining({ code: Code.DeadlineExceeded }),
        ]);
        // The connection check's token lookup is what timed out.
        expect(vi.mocked(rpcModule.dialDirect)).toHaveBeenCalledOnce();
      } finally {
        vi.useRealTimers();
      }
    });

    it("drops a caller's authorization header so the provider's token wins", async () => {
      vi.mocked(rpcModule.dialDirect).mockResolvedValue(createMockRobotServiceTransport());
      const client = new RobotClient();

      await client.dial({
        host: TEST_LOCAL_HOST,
        noReconnect: true,
        credentials: createProvider(),
        extraHeaders: { authorization: 'Bearer stale', 'x-extra': 'kept' },
      });

      // A direct transport applies extraHeaders after per-call headers, so this one would win.
      const headers = new Headers(
        vi.mocked(rpcModule.dialDirect).mock.calls.at(-1)?.[1]?.extraHeaders,
      );
      expect(headers.get('authorization')).toBeNull();
      expect(headers.get('x-extra')).toBe('kept');
      await client.disconnect();
    });

    it('sends a fresh token on every call of a direct gRPC connection', async () => {
      const seen: (string | null)[] = [];
      vi.mocked(rpcModule.dialDirect).mockResolvedValue(
        createRouterTransport(({ service }) => {
          service(RobotService, {
            getOperations: () => ({ operations: [] }),
            resourceNames: (_request, context) => {
              seen.push(context.requestHeader.get('authorization'));
              return { resources: [] };
            },
          });
        }),
      );
      const client = new RobotClient();
      const provider = createProvider();

      await client.dial({
        host: TEST_LOCAL_HOST,
        noReconnect: true,
        disableSessions: true,
        credentials: provider,
      });
      await client.resourceNames();
      await client.resourceNames();

      // The dial itself must not bake a fixed token into the transport.
      expect(vi.mocked(rpcModule.dialDirect).mock.calls.at(-1)?.[1]?.accessToken).toBeUndefined();
      expect(seen).toHaveLength(2);
      expect(seen[0]).toMatch(/^Bearer token-\d+$/u);
      expect(seen[1]).toMatch(/^Bearer token-\d+$/u);
      expect(seen[1]).not.toBe(seen[0]);
      await client.disconnect();
    });
  });

  describe('isConnected', () => {
    it('is false before any dial', () => {
      expect(new RobotClient().isConnected()).toBe(false);
    });

    it('is true after a direct gRPC dial and false after disconnect()', async () => {
      vi.mocked(rpcModule.dialDirect).mockResolvedValue(createMockRobotServiceTransport());
      const client = new RobotClient();

      await client.dial({ host: TEST_LOCAL_HOST, noReconnect: true });
      expect(client.isConnected()).toBe(true);

      await client.disconnect();
      expect(client.isConnected()).toBe(false);
    });

    it('is false once the heartbeat of a direct gRPC connection fails', async () => {
      vi.useFakeTimers();
      const getOperations = vi
        .fn<() => object>()
        .mockReturnValueOnce({ operations: [] })
        .mockImplementation(() => {
          throw new ConnectError('connection lost', Code.Unavailable);
        });
      vi.mocked(rpcModule.dialDirect).mockResolvedValue(
        createRouterTransport(({ service }) => {
          service(RobotService, { getOperations });
        }),
      );
      const client = new RobotClient();

      await client.dial({ host: TEST_LOCAL_HOST, noReconnect: true });
      // The connection check passed; the heartbeat's first call fails.
      await vi.advanceTimersByTimeAsync(0);

      expect(client.isConnected()).toBe(false);
      await client.disconnect();
    });

    it('is false for a WebRTC connection whose ICE state is not connected', async () => {
      vi.mocked(rpcModule.dialWebRTC).mockResolvedValue({
        transport: createMockRobotServiceTransport(),
        peerConnection: createMockPeerConnection(vi.fn(), vi.fn(), vi.fn(), 'disconnected'),
        dataChannel: createMockDataChannel(),
      });
      const client = new RobotClient();

      await client.dial({ ...baseDialConfig, noReconnect: true });

      expect(client.isConnected()).toBe(false);
      await client.disconnect();
    });
  });

  describe('transport after disconnect', () => {
    /** A direct gRPC transport, which keeps working after disconnect(), that counts arm stops. */
    const countingTransport = () => {
      const stop = vi.fn(() => ({}));
      const transport = createRouterTransport(({ service }) => {
        service(RobotService, {
          getOperations: () => ({ operations: [] }),
          resourceNames: () => ({ resources: [] }),
        });
        service(ArmService, { stop });
      });
      return { transport, stop };
    };

    it.each([
      { sessions: 'enabled', disableSessions: false },
      { sessions: 'disabled', disableSessions: true },
    ])('rejects calls after disconnect() with sessions $sessions', async ({ disableSessions }) => {
      const { transport, stop } = countingTransport();
      vi.mocked(rpcModule.dialDirect).mockResolvedValue(transport);
      const client = new RobotClient();
      await client.dial({ host: TEST_LOCAL_HOST, noReconnect: true, disableSessions });
      const arm = new ArmClient(client, 'arm');
      await arm.stop();
      expect(stop).toHaveBeenCalledOnce();

      await client.disconnect();

      // Before, both went out over the old transport.
      await expect(client.resourceNames()).rejects.toThrow('not connected yet');
      await expect(arm.stop()).rejects.toBeInstanceOf(rpcModule.ConnectionClosedError);
      expect(stop).toHaveBeenCalledOnce();
    });

    it.each([
      { sessions: 'enabled', disableSessions: false },
      { sessions: 'disabled', disableSessions: true },
    ])(
      'sends calls over the new transport after dialing again with sessions $sessions',
      async ({ disableSessions }) => {
        const first = countingTransport();
        const second = countingTransport();
        vi.mocked(rpcModule.dialDirect)
          .mockResolvedValueOnce(first.transport)
          .mockResolvedValueOnce(second.transport);
        const client = new RobotClient();
        await client.dial({ host: TEST_LOCAL_HOST, noReconnect: true, disableSessions });
        const arm = new ArmClient(client, 'arm');

        await client.disconnect();
        await client.dial({ host: TEST_LOCAL_HOST, noReconnect: true, disableSessions });
        await arm.stop();

        // Before, with sessions disabled, the arm client kept the first transport.
        expect(first.stop).not.toHaveBeenCalled();
        expect(second.stop).toHaveBeenCalledOnce();
        await client.disconnect();
      },
    );
    it('ends the session heartbeat of a WebRTC connection after disconnect()', async () => {
      vi.useFakeTimers();
      const armStop = '/viam.component.arm.v1.ArmService/Stop';
      const monitoredMethods = { ...SessionManager.heartbeatMonitoredMethods };
      SessionManager.heartbeatMonitoredMethods[armStop] = true;
      vi.mocked(rpcModule.dialWebRTC).mockResolvedValue({
        transport: createRouterTransport(({ service }) => {
          service(RobotService, {
            startSession: () => ({ id: 'sid', heartbeatWindow: { seconds: 1n } }),
            sendSessionHeartbeat: () => ({}),
          });
          service(ArmService, { stop: () => ({}) });
        }),
        peerConnection: createMockPeerConnection(),
        dataChannel: createMockDataChannel(),
      });
      const client = new RobotClient();
      await client.dial({ ...baseDialConfig, noReconnect: true });
      await client.armService.stop({ name: 'arm' });
      await vi.advanceTimersByTimeAsync(1000);

      await client.disconnect();
      await vi.advanceTimersByTimeAsync(5000);

      // The heartbeat's next call finds no transport and stops, as it does on a closed connection.
      expect(vi.getTimerCount()).toBe(0);
      SessionManager.heartbeatMonitoredMethods = monitoredMethods;
    });
  });
});

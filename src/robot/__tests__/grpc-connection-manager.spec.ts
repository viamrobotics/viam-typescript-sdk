// @vitest-environment happy-dom

import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RobotService } from '../../gen/robot/v1/robot_connect';
import { GetOperationsResponse } from '../../gen/robot/v1/robot_pb';
import GRPCConnectionManager from '../grpc-connection-manager';

vi.mock('../../gen/robot/v1/robot_pb_service');

const setupConnectionManager = (
  transport = createRouterTransport(({ service }) => {
    service(RobotService, {
      getOperations: () => {
        return new GetOperationsResponse();
      },
    });
  }),
  onDisconnect = vi.fn(),
) => {
  return new GRPCConnectionManager(() => transport, onDisconnect);
};

describe('GRPCConnectionManager', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('should have no connecting attempt initially', () => {
    // Arrange
    const connectionManager = setupConnectionManager();

    // Act & Assert
    expect(connectionManager.connecting).toBe(undefined);
  });

  it('should connect successfully', async () => {
    // Arrange
    const connectionManager = setupConnectionManager();

    const heartbeat = vi.spyOn(connectionManager, 'heartbeat');

    // Act
    await expect(connectionManager.start()).resolves.toBe(undefined);

    // Assert
    expect(heartbeat).toHaveBeenCalledOnce();
  });

  it('should check connection when not connected', async () => {
    // Arrange
    const transport = createRouterTransport(({ service }) => {
      service(RobotService, {
        getOperations: () => {
          throw ConnectError.from(new Error('not connected'));
        },
      });
    });
    const connectionManager = setupConnectionManager(transport);

    const heartbeat = vi.spyOn(connectionManager, 'heartbeat');

    // Act & Assert
    await expect(connectionManager.start()).rejects.toThrow('not connected');
    expect(heartbeat).not.toHaveBeenCalled();
  });

  const hangingTransport = () =>
    createRouterTransport(({ service }) => {
      service(RobotService, {
        getOperations: async () =>
          new Promise<GetOperationsResponse>(() => {
            // never settles
          }),
      });
    });

  it('times out a connection check that never settles', async () => {
    vi.useFakeTimers();
    const connectionManager = setupConnectionManager(hangingTransport());

    const outcome = connectionManager.start(1000).then(
      () => undefined,
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(1000);

    await expect(outcome).resolves.toMatchObject({ code: Code.DeadlineExceeded });
    expect(connectionManager.connecting).toBe(undefined);
  });

  it('keeps no deadline on the connection check when the timeout is 0', async () => {
    vi.useFakeTimers();
    const connectionManager = setupConnectionManager(hangingTransport());

    let settled = false;
    connectionManager.start(0).then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await vi.advanceTimersByTimeAsync(60_000);

    expect(settled).toBe(false);
  });

  it('treats a heartbeat that never settles as a disconnect', async () => {
    vi.useFakeTimers();
    const getOperations = vi
      .fn<() => GetOperationsResponse | Promise<GetOperationsResponse>>()
      .mockReturnValueOnce(new GetOperationsResponse())
      .mockImplementation(
        async () =>
          new Promise<GetOperationsResponse>(() => {
            // never settles
          }),
      );
    const transport = createRouterTransport(({ service }) => {
      service(RobotService, { getOperations });
    });
    const onDisconnect = vi.fn();
    const connectionManager = new GRPCConnectionManager(() => transport, onDisconnect, 1000);

    await connectionManager.start();
    // The heartbeat's first call starts right away and hangs.
    await vi.advanceTimersByTimeAsync(999);
    expect(onDisconnect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(onDisconnect).toHaveBeenCalledOnce();
  });

  it('should successfully detect connection and then disconnect', async () => {
    // Arrange
    vi.useFakeTimers();
    const getOperationsMock = vi
      .fn()
      .mockReturnValueOnce(new GetOperationsResponse())
      .mockImplementationOnce(() => {
        throw ConnectError.from(new Error('disconnected'));
      });

    const transport = createRouterTransport(({ service }) => {
      service(RobotService, {
        getOperations: getOperationsMock,
      });
    });
    const onDisconnect = vi.fn();
    const connectionManager = setupConnectionManager(transport, onDisconnect);

    const heartbeat = vi.spyOn(connectionManager, 'heartbeat');

    // Act
    await expect(connectionManager.start()).resolves.toBe(undefined);
    await vi.advanceTimersByTimeAsync(250);

    // Assert
    expect(heartbeat).toHaveBeenCalledOnce();
    expect(onDisconnect).toHaveBeenCalled();
  });

  it('stops checking the connection after stop()', async () => {
    vi.useFakeTimers();
    const getOperations = vi.fn(() => new GetOperationsResponse());
    const transport = createRouterTransport(({ service }) => {
      service(RobotService, { getOperations });
    });
    const connectionManager = new GRPCConnectionManager(() => transport, vi.fn(), 1000);

    await connectionManager.start();
    connectionManager.stop();
    // Let the heartbeat's first call, already in flight, settle.
    await vi.advanceTimersByTimeAsync(0);
    getOperations.mockClear();
    await vi.advanceTimersByTimeAsync(5000);

    expect(getOperations).not.toHaveBeenCalled();
  });

  it('ignores a stopped heartbeat whose call fails', async () => {
    let failCall: (() => void) | undefined;
    const transport = createRouterTransport(({ service }) => {
      service(RobotService, {
        getOperations: async () =>
          failCall
            ? new Promise<GetOperationsResponse>(() => {
                // never settles
              })
            : new Promise<GetOperationsResponse>((_resolve, reject) => {
                failCall = () => {
                  reject(ConnectError.from(new Error('connection replaced')));
                };
              }),
      });
    });
    const onDisconnect = vi.fn();
    const connectionManager = new GRPCConnectionManager(() => transport, onDisconnect);

    connectionManager.heartbeat();
    await vi.waitFor(() => {
      expect(failCall).toBeDefined();
    });
    connectionManager.stop();
    failCall!();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(onDisconnect).not.toHaveBeenCalled();
  });

  it('does not start a heartbeat when stop() is called during the connection check', async () => {
    vi.useFakeTimers();
    let releaseCheck: (() => void) | undefined;
    const getOperations = vi.fn(
      async () =>
        new Promise<GetOperationsResponse>((resolve) => {
          releaseCheck = () => {
            resolve(new GetOperationsResponse());
          };
        }),
    );
    const transport = createRouterTransport(({ service }) => {
      service(RobotService, { getOperations });
    });
    const connectionManager = new GRPCConnectionManager(() => transport, vi.fn(), 1000);

    const starting = connectionManager.start();
    await vi.waitFor(() => {
      expect(releaseCheck).toBeDefined();
    });
    connectionManager.stop();
    releaseCheck!();
    await starting;
    getOperations.mockClear();
    await vi.advanceTimersByTimeAsync(5000);

    expect(getOperations).not.toHaveBeenCalled();
  });

  it('clears the pending heartbeat timer on stop() when there is no Worker', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('Worker', undefined);
    try {
      const connectionManager = setupConnectionManager();
      await connectionManager.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(1);

      connectionManager.stop();

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

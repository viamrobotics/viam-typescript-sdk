// @vitest-environment happy-dom

import { Duration } from '@bufbuild/protobuf';
import { ConnectError, createRouterTransport } from '@connectrpc/connect';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectionClosedError } from '../../rpc';
import { RobotService } from '../../gen/robot/v1/robot_connect';
import {
  type SendSessionHeartbeatRequest,
  SendSessionHeartbeatResponse,
  StartSessionResponse,
} from '../../gen/robot/v1/robot_pb';
import SessionManager from '../session-manager';

vi.mock('../gen/robot/v1/robot_pb_service');

const mockGetHeartBeatWindow = new Duration({
  seconds: 1n,
  nanos: 1,
});

const setupSessionManager = (transport = createRouterTransport(() => ({})), host = '') => {
  return new SessionManager(host, () => transport);
};

describe('SessionManager', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('should have no session initially', () => {
    // Arrange
    const sessionManager = setupSessionManager();

    // Act & Assert
    expect(sessionManager.sessionID).toBe('');
  });

  it('should start session when sessions are not supported', async () => {
    // Arrange
    const transport = createRouterTransport(() => ({}));
    const sessionManager = setupSessionManager(transport);
    const expected = new Headers();

    // Act & Assert
    await expect(sessionManager.getSessionMetadata()).resolves.toStrictEqual(expected);
    expect(sessionManager.sessionID).toBe('');
  });

  it('should start session without receiving a heartbeat window', async () => {
    // Arrange
    const transport = createRouterTransport(({ service }) => {
      service(RobotService, {
        startSession: () => {
          return new StartSessionResponse({
            id: 'some-sid',
          });
        },
      });
    });
    const sessionManager = setupSessionManager(transport);

    // Act & Assert
    await expect(sessionManager.getSessionMetadata()).rejects.toStrictEqual(
      new Error('expected heartbeat window in response to start session'),
    );
    expect(sessionManager.sessionID).toBe('');
  });

  it('should start session successfully', async () => {
    // Arrange
    const expectedSID = 'expected-sid';
    const startSessionMock = vi.fn();
    startSessionMock.mockReturnValueOnce(
      new StartSessionResponse({
        id: expectedSID,
        heartbeatWindow: mockGetHeartBeatWindow,
      }),
    );

    const transport = createRouterTransport(({ service }) => {
      service(RobotService, {
        startSession: startSessionMock,
        sendSessionHeartbeat: () => new SendSessionHeartbeatResponse(),
      });
    });
    const sessionManager = setupSessionManager(transport);

    // Act
    const expected = new Headers({ 'viam-sid': expectedSID });
    await expect(sessionManager.getSessionMetadata()).resolves.toStrictEqual(expected);

    // Assert
    expect(sessionManager.sessionID).toBe(expectedSID);

    // Act - call again to verify session is reused
    await expect(sessionManager.getSessionMetadata()).resolves.toStrictEqual(expected);

    // Assert - session should still be the same
    expect(sessionManager.sessionID).toBe(expectedSID);
    expect(startSessionMock).toHaveBeenCalledOnce();
  });

  it('should start session and reset', async () => {
    // Arrange
    const initialSID = 'sid1';
    const afterResetSID = 'sid2';
    const startSessionMock = vi
      .fn()
      .mockReturnValueOnce(
        new StartSessionResponse({
          id: initialSID,
          heartbeatWindow: mockGetHeartBeatWindow,
        }),
      )
      .mockReturnValueOnce(
        new StartSessionResponse({
          id: afterResetSID,
          heartbeatWindow: mockGetHeartBeatWindow,
        }),
      );

    const transport = createRouterTransport(({ service }) => {
      service(RobotService, {
        startSession: startSessionMock,
        sendSessionHeartbeat: () => new SendSessionHeartbeatResponse(),
      });
    });
    const sessionManager = setupSessionManager(transport);

    // Act - start initial session
    let expected = new Headers({ 'viam-sid': initialSID });
    await expect(sessionManager.getSessionMetadata()).resolves.toStrictEqual(expected);

    // Assert
    expect(sessionManager.sessionID).toBe(initialSID);

    // Act - reset and start new session
    sessionManager.reset();
    expected = new Headers({ 'viam-sid': afterResetSID });
    await expect(sessionManager.getSessionMetadata()).resolves.toStrictEqual(expected);

    // Assert
    expect(sessionManager.sessionID).toBe(afterResetSID);
  });

  it('should start session but heartbeat detects closed connection', async () => {
    // Arrange
    vi.useFakeTimers();
    const initialSID = 'sid1';
    const afterResetSID = 'sid2';
    const startSessionMock = vi
      .fn()
      .mockReturnValueOnce(
        new StartSessionResponse({
          id: initialSID,
          heartbeatWindow: mockGetHeartBeatWindow,
        }),
      )
      .mockReturnValueOnce(
        new StartSessionResponse({
          id: afterResetSID,
          heartbeatWindow: mockGetHeartBeatWindow,
        }),
      );

    const sendHeartbeatMock = vi
      .fn()
      .mockImplementationOnce(() => {
        throw ConnectError.from(new ConnectionClosedError('closed'));
      })
      .mockReturnValue(new SendSessionHeartbeatResponse());

    const transport = createRouterTransport(({ service }) => {
      service(RobotService, {
        startSession: startSessionMock,
        sendSessionHeartbeat: sendHeartbeatMock,
      });
    });
    const sessionManager = setupSessionManager(transport);

    const resetSpy = vi.spyOn(sessionManager, 'reset');

    // Act - start initial session
    let expected = new Headers({ 'viam-sid': initialSID });
    await expect(sessionManager.getSessionMetadata()).resolves.toStrictEqual(expected);
    expect(sessionManager.sessionID).toBe(initialSID);

    // Act - advance time to trigger heartbeat that detects disconnection
    await vi.advanceTimersByTimeAsync(250);

    // Assert - reset should have been called due to connection closed error
    expect(resetSpy).toHaveBeenCalled();

    // Act - get session metadata again after reset
    expected = new Headers({ 'viam-sid': afterResetSID });
    await expect(sessionManager.getSessionMetadata()).resolves.toStrictEqual(expected);

    // Assert
    expect(sessionManager.sessionID).toBe(afterResetSID);
  });

  const heartbeatingSessionManager = () => {
    let sessionCount = 0;
    const sendSessionHeartbeat = vi.fn(
      (_request: SendSessionHeartbeatRequest) => new SendSessionHeartbeatResponse(),
    );
    const transport = createRouterTransport(({ service }) => {
      service(RobotService, {
        startSession: () => {
          sessionCount += 1;
          return new StartSessionResponse({
            id: `sid${sessionCount}`,
            heartbeatWindow: new Duration({ seconds: 1n }),
          });
        },
        sendSessionHeartbeat,
      });
    });
    return { sessionManager: setupSessionManager(transport), sendSessionHeartbeat };
  };

  it('stops sending heartbeats after stop()', async () => {
    vi.useFakeTimers();
    const { sessionManager, sendSessionHeartbeat } = heartbeatingSessionManager();
    await sessionManager.getSessionMetadata();
    await vi.advanceTimersByTimeAsync(1000);
    expect(sendSessionHeartbeat).toHaveBeenCalled();

    sessionManager.stop();
    sendSessionHeartbeat.mockClear();
    await vi.advanceTimersByTimeAsync(5000);

    expect(sendSessionHeartbeat).not.toHaveBeenCalled();
  });

  it('sends heartbeats for a new session after stop()', async () => {
    vi.useFakeTimers();
    const { sessionManager, sendSessionHeartbeat } = heartbeatingSessionManager();
    await sessionManager.getSessionMetadata();
    // reset() is ignored while the session is still starting; let it finish.
    await vi.advanceTimersByTimeAsync(0);
    sessionManager.stop();
    sessionManager.reset();

    await sessionManager.getSessionMetadata();
    sendSessionHeartbeat.mockClear();
    await vi.advanceTimersByTimeAsync(1000);

    // A 1s heartbeat window gives one heartbeat every 200ms: at 0, 200, ..., 1000ms.
    expect(sendSessionHeartbeat).toHaveBeenCalledTimes(6);
  });

  it('keeps a single heartbeat running when a new session starts', async () => {
    vi.useFakeTimers();
    const { sessionManager, sendSessionHeartbeat } = heartbeatingSessionManager();
    await sessionManager.getSessionMetadata();
    // reset() is ignored while the session is still starting; let it finish.
    await vi.advanceTimersByTimeAsync(0);
    sessionManager.reset();
    await sessionManager.getSessionMetadata();
    expect(sessionManager.sessionID).toBe('sid2');

    sendSessionHeartbeat.mockClear();
    await vi.advanceTimersByTimeAsync(1000);

    // A 1s heartbeat window gives one heartbeat every 200ms: at 0, 200, ..., 1000ms. Before, the
    // first session's heartbeat kept running alongside, doubling the count.
    expect(sendSessionHeartbeat).toHaveBeenCalledTimes(6);
  });
  it('neither keeps nor heartbeats a session stopped while it was starting', async () => {
    vi.useFakeTimers();
    let releaseStart: (() => void) | undefined;
    const startSession = vi
      .fn<() => StartSessionResponse | Promise<StartSessionResponse>>()
      .mockImplementationOnce(
        async () =>
          new Promise((resolve) => {
            releaseStart = () => {
              resolve(
                new StartSessionResponse({
                  id: 'sid1',
                  heartbeatWindow: new Duration({ seconds: 1n }),
                }),
              );
            };
          }),
      )
      .mockReturnValue(
        new StartSessionResponse({ id: 'sid2', heartbeatWindow: new Duration({ seconds: 1n }) }),
      );
    const sendSessionHeartbeat = vi.fn(() => new SendSessionHeartbeatResponse());
    const transport = createRouterTransport(({ service }) => {
      service(RobotService, { startSession, sendSessionHeartbeat });
    });
    const sessionManager = setupSessionManager(transport);

    const starting = sessionManager.getSessionMetadata();
    await vi.waitFor(() => {
      expect(releaseStart).toBeDefined();
    });
    sessionManager.stop();
    releaseStart!();

    // The call that was waiting goes out without the stopped session.
    await expect(starting).resolves.toStrictEqual(new Headers());
    await vi.advanceTimersByTimeAsync(5000);
    expect(sendSessionHeartbeat).not.toHaveBeenCalled();

    // The next call starts a session again, and keeps it alive.
    await expect(sessionManager.getSessionMetadata()).resolves.toStrictEqual(
      new Headers({ 'viam-sid': 'sid2' }),
    );
    expect(startSession).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sendSessionHeartbeat).toHaveBeenCalled();
    sessionManager.stop();
  });
});

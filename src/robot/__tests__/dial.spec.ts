// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as rpcModule from '../../rpc';
import { RobotClient } from '../client';
import { createRobotClient } from '../dial';
import { createMockDataChannel, createMockPeerConnection } from '../../__tests__/mocks/webrtc';
import { createMockRobotServiceTransport } from './mocks/robot-service';
import { baseDialConfig } from './fixtures/dial-configs';

vi.mock('../../rpc', async () => {
  const actual = await vi.importActual('../../rpc');
  return {
    ...actual,
    dialWebRTC: vi.fn(),
    dialDirect: vi.fn(),
  };
});

describe('createRobotClient', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns a client connected over WebRTC', async () => {
    vi.mocked(rpcModule.dialWebRTC).mockResolvedValue({
      transport: createMockRobotServiceTransport(),
      peerConnection: createMockPeerConnection(),
      dataChannel: createMockDataChannel(),
    });

    const client = await createRobotClient({ ...baseDialConfig, noReconnect: true });

    expect(client).toBeInstanceOf(RobotClient);
    expect(client.isConnected()).toBe(true);
    await client.disconnect();
  });

  it('returns a client connected over direct gRPC', async () => {
    vi.mocked(rpcModule.dialDirect).mockResolvedValue(createMockRobotServiceTransport());

    const client = await createRobotClient({ host: 'robot.local', noReconnect: true });

    expect(client).toBeInstanceOf(RobotClient);
    expect(client.isConnected()).toBe(true);
    await client.disconnect();
  });

  it('rejects when the WebRTC connection never reaches the connected state', async () => {
    vi.mocked(rpcModule.dialWebRTC).mockResolvedValue({
      transport: createMockRobotServiceTransport(),
      peerConnection: createMockPeerConnection(vi.fn(), vi.fn(), vi.fn(), 'checking'),
      dataChannel: createMockDataChannel(),
    });

    await expect(createRobotClient({ ...baseDialConfig, noReconnect: true })).rejects.toThrow(
      'Failed to connect to robot',
    );
  });
});

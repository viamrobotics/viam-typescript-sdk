// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMockDataChannel, createMockPeerConnection } from '../../__tests__/mocks/webrtc';
import { ClientChannel } from '../client-channel';
import { ConnectionClosedError } from '../connection-closed-error';

type Listener = (event: unknown) => void;

const setupChannel = () => {
  const pcListeners = new Map<string, Listener[]>();
  const dcListeners = new Map<string, Listener[]>();
  const record =
    (listeners: Map<string, Listener[]>) =>
    (type: string, listener: Listener): void => {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    };

  const peerConnection = createMockPeerConnection(vi.fn(), vi.fn(record(pcListeners)));
  const dataChannel = createMockDataChannel(vi.fn(), vi.fn(record(dcListeners)));
  const channel = new ClientChannel(peerConnection, dataChannel);
  // ready rejects when the channel closes before opening; these tests only watch whenClosed.
  channel.ready.catch(() => undefined);

  const fire = (listeners: Map<string, Listener[]>, type: string, event: unknown = {}) => {
    for (const listener of listeners.get(type) ?? []) {
      listener(event);
    }
  };

  return {
    channel,
    peerConnection,
    firePeerConnection: (type: string) => {
      fire(pcListeners, type);
    },
    fireDataChannel: (type: string, event?: unknown) => {
      fire(dcListeners, type, event);
    },
  };
};

const isSettled = async (promise: Promise<unknown>): Promise<boolean> => {
  const pending = Symbol('pending');
  const result = await Promise.race([promise, Promise.resolve(pending)]);
  return result !== pending;
};

/** Registers a stand-in for an open stream, since opening a real one needs a full RPC exchange. */
const addOpenStream = (channel: ClientChannel) => {
  const closeWithRecvError = vi.fn();
  const { streams } = channel as unknown as {
    streams: Map<string, { cs: { closeWithRecvError: () => void } }>;
  };
  streams.set(String(streams.size), { cs: { closeWithRecvError } });
  return closeWithRecvError;
};

describe('ClientChannel whenClosed', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('stays pending while the channel is open', async () => {
    const { channel } = setupChannel();

    await expect(isSettled(channel.whenClosed)).resolves.toBe(false);
  });

  it('resolves when a data channel error closes the channel', async () => {
    const { channel, peerConnection, fireDataChannel } = setupChannel();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    fireDataChannel('error', { type: 'error' });

    await expect(channel.whenClosed).resolves.toBeInstanceOf(Error);
    expect(channel.isClosed()).toBe(true);
    expect(peerConnection.close).toHaveBeenCalled();
  });

  it('resolves when the data channel closes', async () => {
    const { channel, fireDataChannel } = setupChannel();

    fireDataChannel('close');

    await expect(channel.whenClosed).resolves.toBeInstanceOf(ConnectionClosedError);
  });

  it.each(['disconnected', 'failed'] as const)(
    'resolves when the ICE connection state becomes %s',
    async (state) => {
      const { channel, peerConnection, firePeerConnection } = setupChannel();

      (peerConnection as unknown as { iceConnectionState: string }).iceConnectionState = state;
      firePeerConnection('iceconnectionstatechange');

      await expect(channel.whenClosed).resolves.toBeInstanceOf(ConnectionClosedError);
    },
  );

  it('fails open streams when a data channel error closes the channel', () => {
    const { channel, fireDataChannel } = setupChannel();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const closeWithRecvError = addOpenStream(channel);

    fireDataChannel('error', { type: 'error' });

    expect(closeWithRecvError).toHaveBeenCalledOnce();
  });

  it('fails open streams once when closed twice', () => {
    const { channel, fireDataChannel } = setupChannel();
    const closeWithRecvError = addOpenStream(channel);

    fireDataChannel('close');
    channel.closeWithReason(new Error('again'));

    expect(closeWithRecvError).toHaveBeenCalledOnce();
  });

  it('resolves with the first reason when closed twice', async () => {
    const { channel } = setupChannel();
    const first = new Error('first');

    channel.closeWithReason(first);
    channel.closeWithReason(new Error('second'));

    await expect(channel.whenClosed).resolves.toBe(first);
  });
});

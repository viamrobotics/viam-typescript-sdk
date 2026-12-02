// @vitest-environment happy-dom

import { Code, ConnectError, type Transport } from '@connectrpc/connect';
import { describe, expect, it, vi } from 'vitest';
import { dialDirect } from '../rpc';
import { createViamTransport } from './viam-transport';

vi.mock('../rpc', () => ({ dialDirect: vi.fn() }));

const createMockTransport = () => ({
  unary: vi.fn().mockResolvedValue({}),
  stream: vi.fn().mockResolvedValue({}),
});

/** The headers argument is fifth in both `unary` and `stream`. */
const sentHeaders = (call: unknown[] | undefined) => new Headers(call?.[4] as HeadersInit);

type UnaryArgs = Parameters<Transport['unary']>;
type StreamArgs = Parameters<Transport['stream']>;

describe('createViamTransport with an access token provider', () => {
  it('sends the token the provider returns at call time, not at creation', async () => {
    const inner = createMockTransport();
    vi.mocked(dialDirect).mockResolvedValue(inner);

    let token = 'first';
    const transport = await createViamTransport('https://app.viam.com', {
      type: 'access-token-provider',
      getAccessToken: async () => Promise.resolve(token),
    });

    await transport.unary(...([{}, {}, undefined, undefined, {}, {}] as unknown as UnaryArgs));
    token = 'refreshed';
    await transport.unary(...([{}, {}, undefined, undefined, {}, {}] as unknown as UnaryArgs));

    expect(sentHeaders(inner.unary.mock.calls[0]).get('authorization')).toBe('Bearer first');
    expect(sentHeaders(inner.unary.mock.calls[1]).get('authorization')).toBe('Bearer refreshed');
  });

  it('adds the token to a stream without dropping the call headers', async () => {
    const inner = createMockTransport();
    vi.mocked(dialDirect).mockResolvedValue(inner);

    const transport = await createViamTransport('https://app.viam.com', {
      type: 'access-token-provider',
      getAccessToken: () => 'token',
    });

    await transport.stream(
      ...([{}, {}, undefined, undefined, { 'x-call': 'kept' }, []] as unknown as StreamArgs),
    );

    const headers = sentHeaders(inner.stream.mock.calls[0]);
    expect(headers.get('authorization')).toBe('Bearer token');
    expect(headers.get('x-call')).toBe('kept');
  });

  it('fails the call as unknown, keeping the cause, when the provider throws a plain error', async () => {
    const inner = createMockTransport();
    vi.mocked(dialDirect).mockResolvedValue(inner);
    const thrown = new TypeError('Failed to fetch');

    const transport = await createViamTransport('https://app.viam.com', {
      type: 'access-token-provider',
      getAccessToken: () => {
        throw thrown;
      },
    });

    const call = transport.unary(
      ...([{}, {}, undefined, undefined, {}, {}] as unknown as UnaryArgs),
    );

    await expect(call).rejects.toSatisfy(
      (error) =>
        error instanceof ConnectError && error.code === Code.Unknown && error.cause === thrown,
    );
    expect(inner.unary).not.toHaveBeenCalled();
  });

  it('keeps the code of a ConnectError the provider throws', async () => {
    const inner = createMockTransport();
    vi.mocked(dialDirect).mockResolvedValue(inner);

    const transport = await createViamTransport('https://app.viam.com', {
      type: 'access-token-provider',
      getAccessToken: () => {
        throw new ConnectError('logged out', Code.Unauthenticated);
      },
    });

    const call = transport.unary(
      ...([{}, {}, undefined, undefined, {}, {}] as unknown as UnaryArgs),
    );

    await expect(call).rejects.toSatisfy(
      (error) => error instanceof ConnectError && error.code === Code.Unauthenticated,
    );
    expect(inner.unary).not.toHaveBeenCalled();
  });

  it('calls a class-method provider with its own `this`', async () => {
    const inner = createMockTransport();
    vi.mocked(dialDirect).mockResolvedValue(inner);

    class Auth {
      readonly type = 'access-token-provider' as const;
      private readonly token = 'from-instance';
      getAccessToken() {
        return this.token;
      }
    }

    const transport = await createViamTransport('https://app.viam.com', new Auth());
    await transport.unary(...([{}, {}, undefined, undefined, {}, {}] as unknown as UnaryArgs));

    expect(sentHeaders(inner.unary.mock.calls[0]).get('authorization')).toBe(
      'Bearer from-instance',
    );
  });

  it.each([
    { description: 'an empty string', token: '' },
    { description: 'undefined', token: undefined },
  ])('fails as unauthenticated when the provider returns $description', async ({ token }) => {
    const inner = createMockTransport();
    vi.mocked(dialDirect).mockResolvedValue(inner);

    const transport = await createViamTransport('https://app.viam.com', {
      type: 'access-token-provider',
      getAccessToken: () => token as unknown as string,
    });

    const call = transport.unary(
      ...([{}, {}, undefined, undefined, {}, {}] as unknown as UnaryArgs),
    );

    await expect(call).rejects.toSatisfy(
      (error) => error instanceof ConnectError && error.code === Code.Unauthenticated,
    );
    expect(inner.unary).not.toHaveBeenCalled();
  });

  it('fails as canceled when the signal aborts during a hanging token lookup', async () => {
    const inner = createMockTransport();
    vi.mocked(dialDirect).mockResolvedValue(inner);

    const transport = await createViamTransport('https://app.viam.com', {
      type: 'access-token-provider',
      getAccessToken: async () => new Promise<string>(() => undefined),
    });

    const controller = new AbortController();
    const call = transport.unary(
      ...([{}, {}, controller.signal, undefined, {}, {}] as unknown as UnaryArgs),
    );
    controller.abort();

    await expect(call).rejects.toSatisfy(
      (error) => error instanceof ConnectError && error.code === Code.Canceled,
    );
    expect(inner.unary).not.toHaveBeenCalled();
  });

  it('fails as deadline exceeded when a hanging token lookup outlasts the timeout', async () => {
    vi.useFakeTimers();
    try {
      const inner = createMockTransport();
      vi.mocked(dialDirect).mockResolvedValue(inner);

      const transport = await createViamTransport('https://app.viam.com', {
        type: 'access-token-provider',
        getAccessToken: async () => new Promise<string>(() => undefined),
      });

      const call = transport.unary(...([{}, {}, undefined, 5000, {}, {}] as unknown as UnaryArgs));
      const settled = call.then(
        () => undefined,
        (error: unknown) => error,
      );
      await vi.advanceTimersByTimeAsync(5000);

      const error = await settled;
      expect(error instanceof ConnectError && error.code === Code.DeadlineExceeded).toBe(true);
      expect(inner.unary).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('passes the rest of the timeout to the inner transport', async () => {
    const inner = createMockTransport();
    vi.mocked(dialDirect).mockResolvedValue(inner);

    const transport = await createViamTransport('https://app.viam.com', {
      type: 'access-token-provider',
      getAccessToken: () => 'token',
    });

    await transport.unary(...([{}, {}, undefined, 5000, {}, {}] as unknown as UnaryArgs));

    const remaining = inner.unary.mock.calls[0]?.[3] as number;
    expect(remaining).toBeGreaterThan(0);
    expect(remaining).toBeLessThanOrEqual(5000);
  });
});

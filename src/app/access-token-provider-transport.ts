import type {
  AnyMessage,
  Message,
  MethodInfo,
  PartialMessage,
  ServiceType,
} from '@bufbuild/protobuf';
import {
  Code,
  ConnectError,
  type ContextValues,
  type StreamResponse,
  type Transport,
  type UnaryResponse,
} from '@connectrpc/connect';
import { cloneHeaders } from '../rpc/headers';
import type { AccessTokenProvider } from './viam-transport';

/** Errors thrown while asking a provider for a token. See {@link isAccessTokenProviderError}. */
const providerErrors = new WeakSet<ConnectError>();

/**
 * Whether `error` wraps a non-`ConnectError` thrown by an {@link AccessTokenProvider}. Its message
 * is the provider's, not a description of the dial, so retry decisions should use only its code.
 */
export const isAccessTokenProviderError = (error: unknown): error is ConnectError =>
  error instanceof ConnectError && providerErrors.has(error);

/**
 * Asks the provider for a token, honoring the call's abort signal and timeout. Every failure is a
 * `ConnectError`: a thrown `ConnectError` keeps its code; any other thrown error fails as
 * `Code.Unknown`; an empty or non-string token fails as `Code.Unauthenticated`; an aborted signal
 * fails as `Code.Canceled`; an expired timeout fails as `Code.DeadlineExceeded`.
 */
export const resolveAccessToken = async (
  provider: AccessTokenProvider,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<string> => {
  if (signal?.aborted) {
    throw ConnectError.from(signal.reason, Code.Canceled);
  }

  const lookup = (async () => {
    let accessToken: unknown;
    try {
      // Called on the provider so a class-method provider keeps its `this`.
      accessToken = await provider.getAccessToken();
    } catch (error) {
      /*
       * Code.Unknown, not Code.Unauthenticated: a provider usually throws because a refresh request
       * failed (offline, server hiccup), which is worth retrying. RobotClient never retries
       * Unauthenticated, so that code would end reconnection on the first blip. A provider that
       * means "no session" throws a ConnectError with Code.Unauthenticated, which is kept.
       */
      if (error instanceof ConnectError) {
        // The provider chose this error and its message; retry decisions treat it like any other.
        throw error;
      }
      /*
       * Not ConnectError.from: it maps any error named "AbortError" (e.g. the provider's own aborted
       * refresh fetch) to Code.Canceled, which RobotClient never retries, and drops the cause.
       */
      const message = error instanceof Error ? error.message : String(error);
      const wrapped = new ConnectError(message, Code.Unknown, undefined, undefined, error);
      providerErrors.add(wrapped);
      throw wrapped;
    }
    if (typeof accessToken !== 'string' || accessToken === '') {
      throw new ConnectError('access token provider returned no token', Code.Unauthenticated);
    }
    return accessToken;
  })();

  if (signal === undefined && (timeoutMs === undefined || timeoutMs <= 0)) {
    return lookup;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const interrupted = new Promise<never>((_, reject) => {
    if (signal) {
      onAbort = () => {
        reject(ConnectError.from(signal.reason, Code.Canceled));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (timeoutMs !== undefined && timeoutMs > 0) {
      timer = setTimeout(() => {
        reject(
          new ConnectError(
            `access token lookup exceeded ${timeoutMs}ms timeout`,
            Code.DeadlineExceeded,
          ),
        );
      }, timeoutMs);
    }
  });

  try {
    return await Promise.race([lookup, interrupted]);
  } finally {
    clearTimeout(timer);
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
};

/**
 * Wraps a transport so every call carries the token the provider returns at call time, not the
 * token that was current when the transport was created. This is what lets a long-lived client keep
 * working after its caller refreshes a short-lived token.
 */
export class AccessTokenProviderTransport implements Transport {
  protected readonly transport: Transport;
  protected readonly provider: AccessTokenProvider;

  constructor(transport: Transport, provider: AccessTokenProvider) {
    this.transport = transport;
    this.provider = provider;
  }

  public unary = async <I extends Message<I> = AnyMessage, O extends Message<O> = AnyMessage>(
    service: ServiceType,
    method: MethodInfo<I, O>,
    signal: AbortSignal | undefined,
    timeoutMs: number | undefined,
    header: HeadersInit | undefined,
    message: PartialMessage<I>,
    contextValues?: ContextValues,
  ): Promise<UnaryResponse<I, O>> => {
    const { headers, remainingMs } = await this.withAuthorization(header, signal, timeoutMs);
    return this.transport.unary(
      service,
      method,
      signal,
      remainingMs,
      headers,
      message,
      contextValues,
    );
  };

  public stream = async <I extends Message<I> = AnyMessage, O extends Message<O> = AnyMessage>(
    service: ServiceType,
    method: MethodInfo<I, O>,
    signal: AbortSignal | undefined,
    timeoutMs: number | undefined,
    header: HeadersInit | undefined,
    input: AsyncIterable<PartialMessage<I>>,
    contextValues?: ContextValues,
  ): Promise<StreamResponse<I, O>> => {
    const { headers, remainingMs } = await this.withAuthorization(header, signal, timeoutMs);
    return this.transport.stream(
      service,
      method,
      signal,
      remainingMs,
      headers,
      input,
      contextValues,
    );
  };

  private async withAuthorization(
    header: HeadersInit | undefined,
    signal: AbortSignal | undefined,
    timeoutMs: number | undefined,
  ): Promise<{ headers: Headers; remainingMs: number | undefined }> {
    const started = Date.now();
    const accessToken = await resolveAccessToken(this.provider, signal, timeoutMs);
    const headers = cloneHeaders(header);
    // Overrides any per-call authorization header, as AuthenticatedTransport does for a static token.
    headers.set('authorization', `Bearer ${accessToken}`);
    // The token lookup spends part of the call's deadline; pass the rest on.
    const remainingMs =
      timeoutMs === undefined || timeoutMs <= 0
        ? timeoutMs
        : Math.max(1, timeoutMs - (Date.now() - started));
    return { headers, remainingMs };
  }
}

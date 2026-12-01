import { dialDirect } from '../rpc';

import type { Transport } from '@connectrpc/connect';
import { clientHeaders } from '../utils';
import { AccessTokenProviderTransport } from './access-token-provider-transport';

/** Credentials are either used to obtain an access token or provide an existing one */
export type Credentials = Credential | AccessToken;

/** A credential that can be exchanged to obtain an access token */
export interface Credential {
  authEntity: string;
  type: 'api-key';
  payload: string;
}

/** An access token used to access protected resources. */
export interface AccessToken {
  type: 'access-token';
  payload: string;
}

/**
 * Supplies the access token for each request to Viam app. Use it in place of {@link AccessToken}
 * when the token is short-lived: the client calls `getAccessToken` before every request, so a token
 * the caller refreshes after the client was created is still the one sent.
 *
 * Because it runs on every request, and concurrent requests call it concurrently, `getAccessToken`
 * should be cheap: return a cached token, refresh only when it is near expiry, and share one
 * pending refresh among concurrent callers. A provider that makes a refresh request on every call
 * sends one per RPC. It must also always settle (resolve or throw): a call with no timeout, or a
 * dial with `dialTimeoutMs: 0`, waits on it indefinitely. A robot client keeps its session across
 * reconnects, so the provider should return tokens for one identity; to switch users, dial again.
 *
 * If `getAccessToken` throws a `ConnectError`, the request fails with that error and its code. Any
 * other thrown error fails the request as `Code.Unknown`, which a robot client treats as a
 * temporary failure and keeps reconnecting through. To report that there is no valid session and
 * stop reconnection, throw `new ConnectError(message, Code.Unauthenticated)`. Returning an empty
 * token also fails as `Code.Unauthenticated`.
 *
 * Also accepted by `createRobotClient` (and so by `ViamClient.connectToMachine`): the provider is
 * asked for a token on every dial and reconnect, and on every call of a direct gRPC connection.
 * WebRTC calls run over an already-authenticated peer connection and need no token.
 */
export interface AccessTokenProvider {
  type: 'access-token-provider';
  getAccessToken: () => string | Promise<string>;
}

export const isCredential = (
  object: Credentials | AccessTokenProvider | undefined,
): object is Credential => {
  return object !== undefined && 'authEntity' in object;
};

/** Initialize an authenticated transport that can access protected resources. */
export const createViamTransport = async (
  serviceHost: string,
  credential: Credentials | AccessTokenProvider,
): Promise<Transport> => {
  if (credential.type === 'access-token-provider') {
    const transport = await dialDirect(serviceHost, { extraHeaders: clientHeaders });
    return new AccessTokenProviderTransport(transport, credential);
  }
  if (credential.type === 'access-token') {
    return dialDirect(serviceHost, {
      accessToken: credential.payload,
      extraHeaders: clientHeaders,
    });
  }
  return dialDirect(serviceHost, {
    credentials: credential,
    extraHeaders: clientHeaders,
  });
};

import type { Message } from '@bufbuild/protobuf';
import { ConnectionClosedError } from './connection-closed-error';

export class BaseChannel {
  public readonly ready: Promise<unknown>;
  /**
   * Resolves with the reason once the channel closes, whatever closed it. Closing the peer
   * connection fires no event on it or on its data channel, so this is the only signal for some
   * closes, such as one caused by a data channel error.
   */
  public readonly whenClosed: Promise<Error>;

  private readonly peerConn: RTCPeerConnection;
  private readonly dataChannel: RTCDataChannel;
  private pResolve: ((value: unknown) => void) | undefined;
  private pReject: ((reason?: unknown) => void) | undefined;
  private resolveClosed: ((reason: Error) => void) | undefined;

  private closed = false;
  private closedReason: Error | undefined;

  protected maxDataChannelSize = 65_535;

  constructor(peerConn: RTCPeerConnection, dataChannel: RTCDataChannel) {
    this.peerConn = peerConn;
    this.dataChannel = dataChannel;

    this.ready = new Promise<unknown>((resolve, reject) => {
      this.pResolve = resolve;
      this.pReject = reject;
    });

    this.whenClosed = new Promise<Error>((resolve) => {
      this.resolveClosed = resolve;
    });

    dataChannel.addEventListener('open', () => {
      this.onChannelOpen();
    });
    dataChannel.addEventListener('close', () => {
      this.onChannelClose();
    });
    dataChannel.addEventListener('error', (ev) => {
      this.onChannelError(ev);
    });

    peerConn.addEventListener('iceconnectionstatechange', () => {
      const state = peerConn.iceConnectionState;
      if (!(state === 'failed' || state === 'disconnected' || state === 'closed')) {
        return;
      }
      this.pReject?.(new Error(`ICE connection failed with state: ${state}`));
    });
  }

  public isClosed() {
    return this.closed;
  }

  public isClosedReason() {
    return this.closedReason;
  }

  public closeWithReason(err: Error) {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.closedReason = err;
    this.pReject?.(err);
    this.peerConn.close();
    this.dataChannel.close();
    this.resolveClosed?.(err);
  }

  private onChannelOpen() {
    this.pResolve?.(undefined);
  }

  private onChannelClose() {
    this.closeWithReason(new ConnectionClosedError('data channel closed'));
  }

  private onChannelError(ev: Event) {
    console.error('channel error', ev); // eslint-disable-line no-console
    this.closeWithReason(new Error(JSON.stringify(ev)));
  }

  protected write(msg: Message) {
    this.dataChannel.send(msg.toBinary() as Uint8Array<ArrayBuffer>);
  }
}

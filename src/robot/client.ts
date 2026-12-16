import { Struct, type ServiceType } from '@bufbuild/protobuf';
import {
  Code,
  ConnectError,
  createClient,
  type CallOptions,
  type Client,
  type Transport,
} from '@connectrpc/connect';
import { backOff, type IBackOffOptions } from 'exponential-backoff';
import { UuidTool } from 'uuid-tool';
import {
  AccessTokenProviderTransport,
  isAccessTokenProviderError,
  resolveAccessToken,
} from '../app/access-token-provider-transport';
import { isCredential, type AccessTokenProvider, type Credentials } from '../app/viam-transport';
import { DIAL_TIMEOUT } from '../constants';
import { writeDebugLog } from '../debug';
import { EventDispatcher, MachineConnectionEvent } from '../events';
import type { UploadMetadata } from '../gen/app/datasync/v1/data_sync_pb';
import type { PoseInFrame, Transform } from '../gen/common/v1/common_pb';
import { ArmService } from '../gen/component/arm/v1/arm_connect';
import { BaseService } from '../gen/component/base/v1/base_connect';
import { BoardService } from '../gen/component/board/v1/board_connect';
import { EncoderService } from '../gen/component/encoder/v1/encoder_connect';
import { GantryService } from '../gen/component/gantry/v1/gantry_connect';
import { GenericService } from '../gen/component/generic/v1/generic_connect';
import { GripperService } from '../gen/component/gripper/v1/gripper_connect';
import { InputControllerService } from '../gen/component/inputcontroller/v1/input_controller_connect';
import { MotorService } from '../gen/component/motor/v1/motor_connect';
import { MovementSensorService } from '../gen/component/movementsensor/v1/movementsensor_connect';
import { PowerSensorService } from '../gen/component/powersensor/v1/powersensor_connect';
import { ServoService } from '../gen/component/servo/v1/servo_connect';
import { RobotService } from '../gen/robot/v1/robot_connect';
import {
  GetModelsFromModulesRequest,
  GetPoseRequest,
  RestartModuleRequest,
  TransformPCDRequest,
  TransformPoseRequest,
  UploadDataFromPathRequest,
  type FrameSystemConfig,
  type GetCloudMetadataResponse,
  type GetMachineStatusResponse,
  type GetVersionResponse,
  type ModuleModel,
  type Operation,
  type ResourceRPCSubtype,
  type Session,
  type UploadDataFromPathResponse,
} from '../gen/robot/v1/robot_pb';
import { DiscoveryService } from '../gen/service/discovery/v1/discovery_connect';
import { MLModelService } from '../gen/service/mlmodel/v1/mlmodel_connect';
import { MotionService } from '../gen/service/motion/v1/motion_connect';
import { NavigationService } from '../gen/service/navigation/v1/navigation_connect';
import { SLAMService } from '../gen/service/slam/v1/slam_connect';
import { StateMachineService } from '../gen/service/statemachine/v1/state_machine_connect';
import { TaskService } from '../gen/service/task/v1/task_connect';
import { VisionService } from '../gen/service/vision/v1/vision_connect';
import { WorldStateStoreService } from '../gen/service/worldstatestore/v1/world_state_store_connect';
import {
  ConnectionClosedError,
  dialDirect,
  dialWebRTC,
  wrapTransportWithDebugLogging,
  type DialOptions,
} from '../rpc';
import { type ResourceName } from '../types';
import { clientHeaders } from '../utils';
import GRPCConnectionManager from './grpc-connection-manager';
import type { Robot } from './robot';
import DeferredTransport from './deferred-transport';
import SessionManager from './session-manager';

const DIAL_ABORTED_ERROR_MESSAGE = 'Dial operation aborted';
const DISCONNECTED_WHILE_WAITING_ERROR_MESSAGE =
  'Connect cancelled: disconnect() was called while it waited';
const RECONNECT_CANCELLED_ERROR_MESSAGE = 'Reconnect cancelled: dial() or disconnect() was called';

interface ICEServer {
  urls: string;
  username?: string;
  credential?: string;
}

/** Options required to dial a robot via WebRTC. */
export interface DialWebRTCConf {
  host: string;
  credentials?: Credentials | AccessTokenProvider;
  disableSessions?: boolean;
  noReconnect?: boolean;
  /** @default 10. */
  reconnectMaxAttempts?: number;

  /** @default Number.POSITIVE_INFINITY */
  reconnectMaxWait?: number;
  reconnectAbortSignal?: { abort: boolean };

  /**
   * Called when a non-retryable error is encountered during reconnection. Return true to treat the
   * error as retryable. Does not override reconnectMaxAttempts — retries are still bounded by that
   * limit.
   */
  shouldRetryOnError?: () => boolean;

  // WebRTC
  serviceHost?: string;
  signalingAddress: string;
  iceServers?: ICEServer[];
  priority?: number;

  /**
   * When true, sets ICE transport policy to relay-only so only TURN candidates are used. Useful for
   * testing relay connectivity through a TURN server.
   */
  forceRelay?: boolean;

  /**
   * When true, strips TURN servers from the ICE configuration so only host and server-reflexive
   * candidates are used. Useful for testing direct connectivity without relay fallback.
   */
  forceP2P?: boolean;

  /**
   * When set, filters the signaling server's TURN list to only the server whose parsed URI matches
   * (compared by scheme, host, port, and transport — defaulting transport to UDP if unspecified).
   * Example: `"turn:turn.viam.com:443"`
   */
  turnUri?: string;

  /** Overrides the scheme of the matched TURN URI (`"turn"` or `"turns"`). */
  turnScheme?: 'turn' | 'turns';

  /** Overrides the transport of the matched TURN URI (`"tcp"` or `"udp"`). */
  turnTransport?: 'tcp' | 'udp';

  /** Overrides the port of the matched TURN URI. */
  turnPort?: number;

  /**
   * When true, the connection to the signaling server is made over plain HTTP (no TLS). Use this
   * when connecting to a robot running with `no_tls: true`.
   */
  signalingInsecure?: boolean;

  /**
   * Set timeout in milliseconds for dialing. Default is defined by DIAL_TIMEOUT. A value of 0
   * disables the timeout.
   */
  dialTimeoutMs?: number;
  extraHeaders?: Record<string, string>;
}

/** Options required to dial a robot via gRPC. */
export interface DialDirectConf {
  host: string;
  credentials?: Credentials | AccessTokenProvider;
  disableSessions?: boolean;
  noReconnect?: boolean;
  reconnectMaxAttempts?: number;
  reconnectMaxWait?: number;
  reconnectAbortSignal?: { abort: boolean };

  /**
   * Called when a non-retryable error is encountered during reconnection. Return true to treat the
   * error as retryable. Does not override reconnectMaxAttempts — retries are still bounded by that
   * limit.
   */
  shouldRetryOnError?: () => boolean;

  /**
   * Set timeout in milliseconds for dialing. Default is defined by DIAL_TIMEOUT. A value of 0
   * disables the timeout.
   */
  dialTimeoutMs?: number;
  extraHeaders?: Record<string, string>;
}

/** Options required to dial a robot. */
export type DialConf = DialDirectConf | DialWebRTCConf;

interface WebRTCOptions {
  enabled: boolean;
  host: string;
  signalingAddress: string;
  rtcConfig: RTCConfiguration;
  noReconnect?: boolean;
  reconnectMaxAttempts?: number;
  reconnectMaxWait?: number;
  shouldRetryOnError?: () => boolean;
  forceRelay?: boolean;
  forceP2P?: boolean;
  turnUri?: string;
  turnScheme?: 'turn' | 'turns';
  turnTransport?: 'tcp' | 'udp';
  turnPort?: number;
  signalingInsecure?: boolean;
}

interface DirectOptions {
  noReconnect?: boolean;
  reconnectMaxAttempts?: number;
  reconnectMaxWait?: number;
  shouldRetryOnError?: () => boolean;
}

interface SessionOptions {
  disabled: boolean;
}

export interface ConnectOptions {
  creds?: Credentials | AccessTokenProvider;
  priority?: number;

  /**
   * Set timeout in milliseconds for dialing. Default is defined by DIAL_TIMEOUT. A value of 0
   * disables the timeout.
   */
  dialTimeoutMs?: number;
  extraHeaders?: Record<string, string>;
}

interface DialAbortSignal {
  abort: boolean;
}

/** What a connect dials: the fields a dial() writes, plus the creds it connects with. */
interface ConnectTarget {
  webrtcEnabled: boolean;
  serviceHost: string;
  webrtcHost: string;
  signalingAddress: string;
  creds: Credentials | AccessTokenProvider | undefined;
}

const isSameTarget = (a: ConnectTarget, b: ConnectTarget): boolean =>
  a.webrtcEnabled === b.webrtcEnabled &&
  a.serviceHost === b.serviceHost &&
  a.webrtcHost === b.webrtcHost &&
  a.signalingAddress === b.signalingAddress &&
  a.creds === b.creds;

export const isDialWebRTCConf = (value: DialConf): value is DialWebRTCConf => {
  const conf = value as DialWebRTCConf;

  if (typeof conf.signalingAddress !== 'string') {
    return false;
  }

  return !conf.iceServers || Array.isArray(conf.iceServers);
};

const isPosInt = (x: number): boolean => {
  return x > 0 && Number.isInteger(x);
};

const isRetryableError = (error: unknown): boolean => {
  // Don't retry on auth failures, invalid arguments, or not found
  if (
    error instanceof ConnectError &&
    [
      Code.Canceled,
      Code.InvalidArgument,
      Code.NotFound,
      Code.AlreadyExists,
      Code.PermissionDenied,
      Code.FailedPrecondition,
      Code.OutOfRange,
      Code.Unimplemented,
      Code.Unauthenticated,
    ].includes(error.code)
  ) {
    return false;
  }

  /*
   * A provider's message is its own (e.g. "invalid_grant" from a failed refresh), so the message
   * checks below don't apply; the provider says stop by throwing Code.Unauthenticated.
   */
  if (isAccessTokenProviderError(error)) {
    return true;
  }

  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    // Don't retry on configuration errors
    if (
      message.includes('invalid') ||
      message.includes('configuration') ||
      message.includes('cannot dial')
    ) {
      return false;
    }
  }

  // Retry on network errors, timeouts, and other transient issues
  return true;
};

/** Validates a DialConf passed to createRobotClient. Throws an error for invalid configs. */
export const validateDialConf = (conf: DialConf): void => {
  if (conf.credentials && isCredential(conf.credentials)) {
    try {
      conf.credentials.authEntity = new URL(conf.credentials.authEntity).host;
    } catch (error) {
      if (!(error instanceof TypeError)) {
        throw error;
      }
    }
  }

  if (conf.reconnectMaxAttempts !== undefined && !isPosInt(conf.reconnectMaxAttempts)) {
    throw new Error(
      `Value of max reconnect attempts (${conf.reconnectMaxAttempts}) should be a positive integer`,
    );
  }

  if (conf.reconnectMaxWait !== undefined && !isPosInt(conf.reconnectMaxWait)) {
    throw new Error(
      `Value of max reconnect wait (${conf.reconnectMaxWait}) should be a positive integer`,
    );
  }
};

const throwOnAbortError = (error: unknown): void => {
  if (error instanceof Error && error.message === DIAL_ABORTED_ERROR_MESSAGE) {
    throw error;
  }
};

interface RobotClientDispatchEvents {
  track: RTCTrackEvent;
  connectionstatechange: { eventType: MachineConnectionEvent };
  [MachineConnectionEvent.CONNECTING]: Record<string, never>;
  [MachineConnectionEvent.CONNECTED]: Record<string, never>;
  [MachineConnectionEvent.DISCONNECTING]: Record<string, never>;
  [MachineConnectionEvent.DISCONNECTED]: Event | { error?: Error };
  [MachineConnectionEvent.DIALING]: { method: 'webrtc' | 'grpc'; attempt: number };
  [MachineConnectionEvent.RECONNECTING]: Event | undefined;
  [MachineConnectionEvent.RECONNECTION_FAILED]: { error: unknown; attempts: number };
}

/**
 * A gRPC-web client for a Robot.
 *
 * @group Clients
 */
export class RobotClient extends EventDispatcher<RobotClientDispatchEvents> implements Robot {
  private serviceHost = '';

  private readonly webrtcOptions: WebRTCOptions = {
    enabled: false,
    host: '',
    signalingAddress: '',
    rtcConfig: {},
  };

  private readonly directOptions: DirectOptions = {};

  private readonly sessionOptions: SessionOptions = { disabled: false };

  private gRPCConnectionManager: GRPCConnectionManager;
  private sessionManager: SessionManager;

  private peerConn: RTCPeerConnection | undefined;
  private dataChannel: RTCDataChannel | undefined;

  private transport: Transport | undefined;

  /**
   * What clients call through. It looks up the connection on every call, so clients created once
   * follow reconnects and fail after disconnect() instead of keeping an old transport.
   */
  private readonly clientTransport: Transport;

  private connecting: Promise<void> | undefined;

  private connectResolve: (() => void) | undefined;

  private dialing: Promise<RobotClient> | undefined;

  private currentDialAbortSignal: DialAbortSignal | undefined;

  private savedCreds: Credentials | AccessTokenProvider | undefined;

  /** The target of the last connect that succeeded; undefined while a connect is in progress. */
  private connectedTarget: ConnectTarget | undefined;

  private closed: boolean;

  /**
   * Incremented by each disconnect() call, so a connect waiting on another connect or dial can tell
   * that the user disconnected meanwhile.
   */
  private disconnectCount = 0;

  /** Incremented by each dial() call, so a reconnect can tell that a dial took over. */
  private dialCount = 0;

  /** True while disconnect() runs, so a connection lost meanwhile doesn't start a reconnect. */
  private disconnecting = false;

  private robotServiceClient: Client<typeof RobotService> | undefined;

  private armServiceClient: Client<typeof ArmService> | undefined;

  private baseServiceClient: Client<typeof BaseService> | undefined;

  private boardServiceClient: Client<typeof BoardService> | undefined;

  private encoderServiceClient: Client<typeof EncoderService> | undefined;

  private gantryServiceClient: Client<typeof GantryService> | undefined;

  private genericServiceClient: Client<typeof GenericService> | undefined;

  private gripperServiceClient: Client<typeof GripperService> | undefined;

  private mlModelServiceClient: Client<typeof MLModelService> | undefined;

  private movementSensorServiceClient: Client<typeof MovementSensorService> | undefined;

  private powerSensorServiceClient: Client<typeof PowerSensorService> | undefined;

  private inputControllerServiceClient: Client<typeof InputControllerService> | undefined;

  private motorServiceClient: Client<typeof MotorService> | undefined;

  private navigationServiceClient: Client<typeof NavigationService> | undefined;

  private discoveryServiceClient: Client<typeof DiscoveryService> | undefined;

  private motionServiceClient: Client<typeof MotionService> | undefined;

  private visionServiceClient: Client<typeof VisionService> | undefined;

  private servoServiceClient: Client<typeof ServoService> | undefined;

  private slamServiceClient: Client<typeof SLAMService> | undefined;

  private worldStateStoreServiceClient: Client<typeof WorldStateStoreService> | undefined;

  private stateMachineServiceClient: Client<typeof StateMachineService> | undefined;

  private taskServiceClient: Client<typeof TaskService> | undefined;

  private currentRetryAttempt = 0;
  private isReconnecting = false;

  private connectionId: string | undefined;

  private onICEConnectionStateChange?: () => void;
  private onDataChannelClose?: (event: Event) => void;
  private onTrack?: (event: RTCTrackEvent) => void;

  constructor(
    serviceHost?: string,
    webrtcOptions?: WebRTCOptions,
    sessionOptions?: SessionOptions,
    directOptions?: DirectOptions,
  ) {
    super();

    if (serviceHost !== undefined) {
      this.serviceHost = serviceHost;
    }

    if (webrtcOptions) {
      this.webrtcOptions = webrtcOptions;
    }

    if (directOptions) {
      this.directOptions = directOptions;
    }

    if (sessionOptions) {
      this.sessionOptions = sessionOptions;
    }

    this.gRPCConnectionManager = new GRPCConnectionManager(
      (): Transport => this.requireTransport(),
      () => {
        this.onDisconnect();
      },
    );
    this.sessionManager = new SessionManager(this.serviceHost, (): Transport =>
      this.requireTransport(),
    );
    this.clientTransport = new DeferredTransport((): Transport => {
      const transport = this.requireTransport();
      return this.sessionOptions.disabled ? transport : this.sessionManager.transport;
    });

    // For each connection event type, add a listener to capture that
    // event and re-emit it with the 'connectionstatechange' event
    // name. This makes it so consumers can listen to all connection
    // state change events without needing to individually subscribe
    // to all of them. 'connectionstatechange' should not be emitted
    // directly. Instead, the RobotClient implementation should emit
    // MachineConnectionEvents.
    for (const eventType of Object.values(MachineConnectionEvent)) {
      this.on(eventType, () => {
        this.emit('connectionstatechange', { eventType });
      });
    }

    this.closed = false;
  }

  private cleanupEventListeners(): void {
    if (this.peerConn && this.onICEConnectionStateChange) {
      this.peerConn.removeEventListener(
        'iceconnectionstatechange',
        this.onICEConnectionStateChange,
      );

      this.onICEConnectionStateChange = undefined;
    }

    if (this.peerConn && this.onTrack) {
      this.peerConn.removeEventListener('track', this.onTrack);
      this.onTrack = undefined;
    }

    if (this.dataChannel && this.onDataChannelClose) {
      this.dataChannel.removeEventListener('close', this.onDataChannelClose);
      this.onDataChannelClose = undefined;
    }
  }

  /** @param cause The event that reported the loss, or the error that closed the channel. */
  private onDisconnect(cause?: Event | Error): void {
    const event = cause instanceof Error ? undefined : cause;

    // The connection is gone: a connect waiting on another must not take it for a live one.
    this.connectedTarget = undefined;

    if ((this.noReconnect !== undefined && this.noReconnect) || this.closed) {
      this.emit(
        MachineConnectionEvent.DISCONNECTED,
        cause instanceof Error ? { error: cause } : (event ?? {}),
      );
      return;
    }

    /*
     * disconnect() is closing the connection and emits DISCONNECTED itself. A dial in progress is
     * replacing it, and reports its own result. Neither wants a reconnect.
     */
    if (this.disconnecting || this.dialing) {
      return;
    }

    this.isReconnecting = true;
    this.emit(MachineConnectionEvent.RECONNECTING, event);

    // eslint-disable-next-line no-console
    console.debug('Connection closed, will try to reconnect');
    const disconnectCountAtStart = this.disconnectCount;
    const dialCountAtStart = this.dialCount;
    // The user's disconnect() or dial() since this reconnect started ends it.
    const supersededSinceStart = (): boolean =>
      this.disconnectCount !== disconnectCountAtStart || this.dialCount !== dialCountAtStart;
    const backOffOpts: Partial<IBackOffOptions> = {
      retry: (error, attemptNumber) => {
        // eslint-disable-next-line no-console
        console.debug(`Failed to connect, attempt ${attemptNumber} with backoff`, error);

        this.currentRetryAttempt = attemptNumber;
        // disconnect() may not have set closed yet when an attempt it cancelled fails.
        if (this.closed || supersededSinceStart()) {
          return false;
        }

        const isRetryable = isRetryableError(error);
        if (isRetryable) {
          return true;
        }

        if (this.shouldRetryOnError?.()) {
          // eslint-disable-next-line no-console
          console.debug(
            'Non-retryable error encountered, but shouldRetryOnError returned true',
            error,
          );
          return true;
        }

        // eslint-disable-next-line no-console
        console.debug('Non-retryable error encountered, stopping reconnection attempts', error);
        return false;
      },
    };

    if (this.reconnectMaxWait !== undefined) {
      backOffOpts.maxDelay = this.reconnectMaxWait;
    }

    if (this.reconnectMaxAttempts !== undefined) {
      backOffOpts.numOfAttempts = this.reconnectMaxAttempts;
    }

    this.currentRetryAttempt = 0;

    void backOff(async () => {
      /*
       * disconnect() or dial() may come while backOff waits between attempts. The attempt's own
       * connect() starts after it, so it can't tell: check here. A dial has its own retries; this
       * reconnect would only replace the connection it makes, or connect after it failed.
       */
      if (supersededSinceStart()) {
        throw new ConnectError(RECONNECT_CANCELLED_ERROR_MESSAGE, Code.Canceled);
      }
      /*
       * connectInternal, not connect(): a cancelled attempt must throw, so backOff stops. It also
       * stops an attempt already in progress when a dial() or disconnect() takes over.
       */
      return this.connectInternal({}, undefined, supersededSinceStart);
    }, backOffOpts)
      .then(() => {
        // A dial() or disconnect() that took over already cleared isReconnecting, and a newer
        // reconnect may have set it since.
        if (!supersededSinceStart()) {
          this.isReconnecting = false;
        }
        // eslint-disable-next-line no-console
        console.debug('Reconnected successfully!');
      })
      .catch((error: unknown) => {
        // The user's disconnect() or dial() ended it: that isn't a failed reconnect.
        if (supersededSinceStart()) {
          // eslint-disable-next-line no-console
          console.debug('Reconnection stopped by disconnect() or dial()');
          return;
        }
        this.isReconnecting = false;
        // eslint-disable-next-line no-console
        console.debug(`Reconnection failed after ${this.currentRetryAttempt} attempt(s)`, error);
        this.emit(MachineConnectionEvent.RECONNECTION_FAILED, {
          error,
          attempts: this.currentRetryAttempt,
        });
      });
  }

  private get noReconnect(): boolean | undefined {
    return this.webrtcOptions.noReconnect ?? this.directOptions.noReconnect;
  }

  private get reconnectMaxAttempts(): number | undefined {
    return this.webrtcOptions.reconnectMaxAttempts ?? this.directOptions.reconnectMaxAttempts;
  }

  private get reconnectMaxWait(): number | undefined {
    return this.webrtcOptions.reconnectMaxWait ?? this.directOptions.reconnectMaxWait;
  }

  private get shouldRetryOnError(): (() => boolean) | undefined {
    return this.webrtcOptions.shouldRetryOnError ?? this.directOptions.shouldRetryOnError;
  }

  get sessionId(): string {
    return this.sessionManager.sessionID;
  }

  private static readonly notConnectedYetStr = 'not connected yet';

  /**
   * The transport of the current connection. Without one, before the first connect or after
   * disconnect(), it throws a ConnectionClosedError: the error a closed WebRTC connection gives,
   * which the session heartbeat also takes as its cue to stop.
   */
  private requireTransport(): Transport {
    if (!this.transport) {
      throw new ConnectionClosedError(RobotClient.notConnectedYetStr);
    }
    return this.transport;
  }

  get robotService(): Client<typeof RobotService> {
    if (!this.robotServiceClient) {
      throw new Error(RobotClient.notConnectedYetStr);
    }
    return this.robotServiceClient;
  }

  get armService(): Client<typeof ArmService> {
    this.armServiceClient ??= this.createServiceClient(ArmService);
    return this.armServiceClient;
  }

  get baseService(): Client<typeof BaseService> {
    this.baseServiceClient ??= this.createServiceClient(BaseService);
    return this.baseServiceClient;
  }

  get boardService(): Client<typeof BoardService> {
    this.boardServiceClient ??= this.createServiceClient(BoardService);
    return this.boardServiceClient;
  }

  get encoderService(): Client<typeof EncoderService> {
    this.encoderServiceClient ??= this.createServiceClient(EncoderService);
    return this.encoderServiceClient;
  }

  get gantryService(): Client<typeof GantryService> {
    this.gantryServiceClient ??= this.createServiceClient(GantryService);
    return this.gantryServiceClient;
  }

  get genericService(): Client<typeof GenericService> {
    this.genericServiceClient ??= this.createServiceClient(GenericService);
    return this.genericServiceClient;
  }

  get gripperService(): Client<typeof GripperService> {
    this.gripperServiceClient ??= this.createServiceClient(GripperService);
    return this.gripperServiceClient;
  }

  get mlModelService(): Client<typeof MLModelService> {
    this.mlModelServiceClient ??= this.createServiceClient(MLModelService);
    return this.mlModelServiceClient;
  }

  get movementSensorService(): Client<typeof MovementSensorService> {
    this.movementSensorServiceClient ??= this.createServiceClient(MovementSensorService);
    return this.movementSensorServiceClient;
  }

  get powerSensorService(): Client<typeof PowerSensorService> {
    this.powerSensorServiceClient ??= this.createServiceClient(PowerSensorService);
    return this.powerSensorServiceClient;
  }

  get inputControllerService(): Client<typeof InputControllerService> {
    this.inputControllerServiceClient ??= this.createServiceClient(InputControllerService);
    return this.inputControllerServiceClient;
  }

  get motorService(): Client<typeof MotorService> {
    this.motorServiceClient ??= this.createServiceClient(MotorService);
    return this.motorServiceClient;
  }

  get navigationService(): Client<typeof NavigationService> {
    this.navigationServiceClient ??= this.createServiceClient(NavigationService);
    return this.navigationServiceClient;
  }

  get discoveryService(): Client<typeof DiscoveryService> {
    this.discoveryServiceClient ??= this.createServiceClient(DiscoveryService);
    return this.discoveryServiceClient;
  }

  get motionService(): Client<typeof MotionService> {
    this.motionServiceClient ??= this.createServiceClient(MotionService);
    return this.motionServiceClient;
  }

  get visionService(): Client<typeof VisionService> {
    this.visionServiceClient ??= this.createServiceClient(VisionService);
    return this.visionServiceClient;
  }

  get servoService(): Client<typeof ServoService> {
    this.servoServiceClient ??= this.createServiceClient(ServoService);
    return this.servoServiceClient;
  }

  get slamService(): Client<typeof SLAMService> {
    this.slamServiceClient ??= this.createServiceClient(SLAMService);
    return this.slamServiceClient;
  }

  get worldStateStoreService(): Client<typeof WorldStateStoreService> {
    this.worldStateStoreServiceClient ??= this.createServiceClient(WorldStateStoreService);
    return this.worldStateStoreServiceClient;
  }

  get stateMachineService(): Client<typeof StateMachineService> {
    this.stateMachineServiceClient ??= this.createServiceClient(StateMachineService);
    return this.stateMachineServiceClient;
  }

  get taskService(): Client<typeof TaskService> {
    this.taskServiceClient ??= this.createServiceClient(TaskService);
    return this.taskServiceClient;
  }

  createServiceClient<T extends ServiceType>(svcType: T): Client<T> {
    return createClient(svcType, this.clientTransport);
  }

  get peerConnection(): RTCPeerConnection | undefined {
    return this.peerConn;
  }

  private async dialWebRTC(
    conf: DialWebRTCConf,
    abortSignal?: DialAbortSignal,
  ): Promise<RobotClient> {
    // Check if aborted before starting
    if (abortSignal?.abort === true) {
      throw new Error(DIAL_ABORTED_ERROR_MESSAGE);
    }

    this.emit(MachineConnectionEvent.DIALING, {
      method: 'webrtc',
      attempt: this.currentRetryAttempt,
    });

    this.serviceHost = conf.serviceHost ?? conf.host;
    this.sessionManager.setHost(this.serviceHost);

    this.webrtcOptions.enabled = true;
    this.webrtcOptions.host = conf.host;
    this.webrtcOptions.signalingAddress = conf.signalingAddress;
    this.webrtcOptions.rtcConfig.iceServers = conf.iceServers ?? [];
    this.webrtcOptions.noReconnect = conf.noReconnect;
    this.webrtcOptions.reconnectMaxWait = conf.reconnectMaxWait;
    this.webrtcOptions.reconnectMaxAttempts = conf.reconnectMaxAttempts;
    this.webrtcOptions.shouldRetryOnError = conf.shouldRetryOnError;
    this.webrtcOptions.forceRelay = conf.forceRelay;
    this.webrtcOptions.forceP2P = conf.forceP2P;
    this.webrtcOptions.turnUri = conf.turnUri;
    this.webrtcOptions.turnScheme = conf.turnScheme;
    this.webrtcOptions.turnTransport = conf.turnTransport;
    this.webrtcOptions.turnPort = conf.turnPort;
    this.webrtcOptions.signalingInsecure = conf.signalingInsecure;

    this.sessionOptions.disabled = conf.disableSessions ?? false;

    await this.connectInternal(
      {
        priority: conf.priority,
        dialTimeoutMs: conf.dialTimeoutMs ?? DIAL_TIMEOUT,
        creds: conf.credentials,
        extraHeaders: conf.extraHeaders,
      },
      abortSignal,
    );

    return this;
  }

  private async dialDirect(
    conf: DialDirectConf,
    abortSignal?: DialAbortSignal,
  ): Promise<RobotClient> {
    // Check if aborted before starting
    if (abortSignal?.abort === true) {
      throw new Error(DIAL_ABORTED_ERROR_MESSAGE);
    }

    this.emit(MachineConnectionEvent.DIALING, {
      method: 'grpc',
      attempt: this.currentRetryAttempt,
    });

    /** Check if a url corresponds to a local connection via heuristic */
    if (!conf.host.includes('local')) {
      throw new Error(`cannot dial "${conf.host}" directly, please use a local url instead.`);
    }

    this.serviceHost = conf.host;
    this.sessionManager.setHost(this.serviceHost);

    this.webrtcOptions.enabled = false;

    this.directOptions.noReconnect = conf.noReconnect;
    this.directOptions.reconnectMaxWait = conf.reconnectMaxWait;
    this.directOptions.reconnectMaxAttempts = conf.reconnectMaxAttempts;
    this.directOptions.shouldRetryOnError = conf.shouldRetryOnError;

    this.sessionOptions.disabled = conf.disableSessions ?? false;

    await this.connectInternal(
      {
        creds: conf.credentials,
        dialTimeoutMs: conf.dialTimeoutMs ?? DIAL_TIMEOUT,
        extraHeaders: conf.extraHeaders,
      },
      abortSignal,
    );

    return this;
  }

  private resetDialing(dialPromise: Promise<RobotClient>): void {
    if (this.dialing === dialPromise) {
      this.dialing = undefined;
      this.currentDialAbortSignal = undefined;
    }
  }

  public async dial(conf: DialConf): Promise<RobotClient> {
    validateDialConf(conf);
    // Before any await, so a reconnect waiting between attempts sees it.
    this.dialCount += 1;
    // This dial takes over from any reconnect, which stops at its next attempt.
    this.isReconnecting = false;

    if (this.dialing && this.currentDialAbortSignal) {
      // eslint-disable-next-line no-console
      console.debug('Aborting previous dial attempt due to new dial call');
      this.currentDialAbortSignal.abort = true;
      this.dialing.catch(() => {
        // eslint-disable-next-line no-console
        console.debug('Ignored abort error from previous dial');
      });
    }

    this.currentDialAbortSignal = { abort: false };
    const dialPromise = this.performDial(
      conf,
      this.currentDialAbortSignal,
      conf.reconnectAbortSignal ?? { abort: false },
    );

    this.dialing = dialPromise;
    try {
      const result = await dialPromise;
      this.resetDialing(dialPromise);
      return result;
    } catch (error) {
      this.resetDialing(dialPromise);
      if (error instanceof Error && error.message === DIAL_ABORTED_ERROR_MESSAGE) {
        // eslint-disable-next-line no-console
        console.debug(DIAL_ABORTED_ERROR_MESSAGE);
        return this;
      }
      throw error;
    }
  }

  private createBackOffOpts(
    internalAbortSignal: DialAbortSignal,
    userAbortSignal: DialAbortSignal,
  ): Partial<IBackOffOptions> {
    return {
      retry: (error, attemptNumber): boolean => {
        // Read the flags now: dial() and disconnect() set them after these options are created.
        const aborted = internalAbortSignal.abort || userAbortSignal.abort;
        if (aborted) {
          throw new Error(DIAL_ABORTED_ERROR_MESSAGE);
        }

        // eslint-disable-next-line no-console
        console.debug(`Failed to connect, attempt ${attemptNumber} with backoff`, error);

        this.currentRetryAttempt = attemptNumber;

        if (this.closed) {
          return false;
        }

        if (isRetryableError(error)) {
          return true;
        }

        // eslint-disable-next-line no-console
        console.debug('Non-retryable error encountered, stopping connection attempts', error);
        return false;
      },
    };
  }

  private async tryWebRTCDial(
    conf: DialWebRTCConf,
    internalAbortSignal: DialAbortSignal,
    backOffOpts: Partial<IBackOffOptions>,
  ): Promise<{ dialer: RobotClient; error?: Error }> {
    try {
      const dialer = await backOff(
        async () => this.dialWebRTC(conf, internalAbortSignal),
        backOffOpts,
      );
      return { dialer };
    } catch (error) {
      throwOnAbortError(error);

      const dialWebRTCError = error instanceof Error ? error : new Error(String(error));

      // eslint-disable-next-line no-console
      console.debug('Failed to connect via WebRTC', dialWebRTCError);
      this.emit(MachineConnectionEvent.DISCONNECTED, {
        error: dialWebRTCError,
      });

      return { dialer: this, error: dialWebRTCError };
    }
  }

  private async tryDirectDial(
    conf: DialDirectConf,
    internalAbortSignal: DialAbortSignal,
    backOffOpts: Partial<IBackOffOptions>,
  ): Promise<{ dialer: RobotClient; error?: Error }> {
    try {
      const dialer = await backOff(
        async () => this.dialDirect(conf, internalAbortSignal),
        backOffOpts,
      );
      return { dialer };
    } catch (error) {
      throwOnAbortError(error);

      const dialDirectError = error instanceof Error ? error : new Error(String(error));

      // eslint-disable-next-line no-console
      console.debug('Failed to connect via gRPC', dialDirectError);
      this.emit(MachineConnectionEvent.DISCONNECTED, {
        error: dialDirectError,
      });

      return { dialer: this, error: dialDirectError };
    }
  }

  private async performDial(
    conf: DialConf,
    internalAbortSignal: DialAbortSignal,
    userAbortSignal?: DialAbortSignal,
  ): Promise<RobotClient> {
    const backOffOpts = this.createBackOffOpts(
      internalAbortSignal,
      userAbortSignal ?? { abort: false },
    );

    if (conf.reconnectMaxWait !== undefined) {
      backOffOpts.maxDelay = conf.reconnectMaxWait;
    }

    backOffOpts.numOfAttempts = conf.noReconnect ? 1 : conf.reconnectMaxAttempts;

    this.currentRetryAttempt = 0;
    const errors: Error[] = [];
    const isWebRTC = isDialWebRTCConf(conf);
    const potentialErrors = isWebRTC ? 2 : 1;

    const aborted = internalAbortSignal.abort || userAbortSignal?.abort === true;
    if (isWebRTC && !aborted) {
      const { dialer, error } = await this.tryWebRTCDial(conf, internalAbortSignal, backOffOpts);
      // If WebRTC succeeded, return the client
      if (!error) {
        return dialer;
      }

      errors.push(error);
    }

    this.currentRetryAttempt = 0;

    const abortedAfterWebRTC = internalAbortSignal.abort || userAbortSignal?.abort === true;
    if (!abortedAfterWebRTC) {
      const { dialer, error } = await this.tryDirectDial(conf, internalAbortSignal, backOffOpts);
      // If gRPC succeeded, return the client
      if (!error) {
        return dialer;
      }

      errors.push(error);
    }

    if (errors.length === potentialErrors) {
      throw new Error('Failed to connect via all methods', {
        cause: errors,
      });
    }

    return this;
  }

  public async disconnect(): Promise<void> {
    writeDebugLog('client_closed', { connectionId: this.connectionId });
    // Before any await, so a waiting connect sees it whichever of the two resumes first.
    this.disconnectCount += 1;
    this.disconnecting = true;
    // Any reconnect stops at its next attempt.
    this.isReconnecting = false;
    try {
      await this.disconnectInternal();
    } finally {
      this.disconnecting = false;
    }
  }

  private async disconnectInternal(): Promise<void> {
    this.emit(MachineConnectionEvent.DISCONNECTING, {});

    if (this.currentDialAbortSignal && this.dialing) {
      this.currentDialAbortSignal.abort = true;
      this.dialing.catch(() => {
        // eslint-disable-next-line no-console
        console.debug('Ignored abort error from previous dial');
      });
      this.resetDialing(this.dialing);
    }

    while (this.connecting) {
      await this.connecting;
    }

    this.cleanupEventListeners();
    this.gRPCConnectionManager.stop();

    if (this.peerConn) {
      this.peerConn.close();
      this.peerConn = undefined;
    }

    if (this.dataChannel) {
      this.dataChannel.close();
      this.dataChannel = undefined;
    }

    this.sessionManager.reset();
    // Calls made after disconnect() fail instead of going out over the old connection.
    this.transport = undefined;
    this.connectedTarget = undefined;
    this.closed = true;
    this.emit(MachineConnectionEvent.DISCONNECTED, {});
  }

  public isConnected(): boolean {
    /*
     * A direct gRPC connection has no peer connection. It is live from a successful connect until
     * disconnect(), a failed heartbeat or the next connect, which all clear connectedTarget.
     */
    if (this.connectedTarget?.webrtcEnabled === false) {
      return true;
    }
    return this.peerConn?.iceConnectionState === 'connected';
  }

  public async connect(options: ConnectOptions = {}): Promise<void> {
    try {
      await this.connectInternal(options);
    } catch (error) {
      // Cancelled by the user's disconnect(): like a cancelled dial(), that isn't a failure.
      if (
        error instanceof ConnectError &&
        error.rawMessage === DISCONNECTED_WHILE_WAITING_ERROR_MESSAGE
      ) {
        return;
      }
      throw error;
    }
  }

  /**
   * @param abortSignal - Set by dial() and disconnect() when the dial that started this connect is
   *   replaced or cancelled. Undefined for a reconnect or a public connect() call.
   * @param isSuperseded - For a reconnect: true once a dial() or disconnect() has taken over. The
   *   connect then stops as an aborted dial does: quietly, at its next check.
   */
  // TODO(RSDK-7672): refactor due to cognitive complexity
  private async connectInternal(
    { creds: credsOption, priority, dialTimeoutMs, extraHeaders }: ConnectOptions = {},
    abortSignal?: DialAbortSignal,
    isSuperseded?: () => boolean,
  ): Promise<void> {
    if (!this.isReconnecting) {
      this.emit(MachineConnectionEvent.CONNECTING, {});
    }

    const isAborted = (): boolean => abortSignal?.abort === true || isSuperseded?.() === true;
    const throwIfAborted = (): void => {
      if (isAborted()) {
        throw new Error(DIAL_ABORTED_ERROR_MESSAGE);
      }
    };

    const disconnectCountAtStart = this.disconnectCount;
    let waited = false;
    let awaitedDial: Promise<RobotClient> | undefined;
    for (;;) {
      if (!abortSignal && this.dialing && this.dialing !== awaitedDial) {
        /*
         * A dial in progress owns the connection. A connect() call defers to it rather than racing
         * it: it could pair the dial's new target with the previous dial's creds. Wait for every
         * dial, not just the first: a dial replaced meanwhile settles while the dial that replaced
         * it is between attempts, with no connect in progress.
         */
        awaitedDial = this.dialing;
        waited = true;
        await awaitedDial.catch(() => undefined);
      } else if (this.connecting) {
        waited = true;
        await this.connecting;
      } else {
        break;
      }
    }
    throwIfAborted();
    /*
     * A reconnect or connect() call has no abort signal. If disconnect() was called while it waited,
     * the user's disconnect wins: don't connect again behind it.
     */
    if (this.disconnectCount !== disconnectCountAtStart) {
      throw new ConnectError(DISCONNECTED_WHILE_WAITING_ERROR_MESSAGE, Code.Canceled);
    }
    /*
     * Only now, after waiting: a disconnect() that waited on the same connect resumes first and sets
     * closed, and this connect must not be left connected but marked closed.
     */
    this.closed = false;

    /*
     * Read the dial target now, after waiting and before any further await. A dial() made while this
     * connect is awaiting (e.g. the access token lookup) overwrites these fields; this connect keeps
     * dialing the target it started with, and stops at its next abort check.
     */
    const creds = credsOption ?? this.savedCreds;
    const target: ConnectTarget = {
      webrtcEnabled: this.webrtcOptions.enabled,
      serviceHost: this.serviceHost,
      webrtcHost: this.webrtcOptions.host,
      signalingAddress: this.webrtcOptions.signalingAddress || this.serviceHost,
      creds,
    };

    /*
     * The connect we waited on may have been for another target (a dial this one replaced) or may
     * have failed. Only when it connected to this same target is there nothing left to do, and only
     * for a reconnect or a connect() with no options: a dial, or a connect() with options, brings
     * settings (priority, headers, ICE and session options...) the connect it waited on may not
     * have used.
     */
    const bringsOptions =
      abortSignal !== undefined ||
      credsOption !== undefined ||
      priority !== undefined ||
      dialTimeoutMs !== undefined ||
      extraHeaders !== undefined;
    if (
      waited &&
      !bringsOptions &&
      this.connectedTarget &&
      isSameTarget(this.connectedTarget, target)
    ) {
      return;
    }

    const { webrtcEnabled, serviceHost, webrtcHost, signalingAddress } = target;
    const connectionId = UuidTool.newUuid();
    this.connectedTarget = undefined;

    this.connecting = new Promise<void>((resolve) => {
      this.connectResolve = resolve;
    });

    /*
     * The previous connection is being replaced: stop checking it, and detach its listeners before
     * closing it. Otherwise its close event reads as a lost connection and starts a reconnect behind
     * this connect, which can retry after this connect fails or replace the connection it makes.
     */
    this.gRPCConnectionManager.stop();
    this.cleanupEventListeners();

    if (this.peerConn) {
      this.peerConn.close();
      this.peerConn = undefined;
    }

    if (this.dataChannel) {
      this.dataChannel.close();
      this.dataChannel = undefined;
    }

    /*
     * Only reset session if credentials have changed or if explicitly required;
     * otherwise our session and authentication context will no longer match.
     */
    if (!creds || creds !== this.savedCreds || this.sessionOptions.disabled) {
      this.sessionManager.reset();
    }

    /*
     * Save creds before anything that can fail (the provider's token lookup): the old connection is
     * already closed, so a later reconnect must use these creds, not the previous dial's.
     */
    this.savedCreds = creds;

    try {
      writeDebugLog('dial_started', {
        connectionId,
        method: webrtcEnabled ? 'webrtc' : 'grpc',
        host: serviceHost,
        attempt: this.currentRetryAttempt,
      });

      // inject source into header, like `viam-app` if provided
      const mergedHeaders = new Headers(clientHeaders);
      if (extraHeaders) {
        for (const [key, value] of Object.entries(extraHeaders)) {
          if (key === 'viam_client' && mergedHeaders.has('viam_client')) {
            const sdkValue = mergedHeaders.get('viam_client')!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
            const modifiedValue = sdkValue.replace('typescript;', `typescript(${value});`);
            mergedHeaders.set('viam_client', modifiedValue);
          } else {
            mergedHeaders.set(key, value);
          }
        }
      }

      const opts: DialOptions = {
        webrtcOptions: {
          disableTrickleICE: false,
          rtcConfig: this.webrtcOptions.rtcConfig,
          forceRelay: this.webrtcOptions.forceRelay,
          forceP2P: this.webrtcOptions.forceP2P,
          turnUri: this.webrtcOptions.turnUri,
          turnScheme: this.webrtcOptions.turnScheme,
          turnTransport: this.webrtcOptions.turnTransport,
          turnPort: this.webrtcOptions.turnPort,
          signalingInsecure: this.webrtcOptions.signalingInsecure,
        },
        dialTimeoutMs: dialTimeoutMs ?? DIAL_TIMEOUT,
        extraHeaders: mergedHeaders,
      };

      if (creds) {
        if (isCredential(creds)) {
          opts.credentials = creds;
        } else if (creds.type === 'access-token-provider') {
          /*
           * The provider's token must win. A direct transport applies extraHeaders after per-call
           * headers, so a caller's authorization header would replace the provider's on every call.
           */
          mergedHeaders.delete('authorization');
          /*
           * WebRTC signaling authenticates once per dial, so ask for a fresh token now, bounded by
           * the dial's deadline. A direct connection instead asks the provider on every call (see
           * the wrapping below); its first call is bounded by the same deadline.
           */
          if (webrtcEnabled) {
            // opts.dialTimeoutMs, not dialTimeoutMs: a reconnect calls connect() with no options.
            const timeoutMs = opts.dialTimeoutMs;
            const started = Date.now();
            opts.accessToken = await resolveAccessToken(creds, undefined, timeoutMs);
            throwIfAborted();
            // The lookup spends part of the dial's deadline; give signaling only the rest.
            if (timeoutMs !== undefined && timeoutMs > 0) {
              opts.dialTimeoutMs = Math.max(1, timeoutMs - (Date.now() - started));
            }
          }
        } else {
          opts.accessToken = creds.payload;
        }
      }

      // Webrtcoptions will always be defined, but TS doesn't know this
      if (priority !== undefined && opts.webrtcOptions) {
        opts.webrtcOptions.additionalSdpFields = { 'x-priority': priority };
      }

      if (webrtcEnabled) {
        // This should not have to be checked but tsc can't tell the difference...
        if (opts.webrtcOptions) {
          opts.webrtcOptions.signalingCredentials = opts.credentials;
        }

        const webRTCConn = await dialWebRTC(
          signalingAddress,
          webrtcHost,
          opts,
          serviceHost !== '' && signalingAddress !== serviceHost,
        );
        if (isAborted()) {
          // Replaced while dialing: drop this connection before any listener can react to it.
          webRTCConn.dataChannel.close();
          webRTCConn.peerConnection.close();
          throwIfAborted();
        }

        this.peerConn = webRTCConn.peerConnection;
        this.dataChannel = webRTCConn.dataChannel;
        this.connectionId = connectionId;

        this.cleanupEventListeners();

        // Several signals can report this connection's loss. Only the first one, and only while
        // the connection is still the current one, starts a reconnect or reports DISCONNECTED.
        const { peerConnection } = webRTCConn;
        let isLost = false;
        const onConnectionLost = (cause?: Event | Error): void => {
          if (isLost || this.peerConn !== peerConnection) {
            return;
          }
          isLost = true;
          this.onDisconnect(cause);
        };

        this.onICEConnectionStateChange = (): void => {
          /*
           * TODO: are there any disconnection scenarios where we can reuse the
           * same connection and restart ice?
           *
           * All connection loss scenarios I tested seem to result in the peer
           * connection getting closed, so restarting ice is not a valid way to
           * recover.
           */
          const iceState = this.peerConn?.iceConnectionState;
          if (iceState === 'disconnected') {
            writeDebugLog('ice_disconnected', {
              connectionId: this.connectionId,
            });
          }
          if (iceState === 'closed') {
            onConnectionLost();
          }
        };

        this.peerConn.addEventListener('iceconnectionstatechange', this.onICEConnectionStateChange);

        // There is not an iceconnectionstatechange nor connectionstatechange
        // event when the peerConn closes. Instead, listen to the data channel
        // closing and emit disconnect when that occurs.
        this.onDataChannelClose = (event: Event): void => {
          onConnectionLost(event);
        };
        this.dataChannel.addEventListener('close', this.onDataChannelClose);

        // The channel closes the peer connection itself on a data channel error, and that close
        // fires neither listener above. Without this, every call fails with "connection closed"
        // while the client still reports CONNECTED and never reconnects.
        void webRTCConn.whenClosed?.then((reason) => {
          onConnectionLost(reason);
        });

        this.transport = wrapTransportWithDebugLogging(webRTCConn.transport, connectionId);

        this.onTrack = (event: RTCTrackEvent): void => {
          const [eventStream] = event.streams;
          if (!eventStream) {
            this.emit('track', event);
            throw new Error('expected event stream to exist');
          }

          /*
           * Track id has +s to conform to RFC 4566 (https://www.rfc-editor.org/rfc/rfc4566)
           * where names should not contain colons.
           */
          const resName = eventStream.id.replaceAll('+', ':');
          // Overriding the stream id to match the resource name
          Object.defineProperty(eventStream, 'id', {
            value: resName,
          });
          this.emit('track', event);
        };

        this.peerConn.addEventListener('track', this.onTrack);
      } else {
        this.connectionId = connectionId;
        const directTransport = await dialDirect(serviceHost, opts);
        throwIfAborted();
        this.transport = wrapTransportWithDebugLogging(
          creds?.type === 'access-token-provider'
            ? new AccessTokenProviderTransport(directTransport, creds)
            : directTransport,
          connectionId,
        );
        await this.gRPCConnectionManager.start(opts.dialTimeoutMs);
        throwIfAborted();
      }

      this.robotServiceClient = createClient(RobotService, this.clientTransport);
      this.connectedTarget = target;

      writeDebugLog('dial_success', {
        connectionId,
        method: webrtcEnabled ? 'webrtc' : 'grpc',
        host: serviceHost,
      });
      this.emit(MachineConnectionEvent.CONNECTED, {});
    } catch (error) {
      // Need to catch the error to properly emit disconnect but
      // also throw the error so reconnect backoff keeps retrying.
      // TODO(ethanlook): clean this up
      writeDebugLog('dial_failed', {
        connectionId,
        method: webrtcEnabled ? 'webrtc' : 'grpc',
        host: serviceHost,
        error: error instanceof Error ? error.message : String(error),
      });
      /*
       * A replaced dial isn't a disconnect, however it failed: the dial that replaced it is
       * connecting. A dial cancelled by disconnect() is skipped too, since disconnect() emits
       * DISCONNECTED itself. The same holds for a reconnect a dial() or disconnect() took over.
       */
      const aborted = isAborted();
      // A direct connect cancelled after its check has started a heartbeat for a stale transport.
      this.gRPCConnectionManager.stop();
      if (!this.isReconnecting && !aborted) {
        this.emit(MachineConnectionEvent.DISCONNECTED, {});
      }
      throw error;
    } finally {
      this.connectResolve?.();
      this.connectResolve = undefined;
      this.connecting = undefined;
    }
  }

  // SESSIONS

  async getSessions(): Promise<Session[]> {
    const resp = await this.robotService.getSessions({});
    return resp.sessions;
  }

  // OPERATIONS

  async getOperations(): Promise<Operation[]> {
    const resp = await this.robotService.getOperations({});
    return resp.operations;
  }

  async cancelOperation(id: string): Promise<void> {
    await this.robotService.cancelOperation({ id });
  }

  async blockForOperation(id: string): Promise<void> {
    await this.robotService.blockForOperation({ id });
  }

  async stopAll(): Promise<void> {
    await this.robotService.stopAll({});
  }

  // FRAME SYSTEM

  async frameSystemConfig(transforms: Transform[]): Promise<FrameSystemConfig[]> {
    const resp = await this.robotService.frameSystemConfig({
      supplementalTransforms: transforms,
    });
    return resp.frameSystemConfigs;
  }

  async transformPose(
    source: PoseInFrame,
    destination: string,
    supplementalTransforms: Transform[],
    callOptions?: CallOptions,
  ): Promise<PoseInFrame> {
    const request = new TransformPoseRequest({
      source,
      destination,
      supplementalTransforms,
    });
    const response = await this.robotService.transformPose(request, callOptions);
    const result = response.pose;
    if (!result) {
      // TODO: Can the response frame be undefined or null?
      throw new Error('no pose');
    }
    return result;
  }

  async transformPCD(
    pointCloudPCD: Uint8Array,
    source: string,
    destination: string,
  ): Promise<Uint8Array> {
    const request = new TransformPCDRequest({
      pointCloudPcd: pointCloudPCD,
      source,
      destination,
    });
    const resp = await this.robotService.transformPCD(request);
    return resp.pointCloudPcd;
  }

  // GET MODELS FROM MODULES

  async getModelsFromModules(): Promise<ModuleModel[]> {
    const request = new GetModelsFromModulesRequest({});
    const resp = await this.robotService.getModelsFromModules(request);
    return resp.models;
  }

  // GET CLOUD METADATA

  async getCloudMetadata(): Promise<GetCloudMetadataResponse> {
    return this.robotService.getCloudMetadata({});
  }

  // RESOURCES

  async resourceNames(): Promise<ResourceName[]> {
    const resp = await this.robotService.resourceNames({});
    return resp.resources;
  }

  async resourceRPCSubtypes(): Promise<ResourceRPCSubtype[]> {
    const resp = await this.robotService.resourceRPCSubtypes({});
    return resp.resourceRpcSubtypes;
  }

  // MACHINE STATUS

  async getMachineStatus(): Promise<GetMachineStatusResponse> {
    return this.robotService.getMachineStatus({});
  }

  // VERSION INFO

  async getVersion(): Promise<GetVersionResponse> {
    return this.robotService.getVersion({});
  }

  // MODULES

  async restartModule(moduleId?: string, moduleName?: string): Promise<void> {
    const request = new RestartModuleRequest();
    if (moduleId !== undefined) {
      request.idOrName.case = 'moduleId';
      request.idOrName.value = moduleId;
    }
    if (moduleName !== undefined) {
      request.idOrName.case = 'moduleName';
      request.idOrName.value = moduleName;
    }
    await this.robotService.restartModule(request);
  }

  // GET POSE

  async getPose(
    componentName: string,
    destinationFrame: string,
    supplementalTransforms: Transform[],
  ): Promise<PoseInFrame> {
    const request = new GetPoseRequest({
      componentName,
      destinationFrame,
      supplementalTransforms,
    });
    const response = await this.robotService.getPose(request);
    const result = response.pose;
    if (!result) {
      throw new Error('no pose');
    }
    return result;
  }

  // UPLOAD DATA FROM PATH

  async uploadDataFromPath(
    path: string,
    uploadMetadata?: UploadMetadata,
    extra = {},
  ): Promise<UploadDataFromPathResponse> {
    const request = new UploadDataFromPathRequest({
      path,
      uploadMetadata,
      extra: Struct.fromJson(extra),
    });
    return this.robotService.uploadDataFromPath(request);
  }
}

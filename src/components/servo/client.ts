import { Struct, type JsonValue } from '@bufbuild/protobuf';
import type { CallOptions, Client } from '@connectrpc/connect';
import { ServoService } from '../../gen/component/servo/v1/servo_connect';
import {
  GetPositionRequest,
  IsMovingRequest,
  MoveRequest,
  StopRequest,
} from '../../gen/component/servo/v1/servo_pb';
import type { RobotClient } from '../../robot';
import type { Options } from '../../types';
import {
  doCommandFromClient,
  get3DModelsFromClient,
  getGeometriesFromClient,
  getStatusFromClient,
} from '../../utils';
import type { Servo } from './servo';

/**
 * A gRPC-web client for the Servo component.
 *
 * @group Clients
 */
export class ServoClient implements Servo {
  private client: Client<typeof ServoService>;
  public readonly name: string;
  private readonly options: Options;
  public callOptions: CallOptions = { headers: {} };

  constructor(client: RobotClient, name: string, options: Options = {}) {
    this.client = client.createServiceClient(ServoService);
    this.name = name;
    this.options = options;
  }

  async getGeometries(extra = {}, callOptions = this.callOptions) {
    return getGeometriesFromClient(
      this.client.getGeometries,
      this.name,
      Struct.fromJson(extra),
      callOptions,
    );
  }

  async get3DModels(extra = {}, callOptions = this.callOptions) {
    return get3DModelsFromClient(
      this.client.get3DModels,
      this.name,
      Struct.fromJson(extra),
      callOptions,
    );
  }

  async move(angleDeg: number, extra = {}, callOptions = this.callOptions) {
    const request = new MoveRequest({
      name: this.name,
      angleDeg,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.move(request, callOptions);
  }

  async getPosition(extra = {}, callOptions = this.callOptions) {
    const request = new GetPositionRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const resp = await this.client.getPosition(request, callOptions);
    return resp.positionDeg;
  }

  async stop(extra = {}, callOptions = this.callOptions) {
    const request = new StopRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.stop(request, callOptions);
  }

  async isMoving(callOptions = this.callOptions) {
    const request = new IsMovingRequest({
      name: this.name,
    });

    this.options.requestLogger?.(request);

    const resp = await this.client.isMoving(request, callOptions);
    return resp.isMoving;
  }

  async getStatus(callOptions = this.callOptions): Promise<JsonValue> {
    return getStatusFromClient(this.client.getStatus, this.name, this.options, callOptions);
  }

  async doCommand(
    command: Struct | Record<string, JsonValue>,
    callOptions = this.callOptions,
  ): Promise<JsonValue> {
    return doCommandFromClient(
      this.client.doCommand,
      this.name,
      command,
      this.options,
      callOptions,
    );
  }
}

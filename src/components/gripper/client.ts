import { Struct, type JsonValue } from '@bufbuild/protobuf';
import type { CallOptions, Client } from '@connectrpc/connect';
import { GripperService } from '../../gen/component/gripper/v1/gripper_connect';
import {
  GetCurrentInputsRequest,
  GetPercentOpenRequest,
  GetPropertiesRequest,
  GoToInputsRequest,
  GrabRequest,
  IsHoldingSomethingRequest,
  IsMovingRequest,
  OpenRequest,
  SetPercentOpenRequest,
  StopRequest,
} from '../../gen/component/gripper/v1/gripper_pb';
import type { RobotClient } from '../../robot';
import type { Options } from '../../types';
import {
  doCommandFromClient,
  get3DModelsFromClient,
  getKinematicModelFromClient,
  getStatusFromClient,
  type GetKinematicsOptions,
} from '../../utils';
import type { Gripper } from './gripper';
import { GetGeometriesRequest, type KinematicModel } from '../../gen/common/v1/common_pb';

/**
 * A gRPC-web client for the Gripper component.
 *
 * @group Clients
 */
export class GripperClient implements Gripper {
  private client: Client<typeof GripperService>;
  public readonly name: string;
  private readonly options: Options;
  public callOptions: CallOptions = { headers: {} };

  constructor(client: RobotClient, name: string, options: Options = {}) {
    this.client = client.createServiceClient(GripperService);
    this.name = name;
    this.options = options;
  }

  async getGeometries(extra = {}, callOptions = this.callOptions) {
    const request = new GetGeometriesRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    const response = await this.client.getGeometries(request, callOptions);
    return response.geometries;
  }

  async get3DModels(extra = {}, callOptions = this.callOptions) {
    return get3DModelsFromClient(
      this.client.get3DModels,
      this.name,
      Struct.fromJson(extra),
      callOptions,
    );
  }

  async getKinematicModel(
    options: GetKinematicsOptions = {},
    extra = {},
    callOptions = this.callOptions,
  ): Promise<KinematicModel> {
    return getKinematicModelFromClient(
      this.client.getKinematics,
      this.name,
      options,
      Struct.fromJson(extra),
      callOptions,
    );
  }

  async open(extra = {}, callOptions = this.callOptions) {
    const request = new OpenRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.open(request, callOptions);
  }

  async grab(extra = {}, callOptions = this.callOptions) {
    const request = new GrabRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.grab(request, callOptions);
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

  async isHoldingSomething(extra = {}, callOptions = this.callOptions) {
    const request = new IsHoldingSomethingRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const resp = await this.client.isHoldingSomething(request, callOptions);
    return resp.isHoldingSomething;
  }

  async setPercentOpen(percentOpen: number, extra = {}, callOptions = this.callOptions) {
    const request = new SetPercentOpenRequest({
      name: this.name,
      percentOpen,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.setPercentOpen(request, callOptions);
  }

  async getPercentOpen(extra = {}, callOptions = this.callOptions) {
    const request = new GetPercentOpenRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const resp = await this.client.getPercentOpen(request, callOptions);
    return resp.percentOpen;
  }

  async getProperties(extra = {}, callOptions = this.callOptions) {
    const request = new GetPropertiesRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    return this.client.getProperties(request, callOptions);
  }

  async getCurrentInputs(extra = {}, callOptions = this.callOptions) {
    const request = new GetCurrentInputsRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const resp = await this.client.getCurrentInputs(request, callOptions);
    return resp.values;
  }

  async goToInputs(values: number[], extra = {}, callOptions = this.callOptions) {
    const request = new GoToInputsRequest({
      name: this.name,
      values,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.goToInputs(request, callOptions);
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

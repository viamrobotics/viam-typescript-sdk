import { Struct, type JsonValue } from '@bufbuild/protobuf';
import type { CallOptions, Client } from '@connectrpc/connect';
import { StateMachineService } from '../../gen/service/statemachine/v1/state_machine_connect';
import {
  GetDefinitionRequest,
  GetHistoryRequest,
  GetStateRequest,
  ResetRequest,
  SendEventRequest,
  StopRequest,
} from '../../gen/service/statemachine/v1/state_machine_pb';
import type { RobotClient } from '../../robot';
import type { Options } from '../../types';
import { doCommandFromClient, getStatusFromClient } from '../../utils';
import type { StateMachine } from './state-machine';
import type {
  GetHistoryOptions,
  JobHistory,
  SendEventOptions,
  SendEventResult,
  StateMachineDefinition,
  StateMachineState,
} from './types';

/**
 * A gRPC-web client for a StateMachine service.
 *
 * @group Clients
 */
export class StateMachineClient implements StateMachine {
  private client: Client<typeof StateMachineService>;
  public readonly name: string;
  private readonly options: Options;
  public callOptions: CallOptions = { headers: {} };

  constructor(client: RobotClient, name: string, options: Options = {}) {
    this.client = client.createServiceClient(StateMachineService);
    this.name = name;
    this.options = options;
  }

  async getState(extra = {}, callOptions = this.callOptions): Promise<StateMachineState> {
    const request = new GetStateRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    return this.client.getState(request, callOptions);
  }

  async sendEvent(
    event: string,
    options: SendEventOptions = {},
    extra = {},
    callOptions = this.callOptions,
  ): Promise<SendEventResult> {
    const request = new SendEventRequest({
      name: this.name,
      event,
      payload: Struct.fromJson((options.payload ?? {}) as JsonValue),
      expectedSeq: options.expectedSeq,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    return this.client.sendEvent(request, callOptions);
  }

  async getHistory(
    options: GetHistoryOptions = {},
    extra = {},
    callOptions = this.callOptions,
  ): Promise<JobHistory[]> {
    const request = new GetHistoryRequest({
      name: this.name,
      limit: options.limit ?? 0,
      jobId: options.jobId ?? '',
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const response = await this.client.getHistory(request, callOptions);
    return response.jobs;
  }

  async getDefinition(extra = {}, callOptions = this.callOptions): Promise<StateMachineDefinition> {
    const request = new GetDefinitionRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    return this.client.getDefinition(request, callOptions);
  }

  async stop(extra = {}, callOptions = this.callOptions): Promise<void> {
    const request = new StopRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.stop(request, callOptions);
  }

  async reset(extra = {}, callOptions = this.callOptions): Promise<void> {
    const request = new ResetRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.reset(request, callOptions);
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

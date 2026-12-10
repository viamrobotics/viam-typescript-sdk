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
import type {
  JobHistory as JobHistoryMessage,
  Transition as TransitionMessage,
} from '../../gen/service/statemachine/v1/state_machine_pb';
import type { RobotClient } from '../../robot';
import type { Options } from '../../types';
import { doCommandFromClient, getStatusFromClient } from '../../utils';
import type { StateMachine } from './state-machine';
import type {
  JobHistory,
  SendEventResult,
  StateMachineDefinition,
  StateMachineState,
  Transition,
} from './types';

const toTransition = (transition: TransitionMessage): Transition => ({
  fromPath: transition.fromPath,
  toPath: transition.toPath,
  trigger: transition.trigger,
  timestamp: transition.timestamp?.toDate(),
  taskResult: transition.taskResult
    ? {
        outcome: transition.taskResult.outcome,
        output: (transition.taskResult.output?.toJson() ?? {}) as Record<string, JsonValue>,
      }
    : undefined,
  source: transition.source,
  seq: transition.seq,
});

const toJobHistory = (job: JobHistoryMessage): JobHistory => ({
  jobId: job.jobId,
  startedAt: job.startedAt?.toDate(),
  transitions: job.transitions.map(toTransition),
});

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

    const response = await this.client.getState(request, callOptions);
    return {
      path: response.path,
      status: response.status,
      context: (response.context?.toJson() ?? {}) as Record<string, JsonValue>,
      enteredAt: response.enteredAt?.toDate(),
      taskProgress: response.taskProgress
        ? { message: response.taskProgress.message, fraction: response.taskProgress.fraction }
        : undefined,
      jobId: response.jobId,
      seq: response.seq,
    };
  }

  async sendEvent(
    event: string,
    payload = {},
    expectedSeq?: bigint,
    extra = {},
    callOptions = this.callOptions,
  ): Promise<SendEventResult> {
    const request = new SendEventRequest({
      name: this.name,
      event,
      payload: Struct.fromJson(payload),
      expectedSeq,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const response = await this.client.sendEvent(request, callOptions);
    return {
      handled: response.handled,
      path: response.path,
      seq: response.seq,
    };
  }

  async getHistory(
    limit = 0,
    jobId = '',
    extra = {},
    callOptions = this.callOptions,
  ): Promise<JobHistory[]> {
    const request = new GetHistoryRequest({
      name: this.name,
      limit,
      jobId,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const response = await this.client.getHistory(request, callOptions);
    return response.jobs.map(toJobHistory);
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

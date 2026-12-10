import { Struct, type JsonValue } from '@bufbuild/protobuf';
import type { CallOptions, Client } from '@connectrpc/connect';
import { TaskService } from '../../gen/service/task/v1/task_connect';
import type { Result } from '../../gen/service/task/v1/task_pb';
import { GetTaskStatusRequest, RunRequest, StopRequest } from '../../gen/service/task/v1/task_pb';
import type { RobotClient } from '../../robot';
import type { Options } from '../../types';
import { doCommandFromClient, getStatusFromClient } from '../../utils';
import type { Task } from './task';
import type { TaskResult, TaskStatus } from './types';

const toTaskResult = (result?: Result): TaskResult | undefined => {
  if (!result) {
    return undefined;
  }
  return {
    outcome: result.outcome,
    output: (result.output?.toJson() ?? {}) as Record<string, JsonValue>,
  };
};

/**
 * A gRPC-web client for a Task service.
 *
 * @group Clients
 */
export class TaskClient implements Task {
  private client: Client<typeof TaskService>;
  public readonly name: string;
  private readonly options: Options;
  public callOptions: CallOptions = { headers: {} };

  constructor(client: RobotClient, name: string, options: Options = {}) {
    this.client = client.createServiceClient(TaskService);
    this.name = name;
    this.options = options;
  }

  async run(input = {}, extra = {}, callOptions = this.callOptions): Promise<TaskResult> {
    const request = new RunRequest({
      name: this.name,
      input: Struct.fromJson(input),
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const response = await this.client.run(request, callOptions);
    return toTaskResult(response.result) ?? { outcome: '', output: {} };
  }

  async stop(extra = {}, callOptions = this.callOptions): Promise<void> {
    const request = new StopRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.stop(request, callOptions);
  }

  async getTaskStatus(extra = {}, callOptions = this.callOptions): Promise<TaskStatus> {
    const request = new GetTaskStatusRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const response = await this.client.getTaskStatus(request, callOptions);
    return {
      phase: response.phase,
      lastResult: toTaskResult(response.lastResult),
      startedAt: response.startedAt?.toDate(),
      progress: response.progress
        ? { message: response.progress.message, fraction: response.progress.fraction }
        : undefined,
    };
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

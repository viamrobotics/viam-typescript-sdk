// @vitest-environment happy-dom

import { Struct } from '@bufbuild/protobuf';
import { createClient, createRouterTransport } from '@connectrpc/connect';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskService } from '../../gen/service/task/v1/task_connect';
import {
  GetTaskStatusResponse,
  Phase,
  Progress,
  Result,
  type RunRequest,
  RunResponse,
  StopResponse,
} from '../../gen/service/task/v1/task_pb';
import { RobotClient } from '../../robot';
import { TaskClient } from './client';
vi.mock('../../robot');

const taskName = 'pour';

let task: TaskClient;
let lastRun: RunRequest | undefined;
let stopped = 0;

describe('TaskClient Tests', () => {
  beforeEach(() => {
    lastRun = undefined;
    stopped = 0;
    const mockTransport = createRouterTransport(({ service }) => {
      service(TaskService, {
        run: (req) => {
          lastRun = req;
          return new RunResponse({
            result: new Result({
              outcome: 'done',
              output: Struct.fromJson({ poured_ml: 150 }),
            }),
          });
        },
        stop: () => {
          stopped += 1;
          return new StopResponse();
        },
        getTaskStatus: () =>
          new GetTaskStatusResponse({
            phase: Phase.RUNNING,
            progress: new Progress({ message: 'tilting', fraction: 0.5 }),
          }),
      });
    });

    RobotClient.prototype.createServiceClient = vi
      .fn()
      .mockImplementation(() => createClient(TaskService, mockTransport));
    task = new TaskClient(new RobotClient('host'), taskName);
  });

  it('runs with a plain object input and returns the result', async () => {
    const result = await task.run({ volume_ml: 150 });
    expect(result.outcome).toBe('done');
    expect(new Struct(result.output).toJson()).toStrictEqual({ poured_ml: 150 });
    expect(lastRun?.name).toBe(taskName);
    expect(lastRun?.input?.toJson()).toStrictEqual({ volume_ml: 150 });
  });

  it('runs with a Struct input', async () => {
    await task.run(Struct.fromJson({ a: 1 }));
    expect(lastRun?.input?.toJson()).toStrictEqual({ a: 1 });
  });

  it('stops', async () => {
    await task.stop();
    expect(stopped).toBe(1);
  });

  it('reports task status', async () => {
    const status = await task.getTaskStatus();
    expect(status.phase).toBe(Phase.RUNNING);
    expect(status.progress?.message).toBe('tilting');
    expect(status.progress?.fraction).toBe(0.5);
  });
});

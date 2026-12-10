// @vitest-environment happy-dom

import { Struct, Timestamp } from '@bufbuild/protobuf';
import { createClient, createRouterTransport } from '@connectrpc/connect';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskService } from '../../gen/service/task/v1/task_connect';
import {
  GetTaskStatusResponse,
  Phase,
  Progress,
  Result,
  RunResponse,
  StopResponse,
} from '../../gen/service/task/v1/task_pb';
import { RobotClient } from '../../robot';
import { TaskClient } from './client';
vi.mock('../../robot');

const taskClientName = 'test-task';

let task: TaskClient;

describe('TaskClient Tests', () => {
  beforeEach(() => {
    const mockTransport = createRouterTransport(({ service }) => {
      service(TaskService, {
        run: () =>
          new RunResponse({
            result: new Result({ outcome: 'done', output: Struct.fromJson({ foo: 'bar' }) }),
          }),
        stop: () => new StopResponse({}),
        getTaskStatus: () =>
          new GetTaskStatusResponse({
            phase: Phase.RUNNING,
            lastResult: new Result({ outcome: 'done', output: Struct.fromJson({}) }),
            startedAt: Timestamp.fromDate(new Date(0)),
            progress: new Progress({ message: 'working', fraction: 0.5 }),
          }),
      });
    });

    RobotClient.prototype.createServiceClient = vi
      .fn()
      .mockImplementation(() => createClient(TaskService, mockTransport));
    task = new TaskClient(new RobotClient('host'), taskClientName);
  });

  it('runs the task', async () => {
    await expect(task.run()).resolves.toStrictEqual({
      outcome: 'done',
      output: { foo: 'bar' },
    });
  });

  it('stops the task', async () => {
    await expect(task.stop()).resolves.not.toThrow();
  });

  it('gets the task status', async () => {
    await expect(task.getTaskStatus()).resolves.toStrictEqual({
      phase: Phase.RUNNING,
      lastResult: { outcome: 'done', output: {} },
      startedAt: new Date(0),
      progress: { message: 'working', fraction: 0.5 },
    });
  });
});

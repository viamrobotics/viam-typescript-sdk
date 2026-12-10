// @vitest-environment happy-dom

import { Struct, Timestamp } from '@bufbuild/protobuf';
import { createClient, createRouterTransport } from '@connectrpc/connect';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StateMachineService } from '../../gen/service/statemachine/v1/state_machine_connect';
import {
  GetDefinitionResponse,
  GetHistoryResponse,
  GetStateResponse,
  JobHistory,
  ResetResponse,
  SendEventResponse,
  Status,
  StopResponse,
  Transition,
  TransitionSource,
} from '../../gen/service/statemachine/v1/state_machine_pb';
import { Progress, Result } from '../../gen/service/task/v1/task_pb';
import { RobotClient } from '../../robot';
import { StateMachineClient } from './client';
vi.mock('../../robot');

const stateMachineClientName = 'test-state-machine';

let stateMachine: StateMachineClient;

describe('StateMachineClient Tests', () => {
  beforeEach(() => {
    const mockTransport = createRouterTransport(({ service }) => {
      service(StateMachineService, {
        getState: () =>
          new GetStateResponse({
            path: ['auto', 'pour'],
            status: Status.RUNNING,
            context: Struct.fromJson({ glasses: 1 }),
            enteredAt: Timestamp.fromDate(new Date(0)),
            taskProgress: new Progress({ message: 'pouring', fraction: 0.25 }),
            jobId: 'job-1',
            seq: 3n,
          }),
        sendEvent: () => new SendEventResponse({ handled: true, path: ['auto', 'done'], seq: 4n }),
        getHistory: () =>
          new GetHistoryResponse({
            jobs: [
              new JobHistory({
                jobId: 'job-1',
                startedAt: Timestamp.fromDate(new Date(0)),
                transitions: [
                  new Transition({
                    fromPath: [],
                    toPath: ['auto'],
                    trigger: 'initial',
                    timestamp: Timestamp.fromDate(new Date(0)),
                    taskResult: new Result({
                      outcome: 'done',
                      output: Struct.fromJson({}),
                    }),
                    source: TransitionSource.INITIAL,
                    seq: 1n,
                  }),
                ],
              }),
            ],
          }),
        getDefinition: () =>
          new GetDefinitionResponse({
            initial: 'auto',
            states: [],
            events: ['start'],
            on: {},
          }),
        stop: () => new StopResponse({}),
        reset: () => new ResetResponse({}),
      });
    });

    RobotClient.prototype.createServiceClient = vi
      .fn()
      .mockImplementation(() => createClient(StateMachineService, mockTransport));
    stateMachine = new StateMachineClient(new RobotClient('host'), stateMachineClientName);
  });

  it('gets the state', async () => {
    await expect(stateMachine.getState()).resolves.toStrictEqual({
      path: ['auto', 'pour'],
      status: Status.RUNNING,
      context: { glasses: 1 },
      enteredAt: new Date(0),
      taskProgress: { message: 'pouring', fraction: 0.25 },
      jobId: 'job-1',
      seq: 3n,
    });
  });

  it('sends an event', async () => {
    await expect(stateMachine.sendEvent('start')).resolves.toStrictEqual({
      handled: true,
      path: ['auto', 'done'],
      seq: 4n,
    });
  });

  it('gets the history', async () => {
    const history = await stateMachine.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      jobId: 'job-1',
      startedAt: new Date(0),
    });
    expect(history[0]?.transitions).toStrictEqual([
      {
        fromPath: [],
        toPath: ['auto'],
        trigger: 'initial',
        timestamp: new Date(0),
        taskResult: { outcome: 'done', output: {} },
        source: TransitionSource.INITIAL,
        seq: 1n,
      },
    ]);
  });

  it('gets the definition', async () => {
    const definition = await stateMachine.getDefinition();
    expect(definition.initial).toBe('auto');
    expect(definition.events).toStrictEqual(['start']);
  });

  it('stops the machine', async () => {
    await expect(stateMachine.stop()).resolves.not.toThrow();
  });

  it('resets the machine', async () => {
    await expect(stateMachine.reset()).resolves.not.toThrow();
  });
});

// @vitest-environment happy-dom

import { Struct } from '@bufbuild/protobuf';
import { createClient, createRouterTransport } from '@connectrpc/connect';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StateMachineService } from '../../gen/service/statemachine/v1/state_machine_connect';
import {
  GetDefinitionResponse,
  type GetHistoryRequest,
  GetHistoryResponse,
  GetStateResponse,
  JobHistory,
  ResetResponse,
  type SendEventRequest,
  SendEventResponse,
  StateDefinition,
  Status,
  StopResponse,
  Transition,
  TransitionSource,
  TransitionTarget,
  TransitionTargetKind,
} from '../../gen/service/statemachine/v1/state_machine_pb';
import { RobotClient } from '../../robot';
import { StateMachineClient } from './client';
vi.mock('../../robot');

const machineName = 'modes';

let machine: StateMachineClient;
let lastEvent: SendEventRequest | undefined;
let lastHistory: GetHistoryRequest | undefined;
const calls = { stop: 0, reset: 0 };

describe('StateMachineClient Tests', () => {
  beforeEach(() => {
    lastEvent = undefined;
    lastHistory = undefined;
    calls.stop = 0;
    calls.reset = 0;
    const mockTransport = createRouterTransport(({ service }) => {
      service(StateMachineService, {
        getState: () =>
          new GetStateResponse({
            path: ['vs_human', 'waiting'],
            status: Status.RUNNING,
            context: Struct.fromJson({ side: 'black' }),
            jobId: 'job-1',
            seq: 7n,
          }),
        sendEvent: (req) => {
          lastEvent = req;
          return new SendEventResponse({ handled: true, path: ['idle'], seq: 8n });
        },
        getHistory: (req) => {
          lastHistory = req;
          return new GetHistoryResponse({
            jobs: [
              new JobHistory({
                jobId: 'job-1',
                transitions: [
                  new Transition({
                    toPath: ['start'],
                    trigger: 'initial',
                    source: TransitionSource.INITIAL,
                    seq: 1n,
                  }),
                ],
              }),
            ],
          });
        },
        getDefinition: () =>
          new GetDefinitionResponse({
            initial: 'start',
            events: ['pause', 'mode.vs_human'],
            states: [
              new StateDefinition({
                path: ['start'],
                on: {
                  'mode.vs_human': new TransitionTarget({
                    kind: TransitionTargetKind.STATE,
                    path: ['vs_human'],
                    name: 'vs_human',
                  }),
                },
              }),
            ],
          }),
        stop: () => {
          calls.stop += 1;
          return new StopResponse();
        },
        reset: () => {
          calls.reset += 1;
          return new ResetResponse();
        },
      });
    });

    RobotClient.prototype.createServiceClient = vi
      .fn()
      .mockImplementation(() => createClient(StateMachineService, mockTransport));
    machine = new StateMachineClient(new RobotClient('host'), machineName);
  });

  it('gets the state', async () => {
    const state = await machine.getState();
    expect(state.path).toStrictEqual(['vs_human', 'waiting']);
    expect(state.status).toBe(Status.RUNNING);
    expect(new Struct(state.context).toJson()).toStrictEqual({ side: 'black' });
    expect(state.seq).toBe(7n);
  });

  it('sends an event with a payload and expected seq', async () => {
    const result = await machine.sendEvent('pause', { payload: { why: 'tea' }, expectedSeq: 7n });
    expect(result.handled).toBe(true);
    expect(result.path).toStrictEqual(['idle']);
    expect(lastEvent?.name).toBe(machineName);
    expect(lastEvent?.event).toBe('pause');
    expect(lastEvent?.payload?.toJson()).toStrictEqual({ why: 'tea' });
    expect(lastEvent?.expectedSeq).toBe(7n);
  });

  it('sends an event without options', async () => {
    await machine.sendEvent('pause');
    expect(lastEvent?.expectedSeq).toBeUndefined();
    expect(lastEvent?.payload?.toJson()).toStrictEqual({});
  });

  it('gets history', async () => {
    const jobs = await machine.getHistory({ limit: 1, jobId: 'job-1' });
    expect(lastHistory?.limit).toBe(1);
    expect(lastHistory?.jobId).toBe('job-1');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.transitions[0]?.trigger).toBe('initial');
  });

  it('gets the definition', async () => {
    const def = await machine.getDefinition();
    expect(def.initial).toBe('start');
    expect(def.events).toStrictEqual(['pause', 'mode.vs_human']);
    expect(def.states[0]?.on['mode.vs_human']?.path).toStrictEqual(['vs_human']);
  });

  it('stops and resets', async () => {
    await machine.stop();
    await machine.reset();
    expect(calls).toStrictEqual({ stop: 1, reset: 1 });
  });
});

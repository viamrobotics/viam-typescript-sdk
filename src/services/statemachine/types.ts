import type { PlainMessage } from '@bufbuild/protobuf';
import * as stateMachineApi from '../../gen/service/statemachine/v1/state_machine_pb';

/** The active state path, machine status, context and running task's progress. */
export type StateMachineState = PlainMessage<stateMachineApi.GetStateResponse>;
/** Whether an event matched a transition, and the machine's path and seq afterwards. */
export type SendEventResult = PlainMessage<stateMachineApi.SendEventResponse>;
/** One recorded change of active state. */
export type Transition = PlainMessage<stateMachineApi.Transition>;
/** Every retained transition of one job, oldest first. */
export type JobHistory = PlainMessage<stateMachineApi.JobHistory>;
/** Where a transition goes, resolved by the server. */
export type TransitionTarget = PlainMessage<stateMachineApi.TransitionTarget>;
/** One state of the machine as configured. */
export type StateDefinition = PlainMessage<stateMachineApi.StateDefinition>;
/** The machine's states and the triggers each one handles, as configured. */
export type StateMachineDefinition = PlainMessage<stateMachineApi.GetDefinitionResponse>;

export type StateMachineStatus = stateMachineApi.Status;
export type TransitionSource = stateMachineApi.TransitionSource;
export type TransitionTargetKind = stateMachineApi.TransitionTargetKind;

export const {
  Status: StateMachineStatus,
  TransitionSource,
  TransitionTargetKind,
} = stateMachineApi;

/** Options for {@link StateMachine.sendEvent}. */
export interface SendEventOptions {
  /**
   * Event payload. The target state's task receives the machine's context shallowly merged with
   * this payload as its input.
   */
  payload?: Record<string, unknown>;
  /**
   * If set and not equal to the machine's current seq (from {@link StateMachineState.seq}), the call
   * fails with ABORTED and nothing changes. Unset applies the event wherever the machine is.
   */
  expectedSeq?: bigint;
}

/** Options for {@link StateMachine.getHistory}. */
export interface GetHistoryOptions {
  /** Maximum number of jobs to return; the most recent ones are kept. 0 means every retained job. */
  limit?: number;
  /** Return only this job. Empty returns every retained job. */
  jobId?: string;
}

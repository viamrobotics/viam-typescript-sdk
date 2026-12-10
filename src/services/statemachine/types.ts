import type { JsonValue, PlainMessage } from '@bufbuild/protobuf';
import * as stateMachineApi from '../../gen/service/statemachine/v1/state_machine_pb';
import type { TaskProgress, TaskResult } from '../task/types';

export type StateMachineStatus = stateMachineApi.Status;
export const { Status: StateMachineStatus } = stateMachineApi;

export type TransitionSource = stateMachineApi.TransitionSource;
export const { TransitionSource } = stateMachineApi;

export type TransitionTargetKind = stateMachineApi.TransitionTargetKind;
export const { TransitionTargetKind } = stateMachineApi;

export type TransitionTarget = PlainMessage<stateMachineApi.TransitionTarget>;
export type StateDefinition = PlainMessage<stateMachineApi.StateDefinition>;
export type StateMachineDefinition = PlainMessage<stateMachineApi.GetDefinitionResponse>;

export interface Transition {
  /** The active state path before the transition. Empty for the initial entry. */
  fromPath: string[];
  /** The active state path after the transition. */
  toPath: string[];
  /** The outcome or event name that caused it, or "initial", "timeout", "stop", "reset" or "fault". */
  trigger: string;
  timestamp?: Date;
  /** The result of the task that was running in the from_path state, if it finished. */
  taskResult?: TaskResult;
  /** What kind of thing caused the transition. */
  source: TransitionSource;
  /** The machine's sequence number once this transition was recorded. */
  seq: bigint;
}

export interface JobHistory {
  jobId: string;
  /** When the job started: the timestamp of its first transition. */
  startedAt?: Date;
  transitions: Transition[];
}

export interface StateMachineState {
  /** The active state path from the root, e.g. ["auto", "pour", "picking_glass"]. */
  path: string[];
  status: StateMachineStatus;
  context: Record<string, JsonValue>;
  /** When the innermost active state was entered. */
  enteredAt?: Date;
  /** The running task's latest progress. Unset when no task is running. */
  taskProgress?: TaskProgress;
  /** The current job, read together with the state so the two cannot straddle a Reset. */
  jobId: string;
  /** The sequence number of the last recorded transition. */
  seq: bigint;
}

export interface SendEventResult {
  /** Whether a transition matched the event. */
  handled: boolean;
  /** The active state path after the event was processed. */
  path: string[];
  /** The machine's seq after the event was processed. */
  seq: bigint;
}

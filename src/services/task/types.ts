import type { JsonValue, PlainMessage } from '@bufbuild/protobuf';
import * as taskApi from '../../gen/service/task/v1/task_pb';

export type TaskPhase = taskApi.Phase;
export const { Phase: TaskPhase } = taskApi;

export type TaskProgress = PlainMessage<taskApi.Progress>;

export interface TaskResult {
  /** The outcome name, e.g. "done", "no_glass", "error". */
  outcome: string;
  /** Output data produced by the execution. */
  output: Record<string, JsonValue>;
}

export interface TaskStatus {
  /** Whether the task currently has an execution in flight. */
  phase: TaskPhase;
  /** The result of the most recent completed execution, if any. */
  lastResult?: TaskResult;
  /** When the current execution started. Unset when idle. */
  startedAt?: Date;
  /** The latest progress of the current execution. Unset when idle. */
  progress?: TaskProgress;
}

import type { Struct } from '@bufbuild/protobuf';
import type { Resource } from '../../types';
import type { TaskResult, TaskStatus } from './types';

/**
 * A unit of robot work with a clear start, a clear end and an outcome. A task runs once per call,
 * reports progress while it runs, and returns an outcome plus output data. Tasks emit outcomes; a
 * state machine owns what happens next.
 */
export interface Task extends Resource {
  /**
   * Perform one execution of the task and return its result when it is finished. Cancelling the
   * call cancels the task, which returns the outcome "cancelled". Only one execution may be in
   * flight per task resource.
   *
   * @example
   *
   * ```ts
   * const task = new VIAM.TaskClient(machine, 'pour');
   * const result = await task.run({ volume_ml: 150 });
   * console.log(result.outcome, result.output);
   * ```
   *
   * @param input - Input data for this execution.
   * @param extra - Additional arguments to the method.
   */
  run: (input?: Struct | Record<string, unknown>, extra?: Struct) => Promise<TaskResult>;

  /**
   * Cancel the execution in flight, if any. The task leaves the hardware in a safe state and its
   * Run call returns the outcome "cancelled". Stop on an idle task changes nothing.
   *
   * @param extra - Additional arguments to the method.
   */
  stop: (extra?: Struct) => Promise<void>;

  /**
   * Report whether the task is idle or running, its progress and its last result, without holding a
   * Run call open.
   *
   * @example
   *
   * ```ts
   * const status = await task.getTaskStatus();
   * if (status.phase === VIAM.TaskPhase.RUNNING) {
   *   console.log(status.progress?.message);
   * }
   * ```
   *
   * @param extra - Additional arguments to the method.
   */
  getTaskStatus: (extra?: Struct) => Promise<TaskStatus>;
}

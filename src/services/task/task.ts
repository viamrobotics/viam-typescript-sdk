import type { Struct } from '@bufbuild/protobuf';
import type { Resource } from '../../types';
import type { TaskResult, TaskStatus } from './types';

/** A unit of robot work with a clear start, a clear end and an outcome, e.g. pour 150 ml. */
export interface Task extends Resource {
  /**
   * Run performs one execution of the task and returns its result when it is finished.
   *
   * @example
   *
   * ```ts
   * const task = new VIAM.TaskClient(machine, 'my_task');
   * const result = await task.run({ speed: 10 });
   * ```
   *
   * @param input - Input data for this execution
   * @param extra - Additional arguments to the method
   */
  run: (input?: Struct, extra?: Struct) => Promise<TaskResult>;

  /**
   * Stop cancels the execution in flight, if any.
   *
   * @example
   *
   * ```ts
   * await task.stop();
   * ```
   *
   * @param extra - Additional arguments to the method
   */
  stop: (extra?: Struct) => Promise<void>;

  /**
   * GetTaskStatus reports whether the task is idle or running, its progress and its last result.
   *
   * @example
   *
   * ```ts
   * const status = await task.getTaskStatus();
   * ```
   *
   * @param extra - Additional arguments to the method
   */
  getTaskStatus: (extra?: Struct) => Promise<TaskStatus>;
}

import type { Struct } from '@bufbuild/protobuf';
import type { Resource } from '../../types';
import type {
  GetHistoryOptions,
  JobHistory,
  SendEventOptions,
  SendEventResult,
  StateMachineDefinition,
  StateMachineState,
} from './types';

/**
 * A service that runs a configured graph of states. Each state may run one task; when that task
 * returns an outcome, or an event arrives, the machine looks up the transition and enters the next
 * state. The machine exposes where it is, accepts events, and shows its history.
 */
export interface StateMachine extends Resource {
  /**
   * Get the active state path, the machine status, the context and the running task's latest
   * progress.
   *
   * @example
   *
   * ```ts
   * const machine = new VIAM.StateMachineClient(robot, 'modes');
   * const state = await machine.getState();
   * console.log(state.path.join('/'), state.status);
   * ```
   *
   * @param extra - Additional arguments to the method.
   */
  getState: (extra?: Struct) => Promise<StateMachineState>;

  /**
   * Deliver an external event. An event with no matching transition in the current state or any
   * ancestor is dropped; the result then has handled false.
   *
   * @example
   *
   * ```ts
   * const state = await machine.getState();
   * const result = await machine.sendEvent('pour_button', { expectedSeq: state.seq });
   * if (!result.handled) {
   *   console.log('no transition for pour_button in', state.path);
   * }
   * ```
   *
   * @param event - The event name, as written in a state's "on" map.
   * @param options - The payload and the expected seq.
   * @param extra - Additional arguments to the method.
   */
  sendEvent: (
    event: string,
    options?: SendEventOptions,
    extra?: Struct,
  ) => Promise<SendEventResult>;

  /**
   * Get the retained transitions grouped by job, oldest job first and oldest transition first
   * within a job.
   *
   * @param options - Limit the jobs returned.
   * @param extra - Additional arguments to the method.
   */
  getHistory: (options?: GetHistoryOptions, extra?: Struct) => Promise<JobHistory[]>;

  /**
   * Get the machine's states and the triggers each one handles, as configured.
   *
   * @param extra - Additional arguments to the method.
   */
  getDefinition: (extra?: Struct) => Promise<StateMachineDefinition>;

  /**
   * Cancel the current task, pause the state's watchers and hold the machine in its current state.
   * Only reset, or an event with a transition out, moves it again.
   *
   * @param extra - Additional arguments to the method.
   */
  stop: (extra?: Struct) => Promise<void>;

  /**
   * Cancel the current task, clear the context back to its configured value and re-enter the
   * initial state.
   *
   * @param extra - Additional arguments to the method.
   */
  reset: (extra?: Struct) => Promise<void>;
}

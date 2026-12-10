import type { Struct } from '@bufbuild/protobuf';
import type { Resource } from '../../types';
import type {
  JobHistory,
  SendEventResult,
  StateMachineDefinition,
  StateMachineState,
} from './types';

/** A service that runs a configured graph of states, moving between them on outcomes or events. */
export interface StateMachine extends Resource {
  /**
   * GetState returns the active state path, the machine status, the context and the running task's
   * latest progress.
   *
   * @example
   *
   * ```ts
   * const stateMachine = new VIAM.StateMachineClient(machine, 'my_state_machine');
   * const state = await stateMachine.getState();
   * ```
   *
   * @param extra - Additional arguments to the method
   */
  getState: (extra?: Struct) => Promise<StateMachineState>;

  /**
   * SendEvent delivers an external event to the machine.
   *
   * @example
   *
   * ```ts
   * const result = await stateMachine.sendEvent('start');
   * ```
   *
   * @param event - The event name, as written in a state's "on" map
   * @param payload - Event payload merged into the target state's task input
   * @param expectedSeq - If set and unequal to the machine's current seq, fails with ABORTED
   * @param extra - Additional arguments to the method
   */
  sendEvent: (
    event: string,
    payload?: Struct,
    expectedSeq?: bigint,
    extra?: Struct,
  ) => Promise<SendEventResult>;

  /**
   * GetHistory returns the retained transitions grouped by job, oldest job first and oldest
   * transition first within a job.
   *
   * @example
   *
   * ```ts
   * const history = await stateMachine.getHistory();
   * ```
   *
   * @param limit - Maximum number of jobs to return; the most recent ones are kept, 0 for all
   * @param jobId - Return only this job. Empty returns every retained job.
   * @param extra - Additional arguments to the method
   */
  getHistory: (limit?: number, jobId?: string, extra?: Struct) => Promise<JobHistory[]>;

  /**
   * GetDefinition returns the machine's states and the triggers each one handles, as configured.
   *
   * @example
   *
   * ```ts
   * const definition = await stateMachine.getDefinition();
   * ```
   *
   * @param extra - Additional arguments to the method
   */
  getDefinition: (extra?: Struct) => Promise<StateMachineDefinition>;

  /**
   * Stop cancels the current task and holds the machine in its current state.
   *
   * @example
   *
   * ```ts
   * await stateMachine.stop();
   * ```
   *
   * @param extra - Additional arguments to the method
   */
  stop: (extra?: Struct) => Promise<void>;

  /**
   * Reset cancels the current task, clears the context and re-enters the initial state.
   *
   * @example
   *
   * ```ts
   * await stateMachine.reset();
   * ```
   *
   * @param extra - Additional arguments to the method
   */
  reset: (extra?: Struct) => Promise<void>;
}

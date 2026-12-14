import type { PlainMessage } from '@bufbuild/protobuf';
import * as taskApi from '../../gen/service/task/v1/task_pb';

/** The latest report from a running task. */
export type TaskProgress = PlainMessage<taskApi.Progress>;
/** The terminal outcome of one execution. */
export type TaskResult = PlainMessage<taskApi.Result>;
/** Whether a task is idle or running, its progress and its last result. */
export type TaskStatus = PlainMessage<taskApi.GetTaskStatusResponse>;

export type TaskPhase = taskApi.Phase;
export const { Phase: TaskPhase } = taskApi;

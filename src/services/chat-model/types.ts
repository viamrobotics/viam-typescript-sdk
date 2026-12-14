import type { PlainMessage } from '@bufbuild/protobuf';
import * as chatModelApi from '../../gen/service/chatmodel/v1/chatmodel_pb';

export type ChatImage = PlainMessage<chatModelApi.Image>;
export type ChatAudio = PlainMessage<chatModelApi.Audio>;
export type ContentPart = PlainMessage<chatModelApi.ContentPart>;
export type ToolCall = PlainMessage<chatModelApi.ToolCall>;
export type ChatMessage = PlainMessage<chatModelApi.Message>;
export type Tool = PlainMessage<chatModelApi.Tool>;
export type ToolChoice = PlainMessage<chatModelApi.ToolChoice>;
export type SamplingParams = PlainMessage<chatModelApi.SamplingParams>;
export type ReasoningParams = PlainMessage<chatModelApi.ReasoningParams>;
export type AudioOutputParams = PlainMessage<chatModelApi.AudioOutputParams>;
export type ResponseFormat = PlainMessage<chatModelApi.ResponseFormat>;
export type Usage = PlainMessage<chatModelApi.Usage>;
export type ToolCallDelta = PlainMessage<chatModelApi.ToolCallDelta>;
export type ChatResponseChunk = PlainMessage<chatModelApi.ChatResponse>;
export type AudioDelta = PlainMessage<chatModelApi.AudioDelta>;
export type ModelInfo = PlainMessage<chatModelApi.ModelInfo>;
export type TokenCount = PlainMessage<chatModelApi.CountTokensResponse>;
export type Embedding = PlainMessage<chatModelApi.Embedding>;
export type EmbedResult = PlainMessage<chatModelApi.EmbedResponse>;

export type Role = chatModelApi.Role;
export type FinishReason = chatModelApi.FinishReason;
export type ToolChoiceMode = chatModelApi.ToolChoiceMode;
export type ReasoningEffort = chatModelApi.ReasoningEffort;

export const { Role, FinishReason, ToolChoiceMode, ReasoningEffort } = chatModelApi;

/**
 * Options for {@link ChatModel.chat}. See the generated ChatRequest message for field-level
 * documentation.
 */
export interface ChatOptions {
  /** Model to use, as returned by listModels. Empty means the service's default model. */
  model?: string;
  /** Tools the model may call. */
  tools?: Tool[];
  /** Controls which tools the model may call. */
  toolChoice?: ToolChoice;
  /** Controls token sampling. */
  sampling?: SamplingParams;
  /** Constrains the shape of the model's reply. */
  responseFormat?: ResponseFormat;
  /** Controls a reasoning ("thinking") model. */
  reasoning?: ReasoningParams;
  /** Set to have the model reply with audio. Unset means a text-only reply. */
  audioOutput?: AudioOutputParams;
}

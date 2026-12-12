import type { PlainMessage } from '@bufbuild/protobuf';
import type { FinishReason, ToolCall, Usage } from '../../gen/service/chatmodel/v1/chatmodel_pb';

/** A complete chat reply, merged from streamed chunks. */
export interface ChatResult {
  model: string;
  content: string;
  reasoning: string;
  toolCalls: PlainMessage<ToolCall>[];
  finishReason: FinishReason | undefined;
  usage: PlainMessage<Usage> | undefined;
}

/** The result of CountTokens. */
export interface TokenCount {
  tokenCount: number;
  contextLength: number;
}

/** One embedding per input, in input order. */
export interface EmbedResult {
  embeddings: number[][];
  usage: PlainMessage<Usage> | undefined;
}

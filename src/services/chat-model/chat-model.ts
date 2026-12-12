import type { PartialMessage, PlainMessage, Struct } from '@bufbuild/protobuf';
import {
  FinishReason,
  type ChatRequest,
  type ChatResponse,
  type Message,
  type ModelInfo,
  type Tool,
} from '../../gen/service/chatmodel/v1/chatmodel_pb';
import type { Resource } from '../../types';
import type { ChatResult, EmbedResult, TokenCount } from './types';

/** The fields of a chat request other than the service name and extra. */
export type ChatOptions = Omit<PartialMessage<ChatRequest>, 'name' | 'extra'>;

/**
 * A service that serves large language models: streaming chat with tool calling, token counting,
 * embeddings, and hot-swappable LoRA adapters.
 */
export interface ChatModel extends Resource {
  /**
   * Chat generates the next assistant message for a conversation. The reply streams as deltas; the
   * last chunk carries the finish reason and token usage. Use {@link collectChat} to wait for the
   * whole reply.
   *
   * @example
   *
   * ```ts
   * const llm = new VIAM.ChatModelClient(machine, 'llm');
   * const stream = llm.chat({
   *   messages: [VIAM.textMessage(VIAM.ChatRole.USER, 'Hello!')],
   * });
   * for await (const chunk of stream) {
   *   process.stdout.write(chunk.contentDelta);
   * }
   * ```
   *
   * @param options - Model, messages, tools, and sampling settings
   * @param extra - Additional arguments to the method
   */
  chat: (options: ChatOptions, extra?: Struct) => AsyncGenerator<ChatResponse, void>;

  /**
   * ListModels returns the models the service can serve, including loaded adapters.
   *
   * @param extra - Additional arguments to the method
   */
  listModels: (extra?: Struct) => Promise<ModelInfo[]>;

  /**
   * CountTokens returns how many prompt tokens a conversation would use after the model's chat
   * template is applied, and the model's context length.
   *
   * @param messages - The conversation
   * @param options - Model whose tokenizer to use (empty for the default) and tools in the prompt
   * @param extra - Additional arguments to the method
   */
  countTokens: (
    messages: PartialMessage<Message>[],
    options?: { model?: string; tools?: PartialMessage<Tool>[] },
    extra?: Struct,
  ) => Promise<TokenCount>;

  /**
   * Embed returns an embedding vector for each input.
   *
   * @param inputs - Texts to embed
   * @param options - Embedding model (empty for the default) and output dimensions
   * @param extra - Additional arguments to the method
   */
  embed: (
    inputs: string[],
    options?: { model?: string; dimensions?: number },
    extra?: Struct,
  ) => Promise<EmbedResult>;

  /**
   * LoadAdapter loads a LoRA adapter, which is then addressable as a model by its name.
   *
   * @param adapterName - Model id to serve the adapter as
   * @param path - Location of the adapter weights, such as a local directory or a URL
   * @param baseModel - Model to apply the adapter to. Empty means the default model.
   * @param extra - Additional arguments to the method
   */
  loadAdapter: (
    adapterName: string,
    path: string,
    baseModel?: string,
    extra?: Struct,
  ) => Promise<void>;

  /**
   * UnloadAdapter unloads a previously loaded LoRA adapter.
   *
   * @param adapterName - The adapter to unload
   * @param extra - Additional arguments to the method
   */
  unloadAdapter: (adapterName: string, extra?: Struct) => Promise<void>;
}

/** Concatenates the text parts of a message. */
export const messageText = (message: PartialMessage<Message>): string =>
  (message.content ?? [])
    .map((part) => (part.part?.case === 'text' ? part.part.value : ''))
    .join('');

/** Reads a chat stream to the end and merges its deltas into one assistant message. */
export const collectChat = async (
  stream: AsyncIterable<PlainMessage<ChatResponse>>,
): Promise<ChatResult> => {
  const result = newChatResult();
  for await (const chunk of stream) {
    mergeChatChunk(result, chunk);
  }
  return result;
};

/** Returns an empty reply to merge chunks into with {@link mergeChatChunk}. */
export const newChatResult = (): ChatResult => ({
  model: '',
  content: '',
  reasoning: '',
  toolCalls: [],
  finishReason: undefined,
  usage: undefined,
});

/**
 * Merges one streamed chunk into a reply in place. Tool call fragments with the same index belong
 * to one call, and their argument fragments are concatenated.
 */
export const mergeChatChunk = (result: ChatResult, chunk: PlainMessage<ChatResponse>): void => {
  if (chunk.model) {
    result.model = chunk.model;
  }
  result.content += chunk.contentDelta;
  result.reasoning += chunk.reasoningDelta;
  for (const delta of chunk.toolCallDeltas) {
    let call = result.toolCalls[delta.index];
    while (call === undefined) {
      result.toolCalls.push({ id: '', name: '', arguments: '' });
      call = result.toolCalls[delta.index];
    }
    if (delta.id) {
      call.id = delta.id;
    }
    if (delta.name) {
      call.name = delta.name;
    }
    call.arguments += delta.argumentsDelta;
  }
  if (chunk.finishReason !== FinishReason.UNSPECIFIED) {
    result.finishReason = chunk.finishReason;
  }
  if (chunk.usage) {
    result.usage = chunk.usage;
  }
};

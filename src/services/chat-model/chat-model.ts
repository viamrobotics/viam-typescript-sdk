import type { Struct } from '@bufbuild/protobuf';
import type { Resource } from '../../types';
import type {
  ChatMessage,
  ChatOptions,
  ChatResponseChunk,
  EmbedResult,
  ModelInfo,
  TokenCount,
  Tool,
} from './types';

/**
 * A service that serves one or more large language models: chat completion with tool calling, token
 * counting, embeddings, and hot-swappable LoRA adapters.
 *
 * @example
 *
 * ```ts
 * const chatModel = new VIAM.ChatModelClient(machine, 'my_chat_model');
 *
 * for await (const chunk of chatModel.chat([
 *   { role: VIAM.Role.USER, content: [{ part: { case: 'text', value: 'Hello!' } }] },
 * ])) {
 *   process.stdout.write(chunk.contentDelta);
 * }
 * ```
 *
 * For more information, see [ChatModel
 * API](https://docs.viam.com/reference/apis/services/chat-model/).
 */
export interface ChatModel extends Resource {
  /**
   * Generate the next assistant message for a conversation. The reply is streamed as a series of
   * deltas; the final chunk carries the finish reason and token usage. Callers that do not want
   * streaming can concatenate the deltas.
   *
   * @example
   *
   * ```ts
   * const chatModel = new VIAM.ChatModelClient(machine, 'my_chat_model');
   *
   * let reply = '';
   * for await (const chunk of chatModel.chat([
   *   { role: VIAM.Role.USER, content: [{ part: { case: 'text', value: 'Hello!' } }] },
   * ])) {
   *   reply += chunk.contentDelta;
   * }
   * ```
   *
   * @param messages - The conversation so far, oldest first.
   * @param options - Model, tools, and other optional generation parameters. See
   *   {@link ChatOptions}.
   */
  chat: (
    messages: ChatMessage[],
    options?: ChatOptions,
    extra?: Struct,
  ) => AsyncIterable<ChatResponseChunk>;

  /**
   * List the models this service can serve, including loaded adapters.
   *
   * @example
   *
   * ```ts
   * const chatModel = new VIAM.ChatModelClient(machine, 'my_chat_model');
   * const models = await chatModel.listModels();
   * ```
   */
  listModels: (extra?: Struct) => Promise<ModelInfo[]>;

  /**
   * Count how many prompt tokens the given conversation would use for a model, after the model's
   * chat template is applied. Useful for deciding when to compact a conversation.
   *
   * @example
   *
   * ```ts
   * const chatModel = new VIAM.ChatModelClient(machine, 'my_chat_model');
   * const { tokenCount } = await chatModel.countTokens([
   *   { role: VIAM.Role.USER, content: [{ part: { case: 'text', value: 'Hello!' } }] },
   * ]);
   * ```
   *
   * @param messages - The conversation to count tokens for.
   * @param model - Model whose tokenizer and chat template to use. Empty means the default model.
   * @param tools - Tools to include, since their definitions are part of the prompt.
   */
  countTokens: (
    messages: ChatMessage[],
    model?: string,
    tools?: Tool[],
    extra?: Struct,
  ) => Promise<TokenCount>;

  /**
   * Get an embedding vector for each input text.
   *
   * @example
   *
   * ```ts
   * const chatModel = new VIAM.ChatModelClient(machine, 'my_chat_model');
   * const { embeddings } = await chatModel.embed(['hello world']);
   * ```
   *
   * @param inputs - The texts to embed.
   * @param model - Embedding model to use. Empty means the service's default embedding model.
   * @param dimensions - Truncate output vectors to this many dimensions, for models that support
   *   it.
   */
  embed: (
    inputs: string[],
    model?: string,
    dimensions?: number,
    extra?: Struct,
  ) => Promise<EmbedResult>;

  /**
   * Load a LoRA adapter on top of a base model without restarting the service. Once loaded, the
   * adapter is addressable by its name as a model.
   *
   * @example
   *
   * ```ts
   * const chatModel = new VIAM.ChatModelClient(machine, 'my_chat_model');
   * await chatModel.loadAdapter('my-adapter', '/path/to/adapter');
   * ```
   *
   * @param adapterName - Model id the adapter will be served as.
   * @param path - Location of the adapter weights, as understood by the implementation.
   * @param baseModel - Base model to apply the adapter to. Empty means the default model.
   */
  loadAdapter: (
    adapterName: string,
    path: string,
    baseModel?: string,
    extra?: Struct,
  ) => Promise<void>;

  /**
   * Unload a previously loaded LoRA adapter.
   *
   * @example
   *
   * ```ts
   * const chatModel = new VIAM.ChatModelClient(machine, 'my_chat_model');
   * await chatModel.unloadAdapter('my-adapter');
   * ```
   *
   * @param adapterName - The name of the adapter to unload.
   */
  unloadAdapter: (adapterName: string, extra?: Struct) => Promise<void>;
}

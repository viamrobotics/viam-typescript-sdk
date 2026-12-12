import { Struct, type JsonValue, type PartialMessage } from '@bufbuild/protobuf';
import type { CallOptions, Client } from '@connectrpc/connect';
import { ChatModelService } from '../../gen/service/chatmodel/v1/chatmodel_connect';
import {
  ChatRequest,
  CountTokensRequest,
  EmbedRequest,
  ListModelsRequest,
  LoadAdapterRequest,
  UnloadAdapterRequest,
  type ChatResponse,
  type Message,
  type ModelInfo,
  type Tool,
} from '../../gen/service/chatmodel/v1/chatmodel_pb';
import type { RobotClient } from '../../robot';
import type { Options } from '../../types';
import { doCommandFromClient, getStatusFromClient } from '../../utils';
import type { ChatModel, ChatOptions } from './chat-model';
import type { EmbedResult, TokenCount } from './types';

/**
 * A gRPC-web client for a ChatModel service.
 *
 * @group Clients
 */
export class ChatModelClient implements ChatModel {
  private client: Client<typeof ChatModelService>;
  public readonly name: string;
  private readonly options: Options;
  public callOptions: CallOptions = { headers: {} };

  constructor(client: RobotClient, name: string, options: Options = {}) {
    this.client = client.createServiceClient(ChatModelService);
    this.name = name;
    this.options = options;
  }

  async *chat(
    options: ChatOptions,
    extra = {},
    callOptions = this.callOptions,
  ): AsyncGenerator<ChatResponse, void> {
    const request = new ChatRequest({
      ...options,
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    yield* this.client.chat(request, callOptions);
  }

  async listModels(extra = {}, callOptions = this.callOptions): Promise<ModelInfo[]> {
    const request = new ListModelsRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const response = await this.client.listModels(request, callOptions);
    return response.models;
  }

  async countTokens(
    messages: PartialMessage<Message>[],
    options: { model?: string; tools?: PartialMessage<Tool>[] } = {},
    extra = {},
    callOptions = this.callOptions,
  ): Promise<TokenCount> {
    const request = new CountTokensRequest({
      name: this.name,
      model: options.model,
      messages,
      tools: options.tools,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const response = await this.client.countTokens(request, callOptions);
    return {
      tokenCount: response.tokenCount,
      contextLength: response.contextLength,
    };
  }

  async embed(
    inputs: string[],
    options: { model?: string; dimensions?: number } = {},
    extra = {},
    callOptions = this.callOptions,
  ): Promise<EmbedResult> {
    const request = new EmbedRequest({
      name: this.name,
      model: options.model,
      inputs,
      dimensions: options.dimensions,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const response = await this.client.embed(request, callOptions);
    return {
      embeddings: response.embeddings.map((embedding) => embedding.values),
      usage: response.usage,
    };
  }

  async loadAdapter(
    adapterName: string,
    path: string,
    baseModel = '',
    extra = {},
    callOptions = this.callOptions,
  ): Promise<void> {
    const request = new LoadAdapterRequest({
      name: this.name,
      adapterName,
      path,
      baseModel,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.loadAdapter(request, callOptions);
  }

  async unloadAdapter(
    adapterName: string,
    extra = {},
    callOptions = this.callOptions,
  ): Promise<void> {
    const request = new UnloadAdapterRequest({
      name: this.name,
      adapterName,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    await this.client.unloadAdapter(request, callOptions);
  }

  async getStatus(callOptions = this.callOptions): Promise<JsonValue> {
    return getStatusFromClient(this.client.getStatus, this.name, this.options, callOptions);
  }

  async doCommand(
    command: Struct | Record<string, JsonValue>,
    callOptions = this.callOptions,
  ): Promise<JsonValue> {
    return doCommandFromClient(
      this.client.doCommand,
      this.name,
      command,
      this.options,
      callOptions,
    );
  }
}

import { Struct, type JsonValue } from '@bufbuild/protobuf';
import type { CallOptions, Client } from '@connectrpc/connect';
import { ChatModelService } from '../../gen/service/chatmodel/v1/chatmodel_connect';
import {
  ChatRequest,
  CountTokensRequest,
  EmbedRequest,
  ListModelsRequest,
  LoadAdapterRequest,
  UnloadAdapterRequest,
} from '../../gen/service/chatmodel/v1/chatmodel_pb';
import { type RobotClient } from '../../robot';
import type { Options } from '../../types';
import { doCommandFromClient, getStatusFromClient } from '../../utils';
import type { ChatModel } from './chat-model';
import type { ChatMessage, ChatOptions, ChatResponseChunk, Tool } from './types';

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
    messages: ChatMessage[],
    {
      model = '',
      tools = [],
      toolChoice,
      sampling,
      responseFormat,
      reasoning,
      audioOutput,
    }: ChatOptions = {},
    extra = {},
    callOptions = this.callOptions,
  ): AsyncIterable<ChatResponseChunk> {
    const request = new ChatRequest({
      name: this.name,
      model,
      messages,
      tools,
      toolChoice,
      sampling,
      responseFormat,
      reasoning,
      audioOutput,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    for await (const resp of this.client.chat(request, callOptions)) {
      yield resp;
    }
  }

  async listModels(extra = {}, callOptions = this.callOptions) {
    const request = new ListModelsRequest({
      name: this.name,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    const resp = await this.client.listModels(request, callOptions);
    return resp.models;
  }

  async countTokens(
    messages: ChatMessage[],
    model = '',
    tools: Tool[] = [],
    extra = {},
    callOptions = this.callOptions,
  ) {
    const request = new CountTokensRequest({
      name: this.name,
      model,
      messages,
      tools,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    return this.client.countTokens(request, callOptions);
  }

  async embed(
    inputs: string[],
    model = '',
    dimensions?: number,
    extra = {},
    callOptions = this.callOptions,
  ) {
    const request = new EmbedRequest({
      name: this.name,
      model,
      inputs,
      dimensions,
      extra: Struct.fromJson(extra),
    });

    this.options.requestLogger?.(request);

    return this.client.embed(request, callOptions);
  }

  async loadAdapter(
    adapterName: string,
    path: string,
    baseModel = '',
    extra = {},
    callOptions = this.callOptions,
  ) {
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

  async unloadAdapter(adapterName: string, extra = {}, callOptions = this.callOptions) {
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

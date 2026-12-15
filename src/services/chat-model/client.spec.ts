// @vitest-environment happy-dom

import { createClient, createRouterTransport } from '@connectrpc/connect';
import { Struct } from '@bufbuild/protobuf';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatModelService } from '../../gen/service/chatmodel/v1/chatmodel_connect';
import {
  type ChatRequest,
  ChatResponse,
  type CountTokensRequest,
  CountTokensResponse,
  EmbedResponse,
  FinishReason,
  ListModelsResponse,
  type LoadAdapterRequest,
  LoadAdapterResponse,
  ModelInfo,
  Role,
  UnloadAdapterResponse,
} from '../../gen/service/chatmodel/v1/chatmodel_pb';
import { RobotClient } from '../../robot';
import { collectChat } from './chat-model';
import { ChatModelClient } from './client';
import { messageText, textMessage } from './text-message';

vi.mock('../../robot');

let llm: ChatModelClient;
let lastChat: ChatRequest | undefined;
let lastCount: CountTokensRequest | undefined;
let lastLoad: LoadAdapterRequest | undefined;

describe('ChatModelClient', () => {
  beforeEach(() => {
    const transport = createRouterTransport(({ service }) => {
      service(ChatModelService, {
        chat: async function* chat(req) {
          lastChat = req;
          await Promise.resolve();
          yield new ChatResponse({ model: 'qwen', reasoningDelta: 'hmm' });
          yield new ChatResponse({ contentDelta: 'Looking ' });
          yield new ChatResponse({
            contentDelta: 'it up.',
            toolCallDeltas: [{ index: 0, id: 'c1', name: 'search_mail', argumentsDelta: '{"q":' }],
          });
          yield new ChatResponse({
            toolCallDeltas: [{ index: 0, argumentsDelta: '"rent"}' }],
            finishReason: FinishReason.TOOL_CALLS,
            usage: { promptTokens: 12, completionTokens: 7, totalTokens: 19 },
          });
        },
        listModels: () =>
          new ListModelsResponse({
            models: [
              new ModelInfo({ id: 'qwen', contextLength: 32768, isDefault: true }),
              new ModelInfo({ id: 'me', baseModel: 'qwen', contextLength: 32768 }),
            ],
          }),
        countTokens: (req) => {
          lastCount = req;
          return new CountTokensResponse({ tokenCount: 42, contextLength: 32768 });
        },
        embed: () =>
          new EmbedResponse({
            embeddings: [{ values: [0.5, -0.5] }, { values: [1, 0] }],
            usage: { promptTokens: 3, totalTokens: 3 },
          }),
        loadAdapter: (req) => {
          lastLoad = req;
          return new LoadAdapterResponse();
        },
        unloadAdapter: () => new UnloadAdapterResponse(),
        doCommand: () => ({ result: Struct.fromJson({ ok: true }) }),
      });
    });

    RobotClient.prototype.createServiceClient = vi
      .fn()
      .mockImplementation(() => createClient(ChatModelService, transport));
    llm = new ChatModelClient(new RobotClient('host'), 'llm');
  });

  it('streams chat deltas and collects them into a reply', async () => {
    const result = await collectChat(
      llm.chat({ model: 'qwen', messages: [textMessage(Role.USER, 'rent?')] }),
    );

    expect(lastChat?.name).toBe('llm');
    expect(lastChat?.model).toBe('qwen');
    expect(messageText(lastChat!.messages[0]!)).toBe('rent?');
    expect(result).toStrictEqual({
      model: 'qwen',
      content: 'Looking it up.',
      reasoning: 'hmm',
      toolCalls: [{ id: 'c1', name: 'search_mail', arguments: '{"q":"rent"}' }],
      finishReason: FinishReason.TOOL_CALLS,
      usage: expect.objectContaining({ promptTokens: 12, completionTokens: 7, totalTokens: 19 }),
    });
  });

  it('lists models', async () => {
    const models = await llm.listModels();
    expect(models.map((m) => m.id)).toStrictEqual(['qwen', 'me']);
    expect(models[1]?.baseModel).toBe('qwen');
  });

  it('counts tokens', async () => {
    await expect(
      llm.countTokens([textMessage(Role.USER, 'hi')], { model: 'me' }),
    ).resolves.toMatchObject({ tokenCount: 42, contextLength: 32768 });
    expect(lastCount?.model).toBe('me');
  });

  it('embeds', async () => {
    const result = await llm.embed(['a', 'b c']);
    expect(result.embeddings.map((e) => e.values)).toStrictEqual([
      [0.5, -0.5],
      [1, 0],
    ]);
    expect(result.usage?.promptTokens).toBe(3);
  });

  it('loads and unloads adapters', async () => {
    await llm.loadAdapter('me', 'https://example.com/me.tar.gz');
    expect(lastLoad?.adapterName).toBe('me');
    expect(lastLoad?.path).toBe('https://example.com/me.tar.gz');
    await expect(llm.unloadAdapter('me')).resolves.toBeUndefined();
  });

  it('runs DoCommand', async () => {
    await expect(llm.doCommand({ ping: true })).resolves.toStrictEqual({ ok: true });
  });
});

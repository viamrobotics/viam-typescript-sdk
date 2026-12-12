export { ChatModelClient } from './client';
export type { ChatModel, ChatOptions } from './chat-model';
export { collectChat, mergeChatChunk, messageText, newChatResult } from './chat-model';
export { textMessage } from './text-message';
export type { ChatResult, EmbedResult, TokenCount } from './types';

export {
  FinishReason as ChatFinishReason,
  Role as ChatRole,
  ToolChoiceMode,
} from '../../gen/service/chatmodel/v1/chatmodel_pb';

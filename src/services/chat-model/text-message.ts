import { Message, type Role } from '../../gen/service/chatmodel/v1/chatmodel_pb';

/** Returns a message with a single text part. */
export const textMessage = (role: Role, text: string): Message =>
  new Message({ role, content: [{ part: { case: 'text', value: text } }] });

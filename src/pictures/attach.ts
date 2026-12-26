import type { Message } from "../protocol";
import { described, PICTURE_FILE, type PictureSpec } from "./spec";

type Part = NonNullable<Message["components"]>[number];
const isHead = (part: Part) =>
  part.type === 10 && /^(<a?:\w+:\d+> )?(### |\*\*)/.test(part.content);

/** The message with its picture over the first line; as it was without one. */
export function pictured(message: Message, spec?: PictureSpec): Message {
  const parts = message.components as Part[] | undefined;
  const at = parts?.findIndex(isHead) ?? -1;
  if (!spec || !parts || at < 0 || message.pictures?.length) return message;
  return {
    ...message,
    pictures: [spec],
    components: [
      ...parts.slice(0, at),
      {
        type: 12,
        items: [
          {
            media: { url: `attachment://${PICTURE_FILE}` },
            description: described(spec),
          },
        ],
      },
      ...parts.slice(at),
    ],
  } as Message;
}

/** The message with a small picture beside its first line; as it was without one. */
export function besides(message: Message, spec?: PictureSpec): Message {
  const parts = message.components as Part[] | undefined;
  const at = parts?.findIndex(isHead) ?? -1;
  if (!spec || !parts || at < 0 || message.pictures?.length) return message;
  return {
    ...message,
    pictures: [spec],
    components: parts.map((part, n) =>
      n === at
        ? {
            type: 9,
            components: [part],
            accessory: {
              type: 11,
              media: { url: `attachment://${PICTURE_FILE}` },
              description: described(spec),
            },
          }
        : part,
    ),
  } as Message;
}

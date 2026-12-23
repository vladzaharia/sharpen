import type { Message } from "../../src/protocol";

/** What a stored scene shows, as `scripts/discord-preview.mjs` hands it to the design's kit. */
export interface Shown {
  /** The reader, by the jersey number the design knows him by. */
  me: string;
  /** Unix seconds. */
  now: number;
  place: { kind: "channel" | "dm"; name: string };
  messages: {
    message: Message;
    /** Unix seconds. */
    time: number;
    edited?: boolean;
    private?: boolean;
  }[];
  form?: object;
  /** The bytes of every attachment, as data addresses. */
  files: Record<string, { url: string }>;
  /** Which of the design's people, roles and channels each id of the seed is. */
  people: Record<string, string>;
  roles: Record<string, string>;
  channels: Record<string, { name: string }>;
}

/**
 * A real payload, named after the drawn scene it is laid beside: the design's page and the shot's title, with
 * "Section: " before a title that is drawn twice. The payload is given, or `stored(seed, act)` makes it.
 */
export type Scene = { page: string; title: string } & (
  | { message: Message }
  | { build: () => Promise<Shown> }
);

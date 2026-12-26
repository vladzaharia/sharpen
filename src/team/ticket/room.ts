/**
 * A forum channel for games: each game is a post with the ticket on top. A post is a thread whose first message has
 * the thread's own id, so a row of `posts` that has its post holds that id as its channel and as its message.
 * Kept in kv: the channels known to be forums, each forum's tag ids, and what each post was last called.
 */
import type { Core } from "../../core/module";
import { DiscordError, discordRequest, discordUpload } from "../../discord";
import { COMPONENTS_V2 } from "../../discord-layout";

type Storage = Core["storage"];
type Kv = Pick<Storage, "kv">;

export const FORUM = 15;
const FORUMS = "forum-channels";
const TAGS = "forum-tags:";
const POST = "forum-post:";
const TRY = "forum-try:";
/** When Discord's ids count from, and how far its clock may be behind ours. */
const DISCORD_EPOCH = 1420070400000;
const CLOCK_SLACK = 5000;
const TAG_NAMES = {
  goalie: "Needs a goalie",
  won: "Won",
  lost: "Lost",
} as const;
export type Tag = keyof typeof TAG_NAMES;
/** What every post carries where the forum takes none without a tag. */
const PLAIN = "Game";
const REQUIRE_TAG = 16;
/** What a post is called and tagged; a null name keeps the one it has. */
export type Face = { name: string | null; tags: Tag[] };

/** Discord allows two changes of a thread's name in ten minutes. */
const RENAMES = 2;
const RENAME_WINDOW = 10 * 60_000;
/** A week: the longest a post stays open without a message in it. */
const OPEN_MINUTES = 10080;
/** Discord: unknown channel, unknown message, archived thread, locked thread. */
const POST_CLOSED = [10003, 10008, 50083, 160005];
export const closedPost = (error: unknown) =>
  error instanceof DiscordError && POST_CLOSED.includes(error.code ?? 0);

/** A week without a message puts a post away. Takes it out again and sends once more; refused, the first answer stands. */
export async function reopened<T>(
  token: string,
  thread: string,
  send: () => Promise<T>,
): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (!(error instanceof DiscordError && error.code === 50083)) throw error;
    try {
      await discordRequest(
        "PATCH",
        `/channels/${thread}`,
        { archived: false },
        token,
      );
    } catch (refused) {
      if (!(refused instanceof DiscordError)) throw refused;
      if (refused.status === 429 || refused.status >= 500) throw refused;
      throw error;
    }
    return send();
  }
}

export const isForum = (storage: Kv, channelId: string) =>
  !!storage.kv.get<string[]>(FORUMS)?.includes(channelId);

export const forumsKnown = (storage: Kv) =>
  storage.kv.get<string[]>(FORUMS) ?? [];

/** Records which of the channels just read from Discord are forums. A channel never changes between forum and text. */
export function noteForums(
  storage: Kv,
  channels: readonly { id: string; type?: number; forum?: boolean }[],
) {
  const found = channels
    .filter((channel) => channel.forum || channel.type === FORUM)
    .map((channel) => channel.id);
  const known = storage.kv.get<string[]>(FORUMS) ?? [];
  if (found.some((id) => !known.includes(id)))
    storage.kv.put(FORUMS, [...new Set([...known, ...found])]);
}

export const isForumPost = (post: {
  channel_id: string;
  message_id: string | null;
}) => !!post.message_id && post.channel_id === post.message_id;

type Kept = {
  forum: string;
  name: string;
  tags: Tag[];
  /** When the name was changed, epoch ms. */
  renamed: number[];
  /** A name waits for this moment. */
  wait?: number;
};

export const keptPost = (storage: Kv, thread: string) =>
  storage.kv.get<Kept>(`${POST}${thread}`);

type TagIds = Partial<Record<Tag | "plain", string>>;
const tagIds = (storage: Kv, forum: string, tags: Tag[]) => {
  const ids = storage.kv.get<TagIds>(`${TAGS}${forum}`);
  return [...tags, "plain" as const].flatMap((tag) => ids?.[tag] ?? []);
};

type ForumTag = { id?: string; name: string; moderated?: boolean };

/** The forum's tags by name. Those it lacks are made where the bot may manage the channel; elsewhere the post has none. */
async function readTags(storage: Kv, forum: string, token: string) {
  const path = `/channels/${forum}`;
  const channel = await discordRequest<{
    available_tags?: ForumTag[];
    flags?: number;
  }>("GET", path, undefined, token);
  let tags = channel?.available_tags ?? [];
  const names: [Tag | "plain", string][] = [
    ...(Object.entries(TAG_NAMES) as [Tag, string][]),
    ...((channel?.flags ?? 0) & REQUIRE_TAG
      ? ([["plain", PLAIN]] as ["plain", string][])
      : []),
  ];
  const named = (name: string) =>
    tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
  const missing = names.flatMap(([, name]) => (named(name) ? [] : name));
  if (missing.length && tags.length + missing.length <= 20)
    try {
      const made = await discordRequest<{ available_tags?: ForumTag[] }>(
        "PATCH",
        path,
        { available_tags: [...tags, ...missing.map((name) => ({ name }))] },
        token,
      );
      tags = made?.available_tags ?? tags;
    } catch (error) {
      if (!(error instanceof DiscordError) || error.status === 429) throw error;
    }
  const ids: TagIds = {};
  for (const [tag, name] of names) {
    const found = named(name);
    // A moderated tag needs Manage Threads to set.
    if (found?.id && !found.moderated) ids[tag] = found.id;
  }
  storage.kv.put(`${TAGS}${forum}`, ids);
}

export type Opened = { id: string; attachments?: { id: string }[] };

/**
 * When a row first tried to open its post: `opening` answers what an earlier try wrote, and writes this one.
 * `opened` forgets it.
 */
export function opening(storage: Kv, row: string) {
  const since = storage.kv.get<number>(`${TRY}${row}`);
  if (since === undefined) storage.kv.put(`${TRY}${row}`, Date.now());
  return since;
}
export const opened = (storage: Kv, row: string) =>
  storage.kv.delete(`${TRY}${row}`);

const madeAt = (id: string) => Number(BigInt(id) >> 22n) + DISCORD_EPOCH;

/**
 * A post whose answer was lost: the bot's own open one in this forum, by the same name, made since the first try
 * and held by no one else.
 */
export async function findPost(
  token: string,
  guildId: string,
  botId: string,
  forum: string,
  name: string,
  since: number,
  held: (thread: string) => boolean,
): Promise<Opened | null> {
  const found = await discordRequest<{
    threads?: {
      id: string;
      name: string;
      parent_id?: string;
      owner_id?: string;
    }[];
  }>("GET", `/guilds/${guildId}/threads/active`, undefined, token);
  const post = found?.threads?.find(
    (one) =>
      one.parent_id === forum &&
      one.owner_id === botId &&
      one.name === name &&
      madeAt(one.id) >= since - CLOCK_SLACK &&
      !held(one.id),
  );
  return post ? { id: post.id } : null;
}

export async function openPost(
  storage: Kv,
  token: string,
  forum: string,
  face: { name: string; tags: Tag[] },
  /** The message as a text channel would get it. */
  message: object & { flags?: number },
  file?: Parameters<typeof discordUpload>[3][number],
): Promise<Opened> {
  await readTags(storage, forum, token);
  const { nonce, enforce_nonce, ...first } = message as Record<string, unknown>;
  const payload = {
    name: face.name,
    auto_archive_duration: OPEN_MINUTES,
    applied_tags: tagIds(storage, forum, face.tags),
    message: {
      ...first,
      flags: (message.flags ?? 0) | COMPONENTS_V2,
    },
  };
  const path = `/channels/${forum}/threads`;
  type Made = { id: string; message?: { attachments?: { id: string }[] } };
  const made = await (file
    ? discordUpload<Made>("POST", path, payload, [file], token)
    : discordRequest<Made>("POST", path, payload, token, 10_000));
  if (!made?.id) throw new Error("Missing Discord post ID");
  return { id: made.id, attachments: made.message?.attachments };
}

export const keepPost = (
  storage: Kv,
  thread: string,
  forum: string,
  face: { name: string; tags: Tag[] },
) => storage.kv.put<Kept>(`${POST}${thread}`, { forum, ...face, renamed: [] });

export const forgetPost = (storage: Kv, thread: string) =>
  storage.kv.delete(`${POST}${thread}`);

/** When a waiting name is due, epoch ms. */
export const renameDue = (storage: Kv, thread: string | null) =>
  thread ? keptPost(storage, thread)?.wait : undefined;

/**
 * Brings the post's name and tags up to the game. A third name within ten minutes waits, and only the newest one is
 * sent. A refusal of the right leaves the post as it is; a closed or missing post is thrown.
 */
export async function retitle(
  storage: Kv,
  token: string,
  thread: string,
  face: Face,
) {
  const kept = keptPost(storage, thread);
  if (!kept) return;
  const now = Date.now();
  const renamed = kept.renamed.filter((at) => now - at < RENAME_WINDOW);
  const name = face.name ?? kept.name;
  const rename = name !== kept.name && renamed.length < RENAMES;
  const retag = face.tags.join() !== kept.tags.join();
  const wait =
    name !== kept.name && !rename
      ? (renamed[0] as number) + RENAME_WINDOW
      : undefined;
  const next: Kept = {
    forum: kept.forum,
    name: rename ? name : kept.name,
    tags: face.tags,
    renamed: rename ? [...renamed, now] : renamed,
    ...(wait && { wait }),
  };
  const change = (body: object) =>
    reopened(token, thread, () =>
      discordRequest("PATCH", `/channels/${thread}`, body, token),
    );
  if (rename || retag)
    try {
      await change({
        ...(rename && { name }),
        ...(retag && {
          applied_tags: tagIds(storage, kept.forum, face.tags),
        }),
      }).catch((error) => {
        // A forum that wants a tag keeps the ones it has; the name still changes.
        if (!(error instanceof DiscordError && error.code === 40067 && rename))
          throw error;
        return change({ name });
      });
    } catch (error) {
      if (!(error instanceof DiscordError)) throw error;
      if (closedPost(error)) throw error;
      if (error.status === 429) {
        storage.kv.put<Kept>(`${POST}${thread}`, {
          ...kept,
          wait: now + Math.max(1000, error.retryAfterMs),
        });
        return;
      }
      if (error.status >= 500) throw error;
    }
  storage.kv.put<Kept>(`${POST}${thread}`, next);
}

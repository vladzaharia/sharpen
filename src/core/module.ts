import type { PostRing } from "../discord/rings";
import type { Env } from "../env";
import type { PictureClub } from "../pictures/spec";
import type {
  AllowedMentions,
  Interaction,
  Message,
  MessageRows,
} from "../protocol";
import type { Actor } from "../settings";
import { stickPuckModule } from "../stick-puck/module";
import type { RinkPort } from "../stick-puck/types";
import type { TapsRead } from "../team/coaching/discord-taps";
import type { FeedStatus } from "../team/league/feed";
import type { LeaguePort } from "../team/league/jobs";
import type { FeedResponse } from "../team/league/provider";
import { teamModule } from "../team/module";
import type { Access } from "./access";
import type { Migration } from "./migrations";

/** A row of `posts`. */
export type Post = {
  id: string;
  kind: string;
  channel_id: string;
  message_id: string | null;
  original: string | null;
  expires_at: number;
  publish_at: number;
  revision: number;
  published_revision: number;
  published_phase: string;
  next_attempt: number;
  attempts: number;
  active: number;
  pin: number;
  module: string;
  generation: number;
  repost: number;
  /** The channel a first message is being sent to; cleared once its id is stored. */
  send_channel?: string | null;
  /** The drawing on the message and Discord's id of its file; empty without one. */
  picture_key?: string | null;
  attachment_id?: string | null;
  /** What the post is about: a game's id for what is said about that game. */
  subject?: string | null;
  /** How often its message was deleted by somebody, when it was last written, and a hash of what was sent. */
  lost?: number;
  edited_at?: number | null;
  sent_hash?: string | null;
};

/** Lines and buttons a module adds to the Discord profile card. */
export type ProfileSection = {
  lines: string[];
  buttons: MessageRows[number]["components"];
  /** What the profile shows in places of its own, when a module knows it. */
  card?: {
    plays?: string;
    club?: PictureClub;
    leagueUrl?: string;
    /** The person's own number, null when there is none. Only for themself. */
    phone?: string | null;
    phoneLines: string[];
  };
};

/** What a module may reach in the Workshop that hosts it. */
export interface Core {
  storage: DurableObjectStorage;
  /** `LeagueFeed`, for the tick and the league hook. */
  league?: LeaguePort;
  /** The feed's counts for a Sync Now button, read before the synchronous route; null for any other interaction. */
  syncStatus?: FeedStatus | null;
  /** "Is this you?" of the film a press is about, read or answered before the synchronous route. */
  honeTaps?: TapsRead;
  /** The Worker's bindings, for work that reaches Discord (the league logo emoji). */
  env?: Env;
  /** `RinkFeed`, for the Stick and Puck tick. */
  rinks?: RinkPort;
  /** Answers only the person who pressed, drawing the picture first; absent where nothing can be queued. */
  respond?: (message: Message) => object;
  /** Acknowledges now and answers from the alarm; absent where nothing can be queued. */
  defer?: (job: object) => object;
  /** The presser's own profile, in a server: it is built where profiles are kept. */
  profileCard?: () => Message;
}

export interface PostKind {
  /** True while the post cannot be drawn yet: it stays as published and is asked again in a minute. */
  waits?(core: Core, post: Post): boolean;
  /** A kind with this comes back by itself when its message is deleted once; the second time it stops, and this tells who has to know. */
  deletedTwice?(core: Core, post: Post): void;
  /** The message for this post; null retires it (active = 0). */
  render(core: Core, post: Post): Message | null;
  /** A change forces a re-render. */
  phase(core: Core, post: Post): string;
  /** Future instants (epoch ms) at which the phase changes. */
  edges(core: Core, post: Post): number[];
  /** How a new message of this kind arrives. */
  ring: PostRing | ((core: Core, post: Post) => PostRing);
  /** The game the post is about, in epoch seconds: one that starts soon does not wait for the morning. */
  startsAt?(core: Core, post: Post): number | undefined;
  /** What the game's post in a forum is called and tagged now; a null name keeps the one it has. */
  face?: (
    core: Pick<Core, "storage">,
    post: Post,
  ) => import("../team/ticket/room").Face | null;
  /** Who the first publish may mention; reposts and edits never ping. */
  mentions?(core: Core, post: Post): AllowedMentions;
  /** True to delete the message and post again at this phase change. */
  repost?(core: Core, post: Post): boolean;
}

/** The contract grows per package (design 2.3, 13.4): T02b adds wake, tick, mentions and repost, T06 owns and route, T27 league; profileSection and apps arrive with their packages, each added to the broken stub in test/team-stub.ts. */
export interface Module {
  id: "sharpening" | "team" | "stick-puck";
  /** Run after the core list, isolated per module. */
  migrations: Migration[];
  enabled(core: Core): boolean;
  /** True for the interactions this module answers: its custom id prefix or command name. A throw counts as false. */
  owns(i: Interaction): boolean;
  /** Answers an owned interaction inside handle()'s transaction; a throw fails that interaction only. */
  route(core: Core, i: Interaction, actor: Actor, access: Access): object;
  /** Post kind name to renderer. */
  posts: Record<string, PostKind>;
  /** Epoch ms at which the alarm must run for this module. Isolated: a throw backs off. */
  wake(core: Core): number[];
  /** Alarm work after the sharpening steps. Isolated: a throw backs off and never reaches sharpening. */
  tick(core: Core): Promise<void>;
  /** A league response for one of this module's jobs, in one transaction; a throw rolls it back and `LeagueFeed` retries the delivery. */
  league?(core: Core, jobId: string, response: FeedResponse): void;
  /** Re-checks a queued notice of this module just before it is sent: "drop" deletes it, "wait" leaves it for the time the module has moved it to, and it may rewrite its message. A throw retries the notice with its backoff. */
  noticeReady?(core: Core, noticeId: string): "send" | "drop" | "wait";
  /** A notice of this module was sent, or given up as undeliverable: it is never tried again. */
  noticeDone?(core: Core, noticeId: string): void;
  /** A notice of this module reached Discord as this message (a sent DM, or an edit of one). */
  noticeSent?(
    core: Core,
    noticeId: string,
    userId: string,
    sent: { channelId: string; messageId: string },
  ): void;
  /** Where a notice that edits a sent message goes: "drop" when that message is not known; undefined for a notice that sends a new one. */
  noticeEdit?(
    core: Core,
    noticeId: string,
  ): { channelId: string; messageId: string } | "drop" | undefined;
  /** Lines and buttons for one person's profile card; null adds nothing. Isolated: a throw leaves the card as it was. */
  profileSection?(
    core: Core,
    personId: string,
    access: Access,
  ): ProfileSection | null;
}

/** Modules besides sharpening. */
export const MODULES: Module[] = [teamModule, stickPuckModule];

export function postKinds(modules: Module[]): Map<string, PostKind> {
  const kinds = new Map<string, PostKind>();
  for (const module of modules)
    for (const [name, kind] of Object.entries(module.posts))
      kinds.set(name, kind);
  return kinds;
}

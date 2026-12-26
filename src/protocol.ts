export type MemberStatus = {
  pending?: boolean;
  communication_disabled_until?: string | null;
  user?: { bot?: boolean };
};

/** Why a member may not act just now. It ends by itself or by the member's own doing; they are still in the server. */
export type Pause = "timed-out" | "screening";
const pauseOf = (member: MemberStatus): Pause | undefined => {
  if (Date.parse(member.communication_disabled_until ?? "") > Date.now())
    return "timed-out";
  return member.pending ? "screening" : undefined;
};

/** Discord permits interaction once membership screening and any timeout have ended. */
export const canInteract = (member: MemberStatus) =>
  !member.user?.bot && !pauseOf(member);
/** The pause that alone keeps this member from acting. */
export const pausedMember = (member: MemberStatus) =>
  member.user?.bot ? undefined : pauseOf(member);

export interface Interaction {
  id: string;
  application_id: string;
  token: string;
  type: number;
  guild_id?: string;
  channel_id?: string;
  app_permissions?: string;
  member?: MemberStatus & {
    user: {
      id: string;
      username?: string;
      global_name?: string | null;
      avatar?: string | null;
      bot?: boolean;
    };
    nick?: string;
    roles: string[];
    permissions?: string;
  };
  /** Set instead of `member` in a direct message. */
  user?: {
    id: string;
    username?: string;
    global_name?: string | null;
    avatar?: string | null;
    bot?: boolean;
  };
  message?: {
    id: string;
    flags?: number;
    components?: { type: number; components?: unknown[] }[];
    /** When it was sent, and last edited. */
    timestamp?: string;
    edited_timestamp?: string | null;
  };
  data?: {
    name?: string;
    custom_id?: string;
    /** The person or message a long-press entry was opened on. */
    target_id?: string;
    options?: CommandOption[];
    values?: string[];
    components?: ModalComponent[];
    /** What Discord resolved for the selects of a modal or component: each chosen role or person. */
    resolved?: {
      roles?: Record<string, { id: string; managed?: boolean }>;
      users?: Record<string, NonNullable<Interaction["user"]>>;
      members?: Record<string, { nick?: string | null; roles: string[] }>;
      /** The message a message long-press entry was opened on. */
      messages?: Record<
        string,
        {
          content?: string;
          author?: NonNullable<Interaction["user"]>;
          timestamp?: string;
        }
      >;
    };
  };
}

export interface CommandOption {
  name: string;
  type: number;
  value?: string | number | boolean;
  focused?: boolean;
  options?: CommandOption[];
}
export interface ModalComponent {
  type: number;
  custom_id?: string;
  value?: string;
  values?: string[];
  component?: ModalComponent;
  components?: ModalComponent[];
}

export type MessageRows = import("discord-api-types/v10").APIActionRowComponent<
  import("discord-api-types/v10").APIComponentInMessageActionRow
>[];

export interface Message {
  flags?: number;
  content?: string;
  embeds?: {
    title: string;
    description: string;
    color: number;
    fields: { name: string; value: string; inline?: boolean }[];
    thumbnail?: { url: string };
  }[];
  components?: (
    | MessageRows[number]
    | import("discord-api-types/v10").APIContainerComponent
    | import("discord-api-types/v10").APIMediaGalleryComponent
    | import("discord-api-types/v10").APITextDisplayComponent
    | import("discord-api-types/v10").APISectionComponent
    | import("discord-api-types/v10").APISeparatorComponent
  )[];
  /** Drawings that go with the message as files; never part of what Discord receives. */
  pictures?: import("./pictures/spec").PictureSpec[];
  allowed_mentions: AllowedMentions;
}

/** Only module posts and alerts name roles or users; everything else sends `noMentions`. */
export type AllowedMentions = {
  parse: never[];
  roles?: string[];
  users?: string[];
};

export const noMentions = { parse: [] as never[] };

export function isSnowflake(value: unknown): value is string {
  return typeof value === "string" && /^\d{17,20}$/.test(value);
}

export function avatarHash(value: unknown) {
  return value === null ||
    (typeof value === "string" && /^(a_)?[a-f\d]{32}$/.test(value))
    ? value
    : undefined;
}

/** The Discord CDN picture of a person: their own when they have one, else the default one their id selects. */
export function avatarUrl(id: string, hash?: string | null) {
  if (hash && avatarHash(hash))
    return `https://cdn.discordapp.com/avatars/${id}/${hash}.png?size=128`;
  const index = Number((BigInt(id) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

export function isInteraction(value: unknown): value is Interaction {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<Interaction>;
  if (data.type === 1) return true;
  return (
    (data.type === 2 ||
      data.type === 3 ||
      data.type === 4 ||
      data.type === 5) &&
    isSnowflake(data.id) &&
    isSnowflake(data.application_id) &&
    typeof data.token === "string" &&
    /^[A-Za-z0-9._-]{1,2048}$/.test(data.token) &&
    (!data.member ||
      (isSnowflake(data.member.user?.id) &&
        Array.isArray(data.member.roles) &&
        data.member.roles.every(isSnowflake))) &&
    (!data.user || isSnowflake(data.user.id)) &&
    (!data.data || typeof data.data === "object")
  );
}

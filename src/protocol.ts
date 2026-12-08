export interface Interaction {
  id: string;
  application_id: string;
  token: string;
  type: number;
  guild_id?: string;
  channel_id?: string;
  app_permissions?: string;
  member?: {
    user: { id: string; username?: string; global_name?: string | null };
    nick?: string;
    roles: string[];
    permissions?: string;
  };
  message?: { id: string };
  data?: {
    name?: string;
    custom_id?: string;
    options?: CommandOption[];
    values?: string[];
    components?: ModalComponent[];
  };
}

export interface CommandOption {
  name: string;
  type: number;
  value?: string | number | boolean;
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

export interface Button {
  type: 2;
  style: 1 | 2;
  label: string;
  custom_id: string;
  disabled?: boolean;
}

export interface Message {
  content?: string;
  embeds?: {
    title: string;
    description: string;
    color: number;
    fields: { name: string; value: string; inline?: boolean }[];
    thumbnail?: { url: string };
  }[];
  components?: (
    | { type: 1; components: Button[] }
    | import("discord-api-types/v10").APIActionRowComponent<
        import("discord-api-types/v10").APIStringSelectComponent
      >
  )[];
  allowed_mentions: { parse: never[] };
}

export const noMentions = { parse: [] as never[] };

export function privateReply(content: string) {
  return {
    type: 4,
    data: { content, flags: 64, allowed_mentions: noMentions },
  };
}

export function isSnowflake(value: unknown): value is string {
  return typeof value === "string" && /^\d{17,20}$/.test(value);
}

export function isInteraction(value: unknown): value is Interaction {
  if (!value || typeof value !== "object") return false;
  const data = value as Partial<Interaction>;
  if (data.type === 1) return true;
  return (
    (data.type === 2 || data.type === 3 || data.type === 5) &&
    isSnowflake(data.id) &&
    isSnowflake(data.application_id) &&
    typeof data.token === "string" &&
    /^[A-Za-z0-9._-]{1,2048}$/.test(data.token) &&
    (!data.member ||
      (isSnowflake(data.member.user?.id) &&
        Array.isArray(data.member.roles) &&
        data.member.roles.every(isSnowflake))) &&
    (!data.data || typeof data.data === "object")
  );
}

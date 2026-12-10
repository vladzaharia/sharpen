import {
  alsoPosts,
  GROUP_NAMES,
  hourName,
  KIND_NAMES,
  kindPosts,
  NO_CHANNEL,
  postFailedIn,
  WEEKDAY_NAMES,
} from "../copy";
import type { Core } from "../core/module";
import type { SlotId } from "../core/module-registry";
import { channelOf, resolveChannel } from "../core/slots";
import { InputError } from "../errors";
import type { Settings } from "../settings";
import { DEFAULT_TIMEZONE } from "../zones";
import { packOf } from "./packs";
import { localDate, mondayOf } from "./time";
import {
  DI_KIND,
  GROUP_KEYS,
  type GroupKey,
  type PackId,
  SESSION_KINDS,
  type SessionGroup,
  type SessionKind,
  SP_DAYS,
  SP_HOURS,
  SP_KIND,
} from "./types";

export type SpSettings = {
  area: PackId | null;
  channelId: string | null;
  dropInChannelId: string | null;
  postDay: number;
  postHour: number;
  groups: GroupKey[];
};
export { SP_DAYS, SP_HOURS };

type Row = {
  area: string | null;
  channel_id: string | null;
  drop_in_channel_id: string | null;
  post_day: number;
  post_hour: number;
  group_keys: string;
};

export function spSettings(sql: Pick<SqlStorage, "exec">): SpSettings {
  const row = sql
    .exec<Row>(
      "SELECT area, channel_id, drop_in_channel_id, post_day, post_hour, group_keys FROM sp_settings WHERE id = 1",
    )
    .toArray()[0];
  return {
    area: packOf(row?.area)?.id ?? null,
    channelId: row?.channel_id ?? null,
    dropInChannelId: row?.drop_in_channel_id ?? null,
    postDay: row?.post_day ?? 7,
    postHour: row?.post_hour ?? 18,
    groups: GROUP_KEYS.filter((key) =>
      (JSON.parse(row?.group_keys ?? "[]") as string[]).includes(key),
    ),
  };
}

/** Validates each field it is given and stores the result. */
export function saveSpSettings(
  sql: Pick<SqlStorage, "exec">,
  patch: Partial<SpSettings>,
  actorId: string,
  now: number,
): SpSettings {
  const current = spSettings(sql);
  if (
    patch.groups !== undefined &&
    !(
      Array.isArray(patch.groups) &&
      patch.groups.every((key) => GROUP_KEYS.includes(key))
    )
  )
    throw new InputError("Choose groups from the list.", "groups");
  const next = {
    ...current,
    ...patch,
    groups: GROUP_KEYS.filter((key) =>
      (patch.groups ?? current.groups).includes(key),
    ),
  };
  if (patch.area !== undefined && patch.area !== null && !packOf(patch.area))
    throw new InputError("Choose an area from the list.", "area");
  for (const [value, field] of [
    [patch.channelId, "channelId"],
    [patch.dropInChannelId, "dropInChannelId"],
  ] as const)
    if (
      value !== undefined &&
      value !== null &&
      !(typeof value === "string" && /^\d{17,20}$/.test(value))
    )
      throw new InputError("Choose a text channel.", field);
  if (patch.postDay !== undefined && !SP_DAYS.includes(patch.postDay))
    throw new InputError("Choose Thursday through Monday.", "postDay");
  if (patch.postHour !== undefined && !SP_HOURS.includes(patch.postHour))
    throw new InputError("Choose a time from 6 AM to 11 PM.", "postHour");
  sql.exec(
    `INSERT INTO sp_settings (id, area, channel_id, drop_in_channel_id, post_day, post_hour, group_keys, updated_by, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET area = excluded.area, channel_id = excluded.channel_id,
       drop_in_channel_id = excluded.drop_in_channel_id,
       post_day = excluded.post_day, post_hour = excluded.post_hour, group_keys = excluded.group_keys,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    next.area,
    next.channelId,
    next.dropInChannelId,
    next.postDay,
    next.postHour,
    JSON.stringify(next.groups),
    actorId,
    now,
  );
  return next;
}

export const KIND_SLOTS: Record<SessionKind, SlotId> = {
  "stick-puck": "stick-puck.schedule",
  "drop-in": "stick-puck.dropIn",
};

/** A kind's post channel: its own slot, never a fallback; null posts nothing. */
export const kindChannel = (core: Core, kind: SessionKind): string | null =>
  channelOf(resolveChannel(core, KIND_SLOTS[kind])) || null;

export const spChannel = (core: Core): string | null =>
  kindChannel(core, "stick-puck");

/** Both kinds post, and to one channel. */
export function sharedChannel(core: Core): boolean {
  const channel = spChannel(core);
  return !!channel && channel === kindChannel(core, "drop-in");
}

/** Whether the server posts a session of this group: a plain one always, else only a chosen group. */
export const groupOn = (
  s: SpSettings,
  kind: SessionKind,
  group?: SessionGroup,
) => !group || s.groups.includes(`${kind}:${group}`);

/** The server's zone, for the post day and time. */
export const serverZone = (core: Core): string =>
  core.storage.kv.get<Settings>("settings")?.timeZone ?? DEFAULT_TIMEZONE;

/** Whether this kind's post of this week or later has given up: inactive with its error kept. A transient error is still being retried and does not count. */
function weekFailing(
  core: Core,
  s: SpSettings,
  kind: SessionKind,
  now: number,
) {
  const pack = packOf(s.area);
  const channel = kindChannel(core, kind);
  if (!pack || !channel) return false;
  const monday = mondayOf(localDate(Math.floor(now / 1000), pack.timeZone));
  return (
    core.storage.sql
      .exec(
        "SELECT 1 FROM posts WHERE module = 'stick-puck' AND kind = ? AND channel_id = ? AND subject >= ? AND active = 0 AND last_error IS NOT NULL LIMIT 1",
        kind === "drop-in" ? DI_KIND : SP_KIND,
        channel,
        monday,
      )
      .toArray().length > 0
  );
}

/** What the server will receive, as the settings read says it: each kind's post, or its missing channel, then the groups that also post. */
export function iceReceivesLines(core: Core, now: number): string[] {
  const s = spSettings(core.storage.sql);
  const channels = SESSION_KINDS.map((kind) => kindChannel(core, kind));
  const lines: string[] = [];
  SESSION_KINDS.forEach((kind, i) => {
    const channel = channels[i];
    const name = KIND_NAMES[kind];
    if (!channel) {
      lines.push(`${name} · ${NO_CHANNEL}`);
      return;
    }
    lines.push(
      !s.area
        ? `${name} channel · <#${channel}>`
        : weekFailing(core, s, kind, now)
          ? postFailedIn(name, `<#${channel}>`)
          : kindPosts(
              name,
              WEEKDAY_NAMES[s.postDay] ?? "",
              hourName(s.postHour),
              `<#${channel}>`,
            ),
    );
    const also = s.groups
      .filter((key) => key.startsWith(`${kind}:`))
      .map(
        (key) =>
          GROUP_NAMES[key.slice(kind.length + 1) as keyof typeof GROUP_NAMES],
      );
    if (also.length) lines.push(alsoPosts(name, also));
  });
  return lines;
}

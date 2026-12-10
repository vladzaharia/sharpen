import type { Core } from "../core/module";
import type { SlotId } from "../core/module-registry";
import { channelOf, resolveChannel } from "../core/slots";
import { InputError } from "../errors";
import type { Settings } from "../settings";
import { DEFAULT_TIMEZONE } from "../zones";
import { packOf } from "./packs";
import {
  GROUP_KEYS,
  type GroupKey,
  type PackId,
  type SessionGroup,
  type SessionKind,
} from "./types";

export type SpSettings = {
  area: PackId | null;
  channelId: string | null;
  dropInChannelId: string | null;
  postDay: number;
  postHour: number;
  groups: GroupKey[];
};
/** The hours a post can go out: a US clock change never lands in them, so a stored choice stays valid. */
export const SP_HOURS: readonly number[] = Array.from(
  { length: 18 },
  (_, i) => i + 6,
);
/** ISO weekdays the post can go out on, in the order the form lists them: Thursday through Monday. */
export const SP_DAYS: readonly number[] = [4, 5, 6, 7, 1];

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
  if (patch.area !== undefined && !packOf(patch.area))
    throw new InputError("Choose an area from the list.", "area");
  for (const [value, field] of [
    [patch.channelId, "channel"],
    [patch.dropInChannelId, "dropInChannel"],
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

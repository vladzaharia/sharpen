import type { Core } from "../core/module";
import { InputError } from "../errors";
import type { Settings } from "../settings";
import { DEFAULT_TIMEZONE } from "../zones";
import { packOf } from "./packs";
import type { PackId } from "./types";

export type SpSettings = {
  area: PackId | null;
  channelId: string | null;
  postDay: number;
  postHour: number;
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
  post_day: number;
  post_hour: number;
};

export function spSettings(sql: Pick<SqlStorage, "exec">): SpSettings {
  const row = sql
    .exec<Row>(
      "SELECT area, channel_id, post_day, post_hour FROM sp_settings WHERE id = 1",
    )
    .toArray()[0];
  return {
    area: packOf(row?.area)?.id ?? null,
    channelId: row?.channel_id ?? null,
    postDay: row?.post_day ?? 7,
    postHour: row?.post_hour ?? 18,
  };
}

/** Validates each field it is given and stores the result. */
export function saveSpSettings(
  sql: Pick<SqlStorage, "exec">,
  patch: Partial<SpSettings>,
  actorId: string,
  now: number,
): SpSettings {
  const next = { ...spSettings(sql), ...patch };
  if (patch.area !== undefined && !packOf(patch.area))
    throw new InputError("Choose an area from the list.", "area");
  if (
    patch.channelId !== undefined &&
    !(
      typeof patch.channelId === "string" && /^\d{17,20}$/.test(patch.channelId)
    )
  )
    throw new InputError("Choose a text channel.", "channel");
  if (patch.postDay !== undefined && !SP_DAYS.includes(patch.postDay))
    throw new InputError("Choose Thursday through Monday.", "postDay");
  if (patch.postHour !== undefined && !SP_HOURS.includes(patch.postHour))
    throw new InputError("Choose a time from 6 AM to 11 PM.", "postHour");
  sql.exec(
    `INSERT INTO sp_settings (id, area, channel_id, post_day, post_hour, updated_by, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET area = excluded.area, channel_id = excluded.channel_id,
       post_day = excluded.post_day, post_hour = excluded.post_hour,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    next.area,
    next.channelId,
    next.postDay,
    next.postHour,
    actorId,
    now,
  );
  return next;
}

/** The post channel: the one place that becomes resolveChannel(core, "stick-puck.schedule") with S02a. */
export function spChannel(core: Core): string | null {
  return (
    core.storage.sql
      .exec<{ channel_id: string | null }>(
        "SELECT channel_id FROM sp_settings WHERE id = 1",
      )
      .toArray()[0]?.channel_id ?? null
  );
}

/** The server's zone, for the post day and time. */
export const serverZone = (core: Core): string =>
  core.storage.kv.get<Settings>("settings")?.timeZone ?? DEFAULT_TIMEZONE;

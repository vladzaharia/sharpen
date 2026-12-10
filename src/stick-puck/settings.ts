import {
  alsoPosts,
  hourName,
  KIND_NAMES,
  kindPosts,
  NO_AREA_NO_POSTS,
  NO_CHANNEL,
  NO_RINKS_NO_POSTS,
  postFailedIn,
  SETTING_INVALID,
  WEEKDAY_NAMES,
} from "../copy";
import type { Core } from "../core/module";
import type { SlotId } from "../core/module-registry";
import { channelOf, resolveChannel } from "../core/slots";
import { InputError } from "../errors";
import type { Settings } from "../settings";
import { DEFAULT_TIMEZONE } from "../zones";
import { NAME_MAX, nameKey } from "./groups";
import {
  defaultFollow,
  followedRinks,
  groupKey,
  groupWords,
  packIdOf,
  packOf,
  rinkSource,
} from "./packs/index";
import { localDate, mondayOf } from "./time";
import {
  DI_KIND,
  type Follow,
  type GroupKey,
  NAMED_MAX,
  NAMED_PREFIX,
  type NamedKey,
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
  groups: (GroupKey | NamedKey)[];
  follow: Follow;
};
/** What a save may carry besides the settings: the name of each named key that is on, as the feed gave it (the store sets it, never the client). */
export type SpPatch = Partial<SpSettings> & {
  groupNames?: Record<string, string>;
};
export { SP_DAYS, SP_HOURS };

type Row = {
  area: string | null;
  channel_id: string | null;
  drop_in_channel_id: string | null;
  post_day: number;
  post_hour: number;
  group_keys: string;
  follow: string | null;
};

/** The key of a named switch, or null when the text is not one. */
export const namedKeyOf = (key: unknown): string | null => {
  if (typeof key !== "string" || !key.startsWith(NAMED_PREFIX)) return null;
  const name = key.slice(NAMED_PREFIX.length);
  return name && name.length <= NAME_MAX ? name : null;
};

/** The chosen groups of an area in settings order: its fixed ones, then the named ones by name. None without an area. */
const orderGroups = (
  area: unknown,
  keys: readonly unknown[],
): (GroupKey | NamedKey)[] => [
  ...(packOf(area)?.groups.map(groupKey) ?? []).filter((key): key is GroupKey =>
    keys.includes(key),
  ),
  ...(packOf(area) ? [...new Set(keys)] : [])
    .filter((key): key is NamedKey => namedKeyOf(key) !== null)
    .sort(),
];

/** The stored follows of an area: ids the pack no longer has are dropped, and a row with none or a damaged one is the area's default. */
const parseFollow = (area: unknown, raw: string | null | undefined): Follow => {
  const pack = packOf(area);
  if (!pack || !raw) return defaultFollow(pack);
  let stored: Partial<Follow>;
  try {
    stored = JSON.parse(raw);
  } catch {
    return defaultFollow(pack);
  }
  // A damaged value is the area's default, as a row with none.
  if (typeof stored !== "object" || stored === null || Array.isArray(stored))
    return defaultFollow(pack);
  const only = (list: unknown, known: readonly string[]) =>
    known.filter((id) => Array.isArray(list) && list.includes(id));
  return {
    all: stored.all === true,
    regions: only(
      stored.regions,
      (pack.regions ?? []).map((r) => r.id),
    ),
    rinks: only(
      stored.rinks,
      pack.rinks.map((r) => r.id),
    ),
  };
};

/** The stored switches: a list (older rows) or the keys with the names beside them. */
const parseGroups = (area: unknown, raw: string | undefined) => {
  const stored = JSON.parse(raw ?? "[]") as
    | unknown[]
    | { keys?: unknown[]; names?: Record<string, string> };
  const keys = Array.isArray(stored) ? stored : (stored.keys ?? []);
  const names = Array.isArray(stored) ? {} : (stored.names ?? {});
  return { groups: orderGroups(area, keys), names };
};
/** Only the names of the named keys that are on. */
const namesOn = (
  groups: readonly string[],
  names: Record<string, string>,
): Record<string, string> =>
  Object.fromEntries(
    groups.flatMap((key) => {
      const named = namedKeyOf(key);
      const name = named === null ? undefined : names[named];
      return named !== null && typeof name === "string" ? [[named, name]] : [];
    }),
  );

export function spSettings(sql: Pick<SqlStorage, "exec">): SpSettings {
  const row = sql
    .exec<Row>(
      "SELECT area, channel_id, drop_in_channel_id, post_day, post_hour, group_keys, follow FROM sp_settings WHERE id = 1",
    )
    .toArray()[0];
  const area = packIdOf(row?.area) ?? null;
  const stored = parseGroups(area, row?.group_keys);
  return {
    area,
    channelId: row?.channel_id ?? null,
    dropInChannelId: row?.drop_in_channel_id ?? null,
    postDay: row?.post_day ?? 7,
    postHour: row?.post_hour ?? 18,
    groups: stored.groups,
    follow: parseFollow(area, row?.follow),
  };
}

/** When what is followed last changed, and when the feed was last told since; null before either. */
export function followTimes(sql: Pick<SqlStorage, "exec">): {
  changedAt: number | null;
  syncedAt: number | null;
} {
  const row = sql
    .exec<{ changed: number | null; synced: number | null }>(
      "SELECT follow_changed_at AS changed, follow_synced_at AS synced FROM sp_settings WHERE id = 1",
    )
    .toArray()[0];
  return { changedAt: row?.changed ?? null, syncedAt: row?.synced ?? null };
}

/** The names kept beside the named keys that are on, by key. */
export function spGroupNames(
  sql: Pick<SqlStorage, "exec">,
): Record<string, string> {
  const row = sql
    .exec<Row>("SELECT area, group_keys FROM sp_settings WHERE id = 1")
    .toArray()[0];
  const stored = parseGroups(packIdOf(row?.area), row?.group_keys);
  return namesOn(stored.groups, stored.names);
}

/** Validates each field it is given and stores the result. */
export function saveSpSettings(
  sql: Pick<SqlStorage, "exec">,
  patch: SpPatch,
  actorId: string,
  now: number,
): SpSettings {
  const current = spSettings(sql);
  if (patch.area !== undefined && patch.area !== null && !packOf(patch.area))
    throw new InputError("Choose an area from the list.", "area");
  // The chosen groups belong to the area they were chosen for.
  const area = patch.area === undefined ? current.area : patch.area;
  const pack = packOf(area);
  const moved = area !== current.area;
  if (
    patch.groups !== undefined &&
    !(
      Array.isArray(patch.groups) &&
      pack &&
      patch.groups.length <= pack.groups.length + NAMED_MAX &&
      patch.groups.every(
        (key) =>
          pack.groups.some((g) => groupKey(g) === key) || namedKeyOf(key),
      )
    ) &&
    !(Array.isArray(patch.groups) && patch.groups.length === 0)
  )
    throw new InputError(SETTING_INVALID, "groups");
  const asked = patch.follow;
  if (asked !== undefined) {
    const regionIds = (pack?.regions ?? []).map((r) => r.id);
    const rinkIds = pack?.rinks.map((r) => r.id) ?? [];
    const valid = (list: unknown, known: string[]): list is string[] =>
      Array.isArray(list) &&
      list.length <= known.length &&
      new Set(list).size === list.length &&
      list.every((id) => typeof id === "string" && known.includes(id));
    if (
      !pack ||
      typeof asked !== "object" ||
      asked === null ||
      typeof asked.all !== "boolean" ||
      !valid(asked.regions, regionIds) ||
      !valid(asked.rinks, rinkIds)
    )
      throw new InputError(SETTING_INVALID, "follow");
  }
  const follow: Follow =
    asked && pack
      ? {
          all: asked.all,
          regions: asked.all
            ? []
            : (pack.regions ?? [])
                .map((r) => r.id)
                .filter((id) => asked.regions.includes(id)),
          rinks: asked.all
            ? []
            : pack.rinks
                .map((r) => r.id)
                .filter((id) => asked.rinks.includes(id)),
        }
      : moved
        ? defaultFollow(pack)
        : current.follow;
  const next = {
    ...current,
    ...patch,
    follow,
    groups: orderGroups(area, patch.groups ?? (moved ? [] : current.groups)),
  };
  const groupNames = namesOn(next.groups, {
    ...(moved ? {} : spGroupNames(sql)),
    ...patch.groupNames,
  });
  if (next.groups.filter((key) => namedKeyOf(key)).length > NAMED_MAX)
    throw new InputError(SETTING_INVALID, "groups");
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
  // Only a save that changes what is followed counts as a follow change; a repeated save leaves the time alone.
  const followChanged =
    area !== current.area ||
    JSON.stringify(follow) !== JSON.stringify(current.follow);
  sql.exec(
    `INSERT INTO sp_settings (id, area, channel_id, drop_in_channel_id, post_day, post_hour, group_keys, follow, updated_by, updated_at, follow_changed_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET area = excluded.area, channel_id = excluded.channel_id,
       drop_in_channel_id = excluded.drop_in_channel_id,
       post_day = excluded.post_day, post_hour = excluded.post_hour, group_keys = excluded.group_keys, follow = excluded.follow,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at,
       follow_changed_at = COALESCE(excluded.follow_changed_at, sp_settings.follow_changed_at)`,
    next.area,
    next.channelId,
    next.dropInChannelId,
    next.postDay,
    next.postHour,
    JSON.stringify({ keys: next.groups, names: groupNames }),
    JSON.stringify(next.follow),
    actorId,
    now,
    followChanged ? now : null,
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
  name?: string,
) =>
  !group ||
  s.groups.includes(
    group === "named"
      ? `${NAMED_PREFIX}${nameKey(name ?? "")}`
      : (`${kind}:${group}` as GroupKey),
  );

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
export function iceReceivesLines(
  core: Core,
  now: number,
  names: ReadonlyMap<string, string> = new Map(),
): string[] {
  const s = spSettings(core.storage.sql);
  const kept = spGroupNames(core.storage.sql);
  const channels = SESSION_KINDS.map((kind) => kindChannel(core, kind));
  const pack = packOf(s.area);
  if (!pack) return [NO_AREA_NO_POSTS];
  if (!followedRinks(pack, s).length) return [NO_RINKS_NO_POSTS];
  const lines: string[] = [];
  SESSION_KINDS.forEach((kind, i) => {
    // A kind no followed rink lists posts nothing.
    if (!followedRinks(pack, s).some((r) => rinkSource(r, kind))) return;
    const channel = channels[i];
    const name = KIND_NAMES[kind];
    if (!channel) {
      lines.push(`${name} · ${NO_CHANNEL}`);
      return;
    }
    lines.push(
      weekFailing(core, s, kind, now)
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
      .map((key) => {
        const named = namedKeyOf(key);
        return named === null
          ? groupWords(pack, kind, key.slice(kind.length + 1))
          : (names.get(named) ?? kept[named] ?? named);
      })
      .filter((words): words is string => words !== undefined);
    if (also.length) lines.push(alsoPosts(name, also));
  });
  return lines;
}

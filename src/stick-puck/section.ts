import {
  groupLabel,
  KIND_NAMES,
  postTimeLabel,
  SETTING_INVALID,
  STICK_PUCK_UNAVAILABLE,
} from "../copy";
import type { Core } from "../core/module";
import type { SectionStore } from "../core/sections";
import { InputError } from "../errors";
import { zoneName } from "../zones";
import { nameKey } from "./groups";
import { groupKey, packOf } from "./packs/index";
import { spSnapshot, syncArenaPosts } from "./posts";
import {
  iceReceivesLines,
  namedKeyOf,
  type SpPatch,
  saveSpSettings,
  serverZone,
  spGroupNames,
  spSettings,
} from "./settings";
import { addDays, localDate, mondayOf } from "./time";
import { NAMED_PREFIX, type PackId } from "./types";

/** The named drop-ins of the stored current and next week, by key: the name as the feed gives it. */
function offeredNames(
  core: Core,
  now: number,
  area: PackId | null = spSettings(core.storage.sql).area,
): Map<string, string> {
  const pack = packOf(area);
  const names = new Map<string, string>();
  if (!area || !pack) return names;
  const monday = mondayOf(localDate(Math.floor(now / 1000), pack.timeZone));
  for (const week of [monday, addDays(monday, 7)])
    for (const s of spSnapshot(core, area, week)?.sessions ?? [])
      if (s.group === "named" && s.name && !names.has(nameKey(s.name)))
        names.set(nameKey(s.name), s.name);
  return names;
}

/** The groups to choose from, in words: the fixed ones, then each name offered or already on, by name. */
function groupChoices(core: Core, now: number) {
  const pack = packOf(spSettings(core.storage.sql).area);
  if (!pack) return [];
  const names = offeredNames(core, now);
  for (const [key, name] of Object.entries(spGroupNames(core.storage.sql)))
    if (!names.has(key)) names.set(key, name);
  return [
    ...pack.groups.map((group) => ({
      value: groupKey(group),
      label: groupLabel(KIND_NAMES[group.kind], group.name),
    })),
    ...[...names]
      .sort(([, a], [, b]) => a.localeCompare(b))
      .map(([key, name]) => ({
        value: `${NAMED_PREFIX}${key}`,
        label: groupLabel(KIND_NAMES["drop-in"], name),
      })),
  ];
}

/**
 * The Ice times section's store: its field ids are the stored settings' keys. A save posts what it
 * now allows at once (and re-arms a post that gave up), as the Discord form did; a cleared
 * channel is retired and a changed group edited by the next pass.
 */
export const iceStore: SectionStore = {
  read(core) {
    try {
      return { ...spSettings(core.storage.sql) };
    } catch {
      // The module's tables are missing while it has failed to start.
      throw new InputError(STICK_PUCK_UNAVAILABLE);
    }
  },
  describe: (core, now) => ({
    receives: iceReceivesLines(core, now, offeredNames(core, now)),
    groupChoices: groupChoices(core, now),
    postTimeLabel: postTimeLabel(zoneName(serverZone(core), now)),
  }),
  save(core, values, by) {
    const now = Date.now();
    const asked = (values as SpPatch).groups;
    const current = spSettings(core.storage.sql);
    // Groups belong to the area they were chosen for: a new area starts with none kept.
    const askedArea = (values as SpPatch).area;
    const area = askedArea === undefined ? current.area : askedArea;
    const moved = area !== current.area;
    if (asked) {
      const stored = moved ? [] : (current.groups as string[]);
      const offered = offeredNames(core, now, area);
      for (const key of asked) {
        const named = namedKeyOf(key);
        if (named !== null && !offered.has(named) && !stored.includes(key))
          throw new InputError(SETTING_INVALID, "groups");
      }
    }
    const { groupNames: _ignored, ...rest } = values as SpPatch;
    const patch: SpPatch = rest;
    if (asked) {
      // The names come from what the feed offers now, else the ones kept; never from the request.
      const kept = moved ? {} : spGroupNames(core.storage.sql);
      const offered = offeredNames(core, now, area);
      patch.groupNames = Object.fromEntries(
        asked.flatMap((key) => {
          const named = namedKeyOf(key);
          const name =
            named === null ? undefined : (offered.get(named) ?? kept[named]);
          return named !== null && name !== undefined ? [[named, name]] : [];
        }),
      );
    }
    saveSpSettings(core.storage.sql, patch, by, now);
    syncArenaPosts(core, now, true);
  },
};

import {
  counted,
  groupLabel,
  KIND_NAMES,
  midLine,
  postTimeLabel,
  SETTING_INVALID,
  STICK_PUCK_UNAVAILABLE,
} from "../copy";
import type { Core } from "../core/module";
import type { SectionStore } from "../core/sections";
import { InputError } from "../errors";
import { zoneLabel } from "../zones";
import { nameKey } from "./groups";
import { defaultFollow, followedRinks, groupKey, packOf } from "./packs/index";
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
import { type Follow, NAMED_PREFIX, type PackId, type Rink } from "./types";

/** The named drop-ins of the stored current and next week at the rinks followed, by key: the name as the feed gives it. A save offers the follows it is making. */
function offeredNames(
  core: Core,
  now: number,
  area: PackId | null = spSettings(core.storage.sql).area,
  follow: Follow = spSettings(core.storage.sql).follow,
): Map<string, string> {
  const pack = packOf(area);
  const names = new Map<string, string>();
  if (!area || !pack) return names;
  const followed = new Set(followedRinks(pack, { follow }).map((r) => r.id));
  const monday = mondayOf(localDate(Math.floor(now / 1000), pack.timeZone));
  for (const week of [monday, addDays(monday, 7)])
    for (const s of spSnapshot(core, area, week)?.sessions ?? [])
      if (
        s.group === "named" &&
        s.name &&
        followed.has(s.rinkId) &&
        !names.has(nameKey(s.name))
      )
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
      label: groupLabel(KIND_NAMES[group.kind], midLine(group.name)),
    })),
    ...[...names]
      .sort(([, a], [, b]) => a.localeCompare(b))
      .map(([key, name]) => ({
        value: `${NAMED_PREFIX}${key}`,
        label: groupLabel(KIND_NAMES["drop-in"], name),
      })),
  ];
}

const REGION = "region:";
const RINK = "rink:";

/** The rinks to choose from, in words: each region then its rinks (marked by `parent`), then the rinks of no region. */
function followChoices(area: PackId | null) {
  const pack = packOf(area);
  if (!pack) return [];
  const rinkChoice = (r: Rink, parent?: string) => ({
    value: `${RINK}${r.id}`,
    label: r.name,
    ...(parent ? { parent } : {}),
  });
  const regions = (pack.regions ?? []).flatMap((region) => [
    { value: `${REGION}${region.id}`, label: region.name },
    ...pack.rinks
      .filter((r) => r.region === region.id)
      .map((r) => rinkChoice(r, `${REGION}${region.id}`)),
  ]);
  const known = new Set((pack.regions ?? []).map((r) => r.id));
  return [
    ...regions,
    ...pack.rinks
      .filter((r) => !r.region || !known.has(r.region))
      .map((r) => rinkChoice(r)),
  ];
}

/** What the web ticks for the follows: the chosen regions, and the rinks not already in them; everything is ticked for all. */
function followList(area: PackId | null, follow: Follow): string[] {
  const pack = packOf(area);
  if (!pack) return [];
  const known = new Set((pack.regions ?? []).map((r) => r.id));
  const regions = follow.all ? [...known] : follow.regions;
  return [
    ...(pack.regions ?? [])
      .filter((r) => regions.includes(r.id))
      .map((r) => `${REGION}${r.id}`),
    ...pack.rinks
      .filter(
        (r) =>
          !(r.region && regions.includes(r.region)) &&
          (follow.all || follow.rinks.includes(r.id)),
      )
      .map((r) => `${RINK}${r.id}`),
  ];
}

/** The follows a web list of ticks means; every rink ticked is all of them. */
function followOfList(area: PackId | null, list: unknown): Follow {
  const pack = packOf(area);
  if (!pack || !Array.isArray(list))
    throw new InputError(SETTING_INVALID, "follow");
  const ids = (prefix: string) =>
    list.flatMap((v) =>
      typeof v === "string" && v.startsWith(prefix)
        ? [v.slice(prefix.length)]
        : [],
    );
  const regions = ids(REGION);
  const rinks = ids(RINK);
  if (
    regions.length + rinks.length !== list.length ||
    !regions.every((id) => pack.regions?.some((r) => r.id === id)) ||
    !rinks.every((id) => pack.rinks.some((r) => r.id === id))
  )
    throw new InputError(SETTING_INVALID, "follow");
  const chosen = {
    all: false,
    regions,
    rinks: rinks.filter(
      (id) =>
        !regions.includes(pack.rinks.find((r) => r.id === id)?.region ?? ""),
    ),
  };
  return followedRinks(pack, { follow: chosen }).length === pack.rinks.length
    ? { all: true, regions: [], rinks: [] }
    : chosen;
}

/**
 * The Ice times section's store: its field ids are the stored settings' keys. A save posts what it
 * now allows at once (and re-arms a post that gave up), as the Discord form did; a cleared
 * channel is retired and a changed group edited by the next pass.
 */
export const iceStore: SectionStore = {
  read(core) {
    try {
      const s = spSettings(core.storage.sql);
      return { ...s, follow: followList(s.area, s.follow) };
    } catch {
      // The module's tables are missing while it has failed to start.
      throw new InputError(STICK_PUCK_UNAVAILABLE);
    }
  },
  describe: (core, now) => {
    const settings = spSettings(core.storage.sql);
    const pack = packOf(settings.area);
    return {
      ...(pack
        ? { rinkCount: counted(followedRinks(pack, settings).length, "rink") }
        : {}),
      receives: iceReceivesLines(core, now, offeredNames(core, now)),
      groupChoices: groupChoices(core, now),
      followChoices: followChoices(settings.area),
      postTimeLabel: postTimeLabel(zoneLabel(serverZone(core), now)),
    };
  },
  save(core, values, by) {
    const now = Date.now();
    const asked = (values as SpPatch).groups;
    const current = spSettings(core.storage.sql);
    // Groups belong to the area they were chosen for: a new area starts with none kept.
    const askedArea = (values as SpPatch).area;
    const area = askedArea === undefined ? current.area : askedArea;
    const moved = area !== current.area;
    const {
      groupNames: _ignored,
      follow: askedFollow,
      ...rest
    } = values as Omit<SpPatch, "follow"> & { follow?: unknown };
    const patch: SpPatch = rest;
    // An area that is not the pack's is refused on the area by the save.
    if (askedFollow !== undefined && !(area && !packOf(area)))
      patch.follow = followOfList(area, askedFollow);
    // The names offered are those at the rinks this save follows.
    const follow =
      patch.follow ?? (moved ? defaultFollow(packOf(area)) : current.follow);
    if (asked) {
      const stored = moved ? [] : (current.groups as string[]);
      const offered = offeredNames(core, now, area, follow);
      for (const key of asked) {
        const named = namedKeyOf(key);
        if (named !== null && !offered.has(named) && !stored.includes(key))
          throw new InputError(SETTING_INVALID, "groups");
      }
      // The names come from what the feed offers now, else the ones kept; never from the request.
      const kept = moved ? {} : spGroupNames(core.storage.sql);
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

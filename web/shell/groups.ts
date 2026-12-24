import { PLACE_GROUP_NAMES } from "../../src/copy";
import type { AppId } from "../../src/core/app-names";
import type { GroupId } from "../../src/shell/app";
import {
  type Entry,
  entriesFor,
  groupsFor,
  search,
} from "../../src/shell/directory";
import type { Level } from "../../src/shell/level";

export type Group = { id: GroupId; name: string; entries: Entry[] };

/** Every place in its group, in the order of the app. A group without places is not named. */
export function allGroups(
  app: AppId,
  level: Level | undefined,
  entries: Entry[],
): Group[] {
  const places = entriesFor(entries, level).filter((entry) => !entry.under);
  return groupsFor(app, level).flatMap(({ id, name }) => {
    const own = places.filter((entry) => entry.group === id);
    if (!own.length) return [];
    // Alone it stands without the heading that says what it is an overview of.
    const entries =
      own.length === 1
        ? own.map((entry) =>
            entry.name === "Overview" ? { ...entry, name } : entry,
          )
        : own;
    return [{ id, name, entries }];
  });
}

/** What a search finds, with the group of the best answer first and the others in the order of
 * the app. The best of each group stands first in it. */
export function foundGroups(
  app: AppId,
  level: Level | undefined,
  entries: Entry[],
  answers: Entry[],
  query: string,
): Group[] {
  const found = search(entries, answers, query, level);
  const names = new Map(
    groupsFor(app, level).map(({ id, name }) => [id, name]),
  );
  // An answer may belong to a group that this app does not list, such as a player in Grind.
  for (const { group } of found)
    if (group !== "training" && !names.has(group))
      names.set(group, PLACE_GROUP_NAMES[group]);
  const best = found.find(({ group }) => names.has(group))?.group;
  return [...names]
    .sort(([a], [b]) => Number(b === best) - Number(a === best))
    .flatMap(([id, name]) => {
      const own = found.filter((entry) => entry.group === id);
      return own.length ? [{ id, name, entries: own }] : [];
    });
}

/** The place in the menu of what is open beside: the one whose side names the most of it. A row
 * for `settings` stands for every part that has no row of its own. */
export function besideIn(groups: Group[], side: string | undefined) {
  if (!side) return;
  let best: { entry: Entry; length: number } | undefined;
  for (const entry of groups.flatMap(({ entries }) => entries)) {
    const own = entry.to.startsWith("?")
      ? new URLSearchParams(entry.to).get("side")
      : null;
    if (own && `${side}/`.startsWith(`${own}/`))
      if (own.length > (best?.length ?? 0))
        best = { entry, length: own.length };
  }
  return best?.entry;
}

/** The groups somebody left open, and the group of the place they were in. */
export type Folds = { at: GroupId | undefined; open: GroupId[] };

/** An office is worked in for an hour, so what somebody opens there stays open. */
const several = (app: AppId) => app === "dashboard";

/** Which groups stand open beside the page: as they were left, and always the one of a place
 * just entered. */
export function openGroups(
  app: AppId,
  ids: GroupId[],
  at: GroupId | undefined,
  left: Folds | null,
): GroupId[] {
  const entered = at && left?.at !== at ? [at] : [];
  if (left && (several(app) || !entered.length))
    return ids.filter((id) => left.open.includes(id) || entered.includes(id));
  return at ? [at] : ids.slice(0, 1);
}

/** After a press on a group: elsewhere the others close, in an office they stay. */
export function pressGroup(
  app: AppId,
  open: GroupId[],
  id: GroupId,
): GroupId[] {
  if (open.includes(id)) return open.filter((other) => other !== id);
  return several(app) ? [...open, id] : [id];
}

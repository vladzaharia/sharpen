import { MY_PROFILE } from "../../../src/copy";
import type { AppTeam } from "../../../src/core/apps";
import type { Entry } from "../../../src/shell/directory";
import type { Bar } from "../../../src/shell/places";
import {
  currentDestination,
  groupItems,
  type NavItem,
  officeNavigation,
} from "../../navigation";
import { signFor } from "../../shell/meanings";

type Face = Pick<Entry, "group" | "sign"> & { name?: string; words?: string };

/** Where each page of the office stands in Everything, its sign, and what else people call it.
 * A page is named here once. Who may open it is decided in `officeNavigation`. */
const faces: Record<string, Face> = {
  "/dashboard": {
    group: "games",
    sign: signFor("week"),
    words: "home overview to fix",
  },
  "/games": { group: "games", sign: signFor("games"), words: "schedule" },
  "/league": {
    group: "games",
    sign: signFor("league"),
    words: "league sync import",
  },
  "/league?review": {
    group: "games",
    sign: signFor("changes"),
    words: "decide approve",
  },
  "/league?seasons": { group: "games", sign: signFor("seasons") },
  "/league?upload": {
    group: "games",
    sign: signFor("upload"),
    words: "import schedule",
  },
  "/sync-history": { group: "games", sign: signFor("past") },
  "/rules": {
    group: "games",
    sign: signFor("rulebook"),
    words: "rules signals referee",
  },
  "/people": {
    group: "team",
    sign: signFor("members"),
    words: "roster players members profiles",
  },
  "/teams": { group: "team", sign: signFor("teams") },
  "/suspensions": {
    group: "team",
    sign: signFor("suspensions"),
    words: "discipline",
  },
  "/sessions": {
    group: "sharpening",
    sign: signFor("sessions"),
    words: "schedule import",
  },
  "/hollows": {
    group: "sharpening",
    sign: signFor("hollows"),
    words: "rings stock",
  },
  "/requests": {
    group: "sharpening",
    sign: signFor("requests"),
    words: "requests approve decline",
  },
  "/labels": { group: "sharpening", sign: signFor("labels"), words: "print" },
  "/sessions?reports": {
    group: "sharpening",
    sign: signFor("numbers"),
    words: "export csv",
  },
  "sharpening/booking": { group: "sharpening", sign: signFor("bookings") },
  "sharpening/equipment": { group: "sharpening", sign: signFor("equipment") },
  "offers/": { group: "sharpening", sign: signFor("offers") },
  "sharpening/posts": { group: "sharpening", sign: signFor("posts") },
  "ice-times/rinks": { group: "ice", sign: signFor("rinks") },
  "ice-times/posts": { group: "ice", sign: signFor("weeklyPosts") },
  "/settings": {
    group: "settings",
    sign: signFor("settings"),
    words: "server modules",
  },
  "roles/": { group: "settings", sign: signFor("roles"), words: "permissions" },
  "channels/": {
    group: "settings",
    sign: signFor("channels"),
    words: "discord",
  },
  "time/": { group: "settings", sign: signFor("timeZone") },
  "teams/league": { group: "settings", sign: signFor("feeds") },
  "teams/rulebooks": { group: "settings", sign: signFor("rulebooks") },
  "teams/defaults": { group: "settings", sign: signFor("teamDefaults") },
  "teams/messages": { group: "settings", sign: signFor("messages") },
};
const order = Object.keys(faces);
const keyOf = ({ to, section, part, view }: NavItem) =>
  section
    ? `${section}/${part ?? ""}`
    : view || part
      ? `${to}?${view ?? part}`
      : to;

/** The sign of a place, as in Everything. */
export const signOf = (item: NavItem) => faces[keyOf(item)]?.sign;

/** The office's team list, once it is loaded. */
export type OfficeFacts = {
  players: boolean;
  league: boolean;
  teams: AppTeam[];
  /** League changes waiting for an answer. */
  toDecide?: number;
  /** Syncs that failed, as Sync history lists them. */
  failed?: number;
  suspended?: number;
};

/** Every place of the office that this person may open. */
export function officePlaces(
  who: Parameters<typeof officeNavigation>[0],
  link: (path: string, values?: Record<string, string | undefined>) => string,
  facts?: OfficeFacts,
  /** How many things This week lists under To fix. */
  toFix?: number,
  embedded = false,
): { entries: Entry[]; bar: Bar } {
  const { direct, groups } = officeNavigation(who, facts);
  const items = [...(direct ? [direct] : []), ...groups.flatMap(groupItems)];
  const placed = new Map<string, Entry>();
  for (const item of items) {
    const key = keyOf(item);
    const face = faces[key];
    if (!face) throw new Error(`No place for ${key}`);
    const name = face.name ?? item.label;
    placed.set(key, {
      id: `office ${key}`,
      group: face.group,
      sign: face.sign,
      name,
      to: item.section
        ? link(`/settings/${item.section}`, { part: item.part })
        : link(item.to, {
            view: item.view,
            part: item.part,
            show: item.show,
          }),
      words: face.words,
      ...(item.under && { under: true }),
      ...(key === "/dashboard" &&
        toFix && {
          fact: { text: `${toFix} to fix`, tone: "warn" as const },
        }),
      ...(key === "/suspensions" &&
        !!facts?.suspended && { fact: { text: `${facts.suspended}` } }),
      ...(key === "/teams" &&
        facts?.teams.length && { fact: { text: `${facts.teams.length}` } }),
      // What waits at League: a change to decide first, else what failed in its history.
      ...((key === "/league" || key === "/league?review") &&
        facts?.toDecide && {
          fact: { text: `${facts.toDecide} to decide`, tone: "warn" as const },
        }),
      ...((key === "/sync-history" ||
        (key === "/league" && !facts?.toDecide)) &&
        facts?.failed && {
          fact: { text: `${facts.failed} failed`, tone: "bad" as const },
        }),
    });
  }
  const entries = order.flatMap((key) => {
    const entry = placed.get(key);
    if (!entry) return [];
    if (key !== "/teams" || !facts) return [entry];
    return [
      entry,
      ...facts.teams.map(
        (team): Entry => ({
          id: `office team ${team.id}`,
          group: "team",
          sign: `crest:${team.id}`,
          name: team.name,
          to: link(`/teams/${team.id}`),
        }),
      ),
    ];
  });
  const front = placed.get("/dashboard") ?? placed.get("/sessions");
  const main =
    placed.get("/people") ??
    placed.get("/sessions") ??
    placed.get("/settings") ??
    front;
  const own: Entry = {
    id: "office own",
    group: "team",
    sign: signFor("profile"),
    name: MY_PROFILE,
    to: embedded ? link("/profile") : link("/apps/me"),
  };
  return {
    entries,
    // Its foot says the page's own name: "This week", never "Next".
    bar: { first: front ?? own, next: (front ?? own).to, main: main ?? own },
  };
}

/** The place an address marks, and what its page is called. A page about one person, game or
 * session is `named` by its own heading once that stands. */
export function officeHere(
  who: Parameters<typeof officeNavigation>[0],
  facts: OfficeFacts | undefined,
  entries: Entry[],
  pathname: string,
  search: Parameters<typeof currentDestination>[2] = {},
): { mark: string | null; name: string; named: boolean } {
  const item = currentDestination(
    officeNavigation(who, facts),
    pathname,
    search,
  );
  const team = pathname.match(/^\/teams\/([^/]+)/)?.[1];
  const entry =
    entries.find((entry) => entry.id === `office team ${team}`) ??
    (item && entries.find((entry) => entry.id === `office ${keyOf(item)}`));
  const own = pathname === "/profile" && !search.id;
  return {
    mark: entry?.id ?? null,
    name: own ? MY_PROFILE : (entry?.name ?? "Front Office"),
    named: !own && /^\/(profile$|games\/|events\/)/.test(pathname),
  };
}

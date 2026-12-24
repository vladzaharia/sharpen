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

type Face = Pick<Entry, "group" | "sign"> & { name?: string; words?: string };

/** Where each page of the office stands in Everything, its sign, and what else people call it.
 * A page is named here once. Who may open it is decided in `officeNavigation`. */
const faces: Record<string, Face> = {
  "/dashboard": {
    group: "games",
    sign: "icon:calendar-check",
    name: "This week",
    words: "home overview to fix",
  },
  "/games": { group: "games", sign: "icon:swords", words: "schedule" },
  "/league": { group: "games", sign: "icon:refresh-cw", words: "import" },
  "/league?review": {
    group: "games",
    sign: "icon:shuffle",
    words: "decide approve",
  },
  "/league?seasons": { group: "games", sign: "icon:trophy" },
  "/league?upload": {
    group: "games",
    sign: "icon:upload",
    words: "import schedule",
  },
  "/sync-history": { group: "games", sign: "icon:history" },
  "/rules": { group: "games", sign: "icon:book-open", words: "rulebook" },
  "/players": { group: "team", sign: "icon:users", words: "roster" },
  "/profiles": {
    group: "team",
    sign: "icon:user-round",
    words: "members profiles",
  },
  "/teams": { group: "team", sign: "icon:shield", name: "Teams" },
  "roles/": { group: "team", sign: "icon:key-round", words: "permissions" },
  "/suspensions": { group: "team", sign: "icon:ban" },
  "/sessions": {
    group: "sharpening",
    sign: "icon:calendar-clock",
    words: "schedule import",
  },
  "/hollows": {
    group: "sharpening",
    sign: "icon:circle-dot",
    words: "rings stock",
  },
  "/requests": {
    group: "sharpening",
    sign: "icon:inbox",
    words: "approve decline",
  },
  "/labels": { group: "sharpening", sign: "icon:qr-code", words: "print" },
  "/sessions?reports": {
    group: "sharpening",
    sign: "icon:chart-column",
    words: "export csv",
  },
  "sharpening/booking": { group: "sharpening", sign: "icon:clipboard-list" },
  "sharpening/equipment": { group: "sharpening", sign: "icon:package" },
  "offers/": { group: "sharpening", sign: "icon:ticket" },
  "ice-times/rinks": { group: "ice", sign: "icon:map-pin" },
  "ice-times/posts": { group: "ice", sign: "icon:calendar-plus" },
  "teams/messages": { group: "settings", sign: "icon:message-square" },
  "channels/": { group: "settings", sign: "icon:hash", words: "discord" },
  "sharpening/posts": { group: "settings", sign: "icon:send" },
  "teams/defaults": { group: "settings", sign: "icon:sliders-horizontal" },
  "teams/league": { group: "settings", sign: "icon:link" },
  "teams/rulebooks": { group: "settings", sign: "icon:clipboard-check" },
  "/settings": {
    group: "settings",
    sign: "icon:layout-grid",
    words: "server modules",
  },
  "time/": { group: "settings", sign: "icon:globe" },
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
  /** Those of them that came from a league. */
  leagueFailed?: number;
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
        : link(item.to, { view: item.view, part: item.part }),
      words: face.words,
      ...(key === "/dashboard" &&
        toFix && {
          fact: { text: `${toFix} to fix`, tone: "warn" as const },
        }),
      ...(key === "/suspensions" &&
        !!facts?.suspended && { fact: { text: `${facts.suspended}` } }),
      ...(key === "/teams" &&
        facts?.teams.length && { fact: { text: `${facts.teams.length}` } }),
      ...(key === "/league?review" &&
        facts?.toDecide && {
          fact: { text: `${facts.toDecide} to decide`, tone: "warn" as const },
        }),
      ...(key === "/sync-history" &&
        facts?.failed && {
          fact: { text: `${facts.failed} failed`, tone: "bad" as const },
        }),
      ...(key === "/league" &&
        facts?.leagueFailed && {
          fact: { text: `${facts.leagueFailed} failed`, tone: "bad" as const },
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
    placed.get("/players") ??
    placed.get("/sessions") ??
    placed.get("/settings") ??
    front;
  const own: Entry = {
    id: "office own",
    group: "team",
    sign: "icon:user-round",
    name: "My profile",
    to: embedded
      ? link("/profile")
      : link("/apps", { from: "app", side: "profile" }),
  };
  return {
    entries,
    bar: { next: (front ?? own).to, main: main ?? own },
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

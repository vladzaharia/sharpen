import { BLOCKED_PEOPLE, RULEBOOK, SUBS } from "../../../src/copy";
import type { Entry } from "../../../src/shell/directory";
import type { Level } from "../../../src/shell/level";
import type { Bar } from "../../../src/shell/places";

type Search = Record<string, string | undefined>;

export type RallySnapshot = {
  /** The team shown. Without one only the calendar can be opened. */
  team?: string;
  /** False when the team has no training. */
  coaching: boolean;
  /** The team's next game that takes a lineup, from the day's read. */
  lineup?: { gameId: string; when: string };
  counts?: { players: number; subs: number };
  /** How many people this person blocked, once read. */
  blocked?: number;
  /** The search of the calendar, with its filters. */
  calendar: Search;
  /** An address on this server, with the team. */
  link(path: string, values?: Search): string;
};

const view = (name: string) => `/apps/gameday/team/${name}`;

/** Every place of Rally that this person may open today. */
export function rallyPlaces(
  now: RallySnapshot,
  level: Level | undefined,
): Entry[] {
  const { link } = now;
  const entries: Entry[] = [];
  const add = (
    group: Entry["group"],
    sign: Entry["sign"],
    name: string,
    to: string,
    words: string,
    fact?: string,
  ) =>
    entries.push({
      id: `${group} ${name}`,
      group,
      sign,
      name,
      to,
      words,
      ...(fact !== undefined && { fact: { text: fact } }),
    });

  if (now.lineup)
    add(
      "games",
      "icon:rows-3",
      "Lineup",
      link(`/apps/gameday/${encodeURIComponent(now.lineup.gameId)}`, {
        tab: "lineup",
      }),
      "lines positions replies",
      now.lineup.when,
    );
  add(
    "games",
    "icon:calendar-days",
    "Calendar",
    link(view("calendar"), now.calendar),
    "schedule agenda games events",
  );
  if (!now.team) return entries;
  add(
    "games",
    "icon:book-open",
    RULEBOOK,
    link(view("rules")),
    "rules penalties",
  );
  add(
    "team",
    "icon:users",
    "Players",
    link(view("players")),
    "roster numbers discipline suspensions",
    now.counts && String(now.counts.players),
  );
  add(
    "team",
    "icon:user-plus",
    SUBS,
    link(view("subs")),
    "substitutes find goalie",
    now.counts && String(now.counts.subs),
  );
  add(
    "team",
    "icon:ban",
    BLOCKED_PEOPLE,
    link(view("blocked")),
    "report block unblock",
    now.blocked ? String(now.blocked) : undefined,
  );

  if (now.coaching && level) {
    const hone = (section?: string) => link(view("hone"), { section });
    add("training", "icon:route", "Overview", hone(), "practice drills plan");
    if (level === "plus") {
      add("training", "icon:film", "Reviews", hone("findings"), "film clips");
      add(
        "training",
        "icon:clipboard-list",
        "Coaching",
        hone("coaching"),
        "coach notes",
      );
      add("training", "icon:ticket", "Open ice", hone("ice"), "skate sessions");
      add(
        "training",
        "icon:layers",
        "OnIce practice",
        hone("onice"),
        "drills skating",
      );
      add(
        "training",
        "glyph:goalie-mask",
        "Goalie practice",
        hone("goalies"),
        "goalie drills crease",
      );
    }
  }

  add(
    "settings",
    "icon:sliders-horizontal",
    "Settings",
    link(view("settings")),
    "preferences lineup posts",
  );
  return entries;
}

/**
 * The team that Rally's places, bar and links stand on, never a game's content. The page's own, else
 * the last one of this server, so that a game being read or refused takes no place away. It goes
 * once the server says this person has no such team.
 */
export function standingTeam<T extends { id: string; guildId?: string }>(
  last: T | undefined,
  now: {
    guild: string;
    /** The team the page told, if any. */
    team?: T;
    /** The teams of the day's read, once there is one. */
    teams?: readonly { id: string }[];
    refused: boolean;
  },
): T | undefined {
  if (now.team?.guildId === now.guild) return now.team;
  if (now.refused || last?.guildId !== now.guild) return;
  if (now.teams && !now.teams.some(({ id }) => id === last.id)) return;
  return last;
}

/** The team's lineup when a game takes one, else its calendar. Neither while the day's read, which
 * decides it, is still on its way. */
export function rallyBar(next: string, entries: Entry[], reading = false): Bar {
  const named = (id: string) => entries.find((entry) => entry.id === id);
  const main = named("games Lineup") ?? named("games Calendar");
  if (!main) throw new Error("Rally has no calendar");
  return {
    next,
    main: reading ? undefined : main,
    training: named("training Overview"),
  };
}

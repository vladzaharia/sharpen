import {
  ANNOUNCEMENTS,
  BLOCKED_PEOPLE,
  DUTIES_HEADING,
  RULEBOOK,
  SUBS,
  SUSPENSIONS,
  TEAM_EVENTS,
} from "../../../src/copy";
import type { Entry } from "../../../src/shell/directory";
import type { Level } from "../../../src/shell/level";
import type { Bar } from "../../../src/shell/places";

type Search = Record<string, string | undefined>;

export type RallySnapshot = {
  /** The team shown. Without one only the calendar can be opened. */
  team?: string;
  /** False when the team has no training. */
  coaching: boolean;
  /** The team's next game, from the day's read. */
  game?: {
    id: string;
    name: string;
    when: string;
    /** It has an opponent, so a crest. */
    opponent: boolean;
    lineup: boolean;
    openGoal: boolean;
    roll?: { here: number; total: number };
  };
  counts?: { players: number; subs: number; week: number };
  /** The record of the season, once it is read and has a score. */
  record?: string | null;
  /** Of the next game, once read: its duties, and those nobody holds. */
  duties?: { all: number; open: number };
  /** Announcements made today on the next game. */
  announced?: number;
  /** Team events to come, and people suspended, once their page was read. */
  events?: number;
  suspended?: number;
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
    tone?: "bad" | "warn",
  ) =>
    entries.push({
      id: `${group} ${name}`,
      group,
      sign,
      name,
      to,
      words,
      ...(fact !== undefined && {
        fact: { text: fact, ...(tone && { tone }) },
      }),
    });

  const { game } = now;
  if (game) {
    const page = (tab: string) =>
      link(`/apps/gameday/${encodeURIComponent(game.id)}`, { tab });
    add(
      "games",
      game.opponent ? `crest:${game.id}` : "icon:swords",
      game.name,
      page("game"),
      "game rink time",
      game.when,
    );
    if (game.lineup)
      add(
        "games",
        "icon:rows-3",
        "Lineup",
        page("lineup"),
        "lines positions replies",
        game.openGoal ? "Goal is open" : undefined,
        "bad",
      );
    add(
      "games",
      "icon:clipboard-check",
      "Roll call",
      page("roll"),
      "attendance here",
      game.roll && `${game.roll.here} of ${game.roll.total}`,
    );
    add("games", "icon:trophy", "Wrap-up", page("after"), "score result");
  }
  add(
    "games",
    "icon:calendar-days",
    "Calendar",
    link(view("calendar"), now.calendar),
    "schedule agenda games events",
    now.counts?.week ? `${now.counts.week} this week` : undefined,
  );
  if (!now.team) return entries;
  add(
    "games",
    "icon:chart-column",
    "Season",
    link(view("season")),
    "results leaders record standings",
    now.record ?? undefined,
  );
  if (game)
    add(
      "games",
      "icon:megaphone",
      ANNOUNCEMENTS,
      link(`/apps/gameday/${encodeURIComponent(game.id)}`, { tab: "game" }),
      "post message",
      now.announced ? `${now.announced} today` : undefined,
    );
  add(
    "games",
    "icon:utensils",
    TEAM_EVENTS,
    link(view("events")),
    "party dinner replies",
    now.events ? `${now.events} coming` : undefined,
  );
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
  const { duties } = now;
  add(
    "team",
    "icon:glass-water",
    DUTIES_HEADING,
    link(view("duties")),
    "beer pucks water snacks laundry scorekeeper",
    duties?.all ? (duties.open ? `${duties.open} open` : "All set") : undefined,
    duties?.open ? "warn" : undefined,
  );
  add(
    "team",
    "icon:shield",
    SUSPENSIONS,
    link(view("discipline")),
    "discipline appeal served",
    now.suspended ? String(now.suspended) : undefined,
    "warn",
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
      add(
        "training",
        "icon:coins",
        "Team credits",
        link(view("settings"), { tab: "extra-usage" }),
        "credits rates activity",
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

/** The team's game of `/api/gameday/today`. The server moves on when the wrap-up is done, never at
 * puck drop, so no clock is asked here. */
export const teamGame = <T extends { teamId: string }>(
  games: T[] | undefined,
  team: string | undefined,
) => games?.find((game) => game.teamId === team);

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

import {
  ANNOUNCEMENTS,
  BLOCKED_PEOPLE,
  COACHING,
  DUTIES_HEADING,
  GOALIE_TRAINING,
  OPEN_ICE,
  RULEBOOK,
  SEASON,
  SUBS,
  SUSPENSIONS,
  TEAM_EVENTS,
  TRAINING_TITLES,
} from "../../../src/copy";
import type { Entry } from "../../../src/shell/directory";
import type { Level } from "../../../src/shell/level";
import type { Bar } from "../../../src/shell/places";
import { signFor } from "../../shell/meanings";
import { rollWords } from "./roll-bar";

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
    /** It wears the cone. */
    practice: boolean;
    lineup: boolean;
    openGoal: boolean;
    roll?: { here: number; late?: number; total: number };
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
      game.opponent
        ? `crest:${game.id}`
        : signFor(game.practice ? "practice" : "games"),
      game.name,
      page("game"),
      "game rink time",
      game.when,
    );
    if (game.lineup)
      add(
        "games",
        signFor("lineup"),
        "Lineup",
        page("lineup"),
        "lines positions replies",
        game.openGoal ? "Goal is open" : undefined,
        "bad",
      );
    add(
      "games",
      signFor("rollCall"),
      "Roll call",
      page("roll"),
      "attendance here",
      game.roll && rollWords(game.roll),
    );
    add("games", signFor("wrapUp"), "Wrap-up", page("after"), "score result");
  }
  add(
    "games",
    signFor("calendar"),
    "Calendar",
    link(view("calendar"), now.calendar),
    "schedule agenda games events",
    now.counts?.week ? `${now.counts.week} this week` : undefined,
  );
  if (!now.team) return entries;
  add(
    "games",
    signFor("mySeason"),
    SEASON,
    link(view("season")),
    "results leaders record standings",
    now.record ?? undefined,
  );
  if (game)
    add(
      "games",
      signFor("announcement"),
      ANNOUNCEMENTS,
      link(`/apps/gameday/${encodeURIComponent(game.id)}`, { tab: "game" }),
      "post message",
      now.announced ? `${now.announced} today` : undefined,
    );
  add(
    "games",
    signFor("event"),
    TEAM_EVENTS,
    link(view("events")),
    "party dinner replies",
    now.events ? `${now.events} coming` : undefined,
  );
  add(
    "games",
    signFor("rulebook"),
    RULEBOOK,
    link(view("rules")),
    "rules penalties signals referee",
  );
  add(
    "team",
    signFor("people"),
    "Players",
    link(view("players")),
    "roster numbers discipline suspensions",
    now.counts && String(now.counts.players),
  );
  add(
    "team",
    signFor("subs"),
    SUBS,
    "?side=subs",
    "substitutes find goalie",
    now.counts && String(now.counts.subs),
  );
  const { duties } = now;
  add(
    "team",
    signFor("duties"),
    DUTIES_HEADING,
    link(view("duties")),
    "beer pucks water snacks laundry scorekeeper",
    duties?.all ? (duties.open ? `${duties.open} open` : "All set") : undefined,
    duties?.open ? "warn" : undefined,
  );
  add(
    "team",
    signFor("suspensions"),
    SUSPENSIONS,
    link(view("discipline")),
    "discipline appeal served",
    now.suspended ? String(now.suspended) : undefined,
    "warn",
  );
  add(
    "team",
    signFor("blocked"),
    BLOCKED_PEOPLE,
    "?side=blocked",
    "report block unblock",
    now.blocked ? String(now.blocked) : undefined,
  );

  if (now.coaching && level) {
    const hone = (section?: string) => link(view("hone"), { section });
    add(
      "training",
      signFor("training"),
      "Overview",
      hone(),
      "practice drills plan",
    );
    if (level === "plus") {
      add(
        "training",
        signFor("film"),
        "Reviews",
        hone("findings"),
        "film clips replays scrimmages focus manage",
      );
      const reviews = entries.at(-1);
      // One player's review, the team's and what the film shows are this page too.
      if (reviews)
        reviews.also = [
          "review",
          "players",
          "team",
          "film",
          "watch",
          "scrimmages",
          "replays",
          "focus",
          "video",
          "camera",
        ].map(hone);
      // A goalie's own reviews are reviews, not the goalie's ice time.
      reviews?.also?.push(
        link(view("hone"), { section: "goalies", detail: "findings" }),
      );
      add(
        "training",
        signFor("coaching"),
        COACHING,
        hone("coaching"),
        "coach notes",
      );
      add(
        "training",
        signFor("scouting"),
        "Scouting",
        hone("scouting"),
        "opponent brief head to head",
      );
      // The brief of the next opponent and the two lines beside each other are read from here.
      const scouting = entries.at(-1);
      if (scouting) scouting.also = ["prep", "matchups"].map(hone);
      add(
        "training",
        signFor("openIce"),
        OPEN_ICE,
        hone("ice"),
        "skate sessions",
      );
      add(
        "training",
        signFor("drills"),
        TRAINING_TITLES.onice,
        hone("onice"),
        "drills skating practice plan skills log",
      );
      // Every page of ice time marks this place, not the overview.
      const ice = entries.at(-1);
      if (ice)
        ice.also = [
          "sessions",
          "library",
          "basics",
          "plan",
          "log",
          "shared",
          "development",
          "path",
          "skate",
          "#",
        ].map(hone);
      add(
        "training",
        "glyph:goalie-mask",
        GOALIE_TRAINING,
        hone("goalies"),
        "goalie drills crease",
      );
      // Their list of drills is this place, not everybody's.
      const net = entries.at(-1);
      if (net)
        net.also = [
          link(view("hone"), { section: "library", detail: "goalie" }),
        ];
      add(
        "training",
        signFor("credits"),
        "Team credits",
        "?side=credits",
        "credits rates activity",
      );
    }
  }

  add(
    "settings",
    signFor("settings"),
    "Settings",
    "?side=settings",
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
 * decides it, is still on its way. `training` is where its third place leads while the team's level
 * is not yet known: the name waits, the room does not. */
export function rallyBar(
  next: string,
  entries: Entry[],
  reading = false,
  training?: string,
): Bar {
  const named = (id: string) => entries.find((entry) => entry.id === id);
  const main = named("games Lineup") ?? named("games Calendar");
  if (!main) throw new Error("Rally has no calendar");
  return {
    next,
    main: reading ? undefined : main,
    training:
      named("training Overview") ??
      (training === undefined
        ? undefined
        : {
            id: "training Overview",
            group: "training",
            sign: signFor("training"),
            name: "Overview",
            to: training,
          }),
  };
}

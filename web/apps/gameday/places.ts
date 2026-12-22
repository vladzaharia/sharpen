import { RULEBOOK, SUBS } from "../../../src/copy";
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

  if (now.coaching && level) {
    const hone = (section?: string) => link(view("hone"), { section });
    add("training", "icon:layers", "Overview", hone(), "practice drills plan");
    if (level === "plus") {
      add("training", "icon:film", "Reviews", hone("findings"), "film clips");
      add(
        "training",
        "icon:clipboard-list",
        "Coaching",
        hone("coaching"),
        "coach notes",
      );
      add(
        "training",
        "icon:calendar-clock",
        "Open ice",
        hone("ice"),
        "skate sessions",
      );
      add(
        "training",
        "icon:route",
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

/** The team's lineup when a game takes one, else its calendar. */
export function rallyBar(next: string, entries: Entry[]): Bar {
  const named = (id: string) => entries.find((entry) => entry.id === id);
  const main = named("games Lineup") ?? named("games Calendar");
  if (!main) throw new Error("Rally has no calendar");
  return { next, main, training: named("training Overview") };
}

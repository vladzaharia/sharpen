import type { CrestTeam } from "../../../packages/ui/src";
import {
  BLOCKED_PEOPLE,
  MY_PROFILE,
  OPPONENT_FALLBACK,
  RULEBOOK,
  TRAINING_TITLES,
} from "../../../src/copy";
import { CREDITS_NAME } from "../../../src/credits/catalog";
import type { PlayerGameRow, PlayerHome } from "../../../src/player/views";
import type { Entry } from "../../../src/shell/directory";
import type { Level } from "../../../src/shell/level";
import type { Bar } from "../../../src/shell/places";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";

/** The signs that Stride's places use. The frame draws an unknown one as a pin, so none is allowed. */
type Sign =
  | `crest:${string}`
  | `plate:${string}`
  | "glyph:goalie-mask"
  | `icon:${
      | "ban"
      | "beer"
      | "bell"
      | "book-open"
      | "calendar-days"
      | "chart-column"
      | "clipboard-list"
      | "coins"
      | "compass"
      | "dumbbell"
      | "film"
      | "ice-skate"
      | "key-round"
      | "layers"
      | "map"
      | "map-pin"
      | "package"
      | "route"
      | "sliders-horizontal"
      | "swords"
      | "trending-up"
      | "ticket"
      | "trophy"
      | "user-round"
      | "users"}`;

export type StrideSnapshot = {
  /** Modules of the server. */
  team: boolean;
  sharpening: boolean;
  ice: boolean;
  /** The phone app has the checklists of the bag and the rink. */
  phone: boolean;
  registered: boolean;
  /** Plays for a team, so has duties and credits. */
  rostered: boolean;
  messages: boolean;
  /** How many people this person blocked, once read. */
  blocked?: number;
  number?: string;
  /** The figure of my season, where the frame has read one. */
  season?: string;
  /** The team whose training opens. */
  trainingTeam?: string;
  games: PlayerGameRow[];
  /** What the read of the home page says about a place. */
  facts?: { week?: string; result?: string; duty?: string };
  /** Where this person plays. */
  position?: string;
  /** The day of a game, as the pages say it. */
  when(row: PlayerGameRow): string;
  /** An address on this server. */
  link(path: string, values?: Search): string;
};

/** The next games, from what the home page has read. The calendar has the others. */
export function gamesAhead(home: PlayerHome | undefined): PlayerGameRow[] {
  if (!home) return [];
  const { hero, stream } = home;
  const rows = new Map<string, PlayerGameRow>();
  if (hero && hero.stage !== "final") rows.set(hero.game.id, hero.game);
  for (const item of stream)
    if ("game" in item) rows.set(item.game.id, item.game);
  return [...rows.values()].sort((a, b) => a.startsAt - b.startsAt).slice(0, 3);
}

export const crestsOf = (
  games: PlayerGameRow[],
  crest: (row: PlayerGameRow) => CrestTeam,
) => new Map(games.map((row) => [row.id, crest(row)]));

/** Every place of Stride that this person may open today. */
export function stridePlaces(
  now: StrideSnapshot,
  level: Level | undefined,
): Entry[] {
  const { link, trainingTeam } = now;
  const entries: Entry[] = [];
  const add = (
    group: Entry["group"],
    sign: Sign,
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
      ...(fact && { fact: { text: fact } }),
    });

  for (const row of now.games)
    entries.push({
      id: `game ${row.id}`,
      group: "games",
      sign: `crest:${row.id}`,
      name: row.opponent || OPPONENT_FALLBACK,
      to: link(playerPaths.game.replace("$gameId", encodeURIComponent(row.id))),
      words: "game reply lineup",
      fact: { text: now.when(row) },
    });
  add(
    "games",
    "icon:calendar-days",
    "Calendar",
    link(playerPaths.schedule),
    "schedule agenda month plans events",
    now.facts?.week,
  );
  if (now.team) {
    const games = (segment?: string) => link(playerPaths.games, { segment });
    add(
      "games",
      "icon:trending-up",
      "My season",
      link(playerPaths.profile),
      "stats points card",
      now.season,
    );
    add(
      "games",
      "icon:swords",
      "All games",
      games(),
      "upcoming schedule skip away vacation",
    );
    add(
      "games",
      "icon:trophy",
      "Results",
      games("results"),
      "scores past season",
      now.facts?.result,
    );
    add(
      "games",
      "icon:chart-column",
      "Leaders",
      games("leaders"),
      "stats goals points assists goalies",
    );
    add(
      "games",
      "icon:book-open",
      RULEBOOK,
      link(playerPaths.rules),
      "rules penalties",
    );
  }

  const settings = (tab?: string) => link(playerPaths.settings, { tab });
  add(
    "team",
    now.number ? `plate:${now.number}` : "icon:user-round",
    MY_PROFILE,
    link(playerPaths.profile),
    "number positions phone record jersey sweater",
    now.position,
  );
  if (now.rostered)
    add(
      "team",
      "icon:beer",
      "Duties",
      settings("duties"),
      "beer water pucks snacks laundry",
      now.facts?.duty,
    );
  if (now.team)
    add(
      "team",
      "icon:ban",
      BLOCKED_PEOPLE,
      link(playerPaths.blocked),
      "report block unblock",
      now.blocked ? String(now.blocked) : undefined,
    );

  if (now.sharpening)
    add(
      "ice",
      "icon:ice-skate",
      "My skates",
      link(playerPaths.sharpening),
      "sharpening hollow slot reserve book request",
    );
  if (now.phone) {
    const kit = (kind: string) => link(playerPaths.schedule, { kit: kind });
    add("ice", "icon:package", "Pack my bag", kit("bag"), "gear checklist");
    add("ice", "icon:map-pin", "At the rink", kit("rink"), "locker room");
  }
  if (now.ice)
    add(
      "ice",
      "icon:compass",
      "Find ice",
      link(playerPaths.schedule, { preference: "ice" }),
      "drop in stick and puck open public",
    );
  if (now.team || now.ice)
    add(
      "ice",
      "icon:map",
      "Rink guides",
      link(playerPaths.schedule, { venue: "seattle" }),
      "rinks parking locker rooms directions",
    );

  if (trainingTeam && level) {
    const plus = level === "plus";
    const hone = (section?: string) =>
      link(playerPaths.hone, { team: trainingTeam, section });
    add("training", "icon:route", "Overview", hone(), "practice drills plan");
    if (plus) {
      add("training", "icon:film", "Reviews", hone("findings"), "film clips");
      add(
        "training",
        "icon:clipboard-list",
        "Coaching",
        hone("coaching"),
        "coach notes",
      );
      add("training", "icon:ticket", "Open ice", hone("ice"), "skate sessions");
    }
    add(
      "training",
      "icon:layers",
      TRAINING_TITLES.onice,
      hone("onice"),
      "drills practice skating",
    );
    if (!plus)
      add(
        "training",
        "glyph:goalie-mask",
        "Goalies",
        hone("goalies"),
        "goalie drills crease",
      );
    add(
      "training",
      "icon:dumbbell",
      TRAINING_TITLES.away,
      hone("away"),
      "workout gym strength",
    );
  }
  // With Hone+ the credits stand with it; else they are one of the settings.
  const creditsInHone =
    level === "plus" && !!trainingTeam && now.team && now.rostered;
  if (creditsInHone)
    add(
      "training",
      "icon:coins",
      "Credits",
      link(playerPaths.settings, { tab: "extra-usage", team: trainingTeam }),
      "credits rates activity",
    );

  // Without teams the profile page holds what is left of the settings.
  if (!now.team) return entries;
  add(
    "settings",
    "icon:sliders-horizontal",
    "All settings",
    settings(),
    "preferences theme tours updates phone trips",
  );
  if (now.registered)
    add(
      "settings",
      "icon:user-round",
      "Player",
      settings("player"),
      "positions phone number coaching",
    );
  if (now.messages) {
    add(
      "settings",
      "icon:bell",
      "Discord reminders",
      settings("discord-reminders"),
      "messages alerts notifications",
    );
    add(
      "settings",
      "icon:users",
      "Sub requests",
      settings("subs"),
      "substitute positions available",
    );
  }
  if (now.rostered && !creditsInHone)
    add(
      "settings",
      "icon:coins",
      CREDITS_NAME,
      settings("extra-usage"),
      "credits rates activity",
    );
  add(
    "settings",
    "icon:key-round",
    "Account",
    settings("account"),
    "sign out delete",
  );
  return entries;
}

/** The four of a phone: Next, the calendar, training, and always Everything. */
export function strideBar(
  { link, team }: Pick<StrideSnapshot, "link" | "team">,
  entries: Entry[],
): Bar {
  const main = entries.find(({ name }) => name === "Calendar");
  if (!main) throw new Error("Stride has a calendar");
  const training =
    entries.find(({ group }) => group === "training") ??
    // Its name waits for the team, its room does not.
    (team
      ? {
          id: "training",
          group: "training" as const,
          sign: "icon:route" as const,
          name: "Overview",
          to: link(playerPaths.hone),
        }
      : undefined);
  return { next: link(playerPaths.home), main, training };
}

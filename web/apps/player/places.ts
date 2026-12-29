import type { CrestTeam } from "../../../packages/ui/src";
import {
  BLOCKED_PEOPLE,
  COACHING,
  GOALIE_TRAINING,
  MY_PROFILE,
  OPEN_ICE,
  OPPONENT_FALLBACK,
  REVIEWS,
  RULEBOOK,
  TRAINING_TITLES,
  UPCOMING,
} from "../../../src/copy";
import { CREDITS_NAME } from "../../../src/credits/catalog";
import type { PlayerGameRow, PlayerHome } from "../../../src/player/views";
import type { Entry } from "../../../src/shell/directory";
import type { Level } from "../../../src/shell/level";
import type { Bar } from "../../../src/shell/places";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import { signFor } from "../../shell/meanings";

/** The signs that Stride's places use. The frame draws an unknown one as a pin, so none is allowed. */
type Sign =
  | `crest:${string}`
  | `plate:${string}`
  | "glyph:goalie-mask"
  | ReturnType<typeof signFor>;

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
  /** The training page is open, with or without a team. */
  onTraining?: boolean;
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
      sign: row.kind === "practice" ? signFor("practice") : `crest:${row.id}`,
      name:
        row.kind === "practice"
          ? "Practice"
          : row.opponent || OPPONENT_FALLBACK,
      to: link(playerPaths.game.replace("$gameId", encodeURIComponent(row.id))),
      words: "game reply lineup",
      fact: { text: now.when(row) },
    });
  add(
    "games",
    signFor("calendar"),
    "Calendar",
    link(playerPaths.schedule),
    // Ice to find is a view of the calendar, not a place of its own.
    "schedule agenda month plans events find ice drop in stick and puck open public",
    now.facts?.week,
  );
  if (now.team) {
    const games = (segment?: string) => link(playerPaths.games, { segment });
    add(
      "games",
      signFor("games"),
      UPCOMING,
      games(),
      "upcoming schedule skip away vacation",
    );
    add(
      "games",
      signFor("mySeason"),
      "My season",
      link(playerPaths.profile),
      "stats points card",
      now.season,
    );
    add(
      "games",
      signFor("result"),
      "Results",
      games("results"),
      "scores past season",
      now.facts?.result,
    );
    add(
      "games",
      signFor("leaders"),
      "Leaders",
      games("leaders"),
      "stats goals points assists goalies",
    );
    add(
      "games",
      signFor("rulebook"),
      RULEBOOK,
      link(playerPaths.rules),
      "rules penalties",
    );
  }

  // The page of the season's Team tab, so the menu says what the tab says.
  if (now.team && now.rostered)
    add(
      "team",
      signFor("teams"),
      "Team",
      link(playerPaths.profile, { view: "team" }),
      "roster captain players",
    );
  add(
    "team",
    now.number ? `plate:${now.number}` : signFor("profile"),
    MY_PROFILE,
    link(playerPaths.me),
    "number positions phone record jersey sweater coaching",
    now.position,
  );
  if (now.rostered)
    add(
      "team",
      signFor("duties"),
      "Duties",
      "?side=duties",
      "beer water pucks snacks laundry",
      now.facts?.duty,
    );
  if (now.team)
    add(
      "team",
      signFor("blocked"),
      BLOCKED_PEOPLE,
      "?side=blocked",
      "report block unblock",
      now.blocked ? String(now.blocked) : undefined,
    );

  if (now.sharpening)
    add(
      "ice",
      signFor("skates"),
      "My skates",
      link(playerPaths.sharpening),
      "sharpening hollow slot reserve book request",
    );
  if (now.phone) {
    add(
      "ice",
      signFor("equipment"),
      "Pack my bag",
      "?side=kit/bag",
      "gear checklist",
    );
    add(
      "ice",
      signFor("rinks"),
      "At the rink",
      "?side=kit/rink",
      "locker room",
    );
  }
  if (now.team || now.ice)
    add(
      "ice",
      signFor("guides"),
      "Rink guides",
      link(playerPaths.rinks),
      "rinks parking locker rooms directions",
    );

  if (trainingTeam && level) {
    const plus = level === "plus";
    const hone = (section?: string) =>
      link(playerPaths.hone, { team: trainingTeam, section });
    add(
      "training",
      signFor("training"),
      "Overview",
      hone(),
      "practice drills plan",
    );
    if (plus) {
      add(
        "training",
        signFor("film"),
        REVIEWS,
        hone("findings"),
        "film clips replays scrimmages focus",
      );
      const reviews = entries.at(-1);
      // One player's review, the team's and what the film shows are this page too.
      if (reviews)
        reviews.also = [
          "reviews",
          "review",
          "players",
          "team",
          "film",
          "watch",
          "scrimmages",
          "replays",
          "focus",
          "camera",
        ].map(hone);
      // A goalie's own reviews are reviews, not the goalie's ice time.
      reviews?.also?.push(
        link(playerPaths.hone, {
          team: trainingTeam,
          section: "goalies",
          detail: "findings",
        }),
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
        signFor("openIce"),
        OPEN_ICE,
        hone("ice"),
        "skate sessions",
      );
    }
    add(
      "training",
      signFor("drills"),
      TRAINING_TITLES.onice,
      hone("onice"),
      "drills practice skating plan skills goalie log",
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
        ...(plus ? ["goalies"] : []),
      ].map(hone);
    if (!plus)
      add(
        "training",
        "glyph:goalie-mask",
        GOALIE_TRAINING,
        hone("goalies"),
        "goalie drills crease",
      );
    if (plus)
      add(
        "training",
        signFor("workouts"),
        TRAINING_TITLES.away,
        hone("away"),
        "workout gym strength",
      );
  } else if (now.onTraining)
    // Nobody stands on a place that the menu does not have.
    add(
      "training",
      signFor("training"),
      "Overview",
      link(playerPaths.hone),
      "practice drills plan",
    );
  // With Hone+ the credits stand with it; else they are one of the settings.
  const creditsInHone =
    level === "plus" && !!trainingTeam && now.team && now.rostered;
  if (creditsInHone)
    add(
      "training",
      signFor("credits"),
      "Credits",
      `?side=credits/${trainingTeam}`,
      "credits rates activity",
    );

  // Without teams the profile page holds what is left of the settings.
  if (!now.team) return entries;
  add(
    "settings",
    signFor("settings"),
    "All settings",
    "?side=settings",
    "preferences theme tours updates phone trips account sign out delete",
  );
  if (now.messages) {
    add(
      "settings",
      signFor("notices"),
      "Discord reminders",
      "?side=reminders",
      "messages alerts notifications",
    );
    add(
      "settings",
      signFor("subs"),
      "Sub requests",
      "?side=sub-requests",
      "substitute positions available",
    );
  }
  if (now.rostered && !creditsInHone)
    add(
      "settings",
      signFor("credits"),
      CREDITS_NAME,
      "?side=credits",
      "credits rates activity",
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
          sign: signFor("training"),
          name: "Overview",
          to: link(playerPaths.hone),
        }
      : undefined);
  return { next: link(playerPaths.home), main, training };
}

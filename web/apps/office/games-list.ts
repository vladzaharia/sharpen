import { OPPONENT_FALLBACK, POST_FAILED_LABEL } from "../../../src/copy";
import { dayLabel, gameDateTime } from "../../../src/core/game-clock";
import { resultWords } from "../../../src/core/results";
import type { gamesView, readGame } from "../../../src/team/games";
import { calledOffKey } from "../../team/format";

export type GamesView = ReturnType<typeof gamesView> & {
  timeZone: string;
  csrf: string;
  guildId: string;
};
export type ListedGame = GamesView["games"][number];
export type ListedTeam = GamesView["teams"][number];
export type OpenGame = ReturnType<typeof readGame> & {
  opponentLogo: string | null;
  timeZone: string;
  csrf: string;
  guildId: string;
};

export type Tone = "danger" | "warning" | "quiet";
export type Mark = { word: string; tone: Tone };

const PROBLEMS: Record<string, Mark> = {
  failed: { word: POST_FAILED_LABEL, tone: "danger" },
  held: { word: "League change", tone: "warning" },
  channel: { word: "No channel", tone: "warning" },
};

export const CALLED_OFF = {
  postponed: "Postponed",
  cancelled: "Cancelled",
} as const;

/** What is out of the ordinary about a game, the most pressing first. */
export function marksOf(game: ListedGame): Mark[] {
  const off = calledOffKey(game.status);
  const official = game.result_source === "league" || game.kind === "scrimmage";
  const problem = game.problem && PROBLEMS[game.problem];
  const quiet = (word: string): Mark => ({ word, tone: "quiet" });
  return [
    ...(problem ? [problem] : []),
    ...(off ? [quiet(CALLED_OFF[off])] : []),
    ...(game.kind === "scrimmage" ? [quiet("Scrimmage")] : []),
    ...(game.kind === "playoff" ? [quiet("Playoff")] : []),
    ...(scoreOf(game) && !off && !official ? [quiet("Unofficial")] : []),
  ];
}

export const scoreOf = (game: {
  kind: string;
  goals_for: number | null;
  goals_against: number | null;
}) =>
  game.kind !== "practice" &&
  game.goals_for !== null &&
  game.goals_against !== null
    ? { ours: game.goals_for, theirs: game.goals_against }
    : null;

/** "Won 4–2", "Lost 2–3 OT", or null while there is no score. */
export function resultOf(game: ListedGame) {
  const score = scoreOf(game);
  return (
    score &&
    resultWords(score.ours, score.theirs, {
      status: game.status,
      result: game.result,
      decidedIn: game.decided_in,
    })
  );
}

/** A day of the list, "Sat Dec 26". */
export const dayOf = (seconds: number, now: number, timeZone: string) => ({
  date: gameDateTime(seconds, timeZone).toPlainDate().toString(),
  words: dayLabel(seconds, null, timeZone),
  /** Only when it is another one. It stands under the day, and only there. */
  year:
    gameDateTime(seconds, timeZone).year === gameDateTime(now, timeZone).year
      ? undefined
      : gameDateTime(seconds, timeZone).year,
});

export const crestOf = (
  team:
    | { label_color?: string | null; logo_emoji_id: string | null }
    | undefined,
  name: string,
) => ({
  name,
  colour: team?.label_color ?? undefined,
  logoUrl: team?.logo_emoji_id ? `/team-logos/${team.logo_emoji_id}.png` : null,
});

/** An opponent's crest, the same in the table and in the game's side. */
export const opponentCrest = (
  team: Parameters<typeof crestOf>[0],
  name: string,
  logo: string | null | undefined,
) => {
  const own = crestOf(team, name);
  return { ...own, logoUrl: own.logoUrl ?? logo ?? null };
};

export const opponentOf = (game: OpenGame) =>
  game.opponentTeam?.name || game.opponent || OPPONENT_FALLBACK;

export const noun = (kind: string) =>
  kind === "practice" ? "practice" : "game";

/** Whether a game has begun, by the one reading of the clock the page holds. */
export const started = (startsAt: number, now: number) => startsAt <= now;

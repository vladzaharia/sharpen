import { Temporal } from "@js-temporal/polyfill";
import {
  KEEP_OURS,
  OUTCOME_WORDS,
  RINK_SCHEDULE,
  USE_LEAGUE,
  USE_RINK_SCHEDULE,
} from "../../../src/copy";
import { gameDateTime, zoneExact } from "../../../src/core/game-clock";
import { lateMark } from "../../../src/core/results";
import type { LeagueView } from "../../../src/team/league/page";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError, get, workspaceKey } from "../../client";
import { withServerClock } from "../../session-clock";
import { clock, dayLabel, plural, stamp } from "../../team/format";

export type LeagueData = LeagueView & {
  timeZone: string;
  csrf: string;
  guildId: string;
};
export type LeagueTeam = LeagueData["teams"][number];
export type Held = LeagueData["held"][number];

export const leagueKey = (guild: string) => [
  ...workspaceKey(guild),
  "team-league",
];
export const fetchLeague = (guild: string) => ({
  queryKey: leagueKey(guild),
  queryFn: ({ signal }: { signal: AbortSignal }) =>
    get<LeagueData>("/api/team/league", { guild, signal }).then(
      withServerClock,
    ),
  retry: (count: number, error: Error) =>
    !(error instanceof ApiError && error.status < 500) && count < 2,
});

const STATUS_WORDS: Record<string, string> = {
  scheduled: "Scheduled",
  postponed: "Postponed",
  cancelled: "Cancelled",
  final: "Final",
  forfeit: "Forfeit",
};

/** A league's letters: W, L, T, OTL, SOL. */
const RESULTS: Record<string, string> = {
  W: OUTCOME_WORDS.won,
  L: OUTCOME_WORDS.lost,
  O: OUTCOME_WORDS.lost,
  S: OUTCOME_WORDS.lost,
  T: OUTCOME_WORDS.tied,
};

/** "2026-12-12 20:30" in the league's zone, as seconds. */
const wallSeconds = (value: unknown, zone: string | null) => {
  const [date = "", time = ""] = String(value).split(" ");
  try {
    return (
      Temporal.ZonedDateTime.from(
        `${date}T${time}[${zone ?? DEFAULT_TIMEZONE}]`,
        { disambiguation: "reject", overflow: "reject" },
      ).epochMilliseconds / 1000
    );
  } catch {
    return null;
  }
};

/** Times on one day show the clock; a move to another day shows the day too. */
function heldTimes(row: Held, timeZone: string) {
  const one = row.leagueAt ?? wallSeconds(row.league, row.sourceZone);
  const two = row.startsAt ?? wallSeconds(row.yours, row.sourceZone);
  const sameDay =
    one !== null &&
    two !== null &&
    gameDateTime(one, timeZone)
      .toPlainDate()
      .equals(gameDateTime(two, timeZone).toPlainDate());
  const show = (value: number | null) => {
    if (value === null) return "Not set";
    const label = sameDay
      ? clock(value, timeZone)
      : stamp(value, Date.now() / 1000, timeZone);
    return one !== null &&
      two !== null &&
      zoneExact(one, timeZone) !== zoneExact(two, timeZone)
      ? `${label} ${zoneExact(value, timeZone)}`
      : label;
  };
  return [show(two), show(one)] as [string, string];
}

type Score = {
  for: number | null;
  against: number | null;
  result: string | null;
};
const scoreText = (value: unknown) => {
  const one = value as Score | null;
  if (!one || typeof one.for !== "number" || typeof one.against !== "number")
    return "No score";
  // The league says who won: a forfeit may stand against its digits.
  const word = one.result ? RESULTS[one.result[0] ?? ""] : undefined;
  const late = one.result?.endsWith("OTL")
    ? lateMark("OT")
    : one.result?.endsWith("SOL")
      ? lateMark("SO")
      : "";
  return [word, `${one.for}–${one.against}`, late].filter(Boolean).join(" ");
};

const plain = (value: unknown) =>
  typeof value === "string" && value ? value : "None";

/** A value short enough for a button: "Use 9:20 PM", "Keep 1–4". */
const short = (value: string) =>
  value.length < 9 && value !== "None" && !/^N(o|ot) /.test(value);

export type Change = {
  /** The row's name: what happened, and to which game or player. */
  title: string;
  /** Who or what it is about, as the title of its pane. */
  name: string;
  source: string;
  was?: string;
  now?: string;
  /** What stands beside the two values. */
  rest: string;
  gameTime: string;
  apply: string;
  keep: string;
  /** It takes something away and asks first. */
  asks?: { title: string; line: string };
  /** The two games are one: a pane shows both. */
  merge: boolean;
};

/** One held change in the words of its row, its pane and its question. */
export function changeOf(row: Held, zone: string): Change {
  const rink = row.source === "rink";
  const against = row.opponent || "the game";
  const gameTime =
    row.startsAt === null
      ? "Not set"
      : stamp(row.startsAt, Date.now() / 1000, zone);
  const base = {
    name: row.opponent || row.team || "Game",
    source: rink ? RINK_SCHEDULE : "League",
    gameTime,
    rest: row.startsAt === null ? "" : gameTime,
    apply: rink ? USE_RINK_SCHEDULE : USE_LEAGUE,
    keep: KEEP_OURS,
    merge: false,
  };
  if (row.kind === "roster_removed") {
    const player = row.player || "Player";
    return {
      ...base,
      name: player,
      title: `${player} left the league roster`,
      rest: row.team ?? "",
      apply: "Remove",
      keep: "Keep player",
      asks: {
        title: `Remove ${player} from ${row.team || "the team"}?`,
        line: "No longer on the league roster.",
      },
    };
  }
  if (row.kind === "missing")
    return {
      ...base,
      title: `League dropped ${against}`,
      rest: [base.rest, "Not on the league schedule"]
        .filter(Boolean)
        .join(" · "),
      apply: "Cancel game",
      keep: "Keep game",
      asks: {
        title: `Cancel ${against}?`,
        line: `${gameTime} · Not on the league schedule`,
      },
    };
  if (row.kind === "adopt") {
    const [first, ...others] = row.candidates;
    const league = `League ${gameTime}`;
    return {
      ...base,
      title: others.length
        ? `${against} could be any of ${row.candidates.length}`
        : first
          ? `${against} is there twice`
          : `${against} has no match`,
      rest: others.length
        ? `${league} · ${plural(row.candidates.length, "game")} of ours`
        : first
          ? `Ours ${stamp(first.startsAt, Date.now() / 1000, zone)} · ${league}`
          : league,
      apply: "That's this game",
      keep: "Keep both",
      merge: true,
    };
  }
  const choice = (was: string, now: string) => ({
    was,
    now,
    apply: short(now) ? `Use ${now}` : base.apply,
    keep: short(was) ? `Keep ${was}` : base.keep,
  });
  if (row.kind === "result") {
    const [was, now] = [scoreText(row.yours), scoreText(row.league)];
    return {
      ...base,
      title: `Another score for ${against}`,
      ...choice(was, now),
    };
  }
  if (row.field === "time") {
    const [was, now] = heldTimes(row, zone);
    return {
      ...base,
      title: `${rink ? "Rink" : "League"} moved ${against}`,
      ...choice(was, now),
      rest:
        row.startsAt === null
          ? ""
          : dayLabel(row.startsAt, Date.now() / 1000, zone),
    };
  }
  if (row.field === "status") {
    const league = String(row.league);
    const words = {
      was: STATUS_WORDS[String(row.yours)] ?? "Changed",
      now: STATUS_WORDS[league] ?? "Changed",
    };
    if (league === "postponed")
      return {
        ...base,
        ...words,
        title: `League postponed ${against}`,
        apply: "Postpone",
        keep: "Keep it on",
      };
    if (league === "cancelled")
      return {
        ...base,
        ...words,
        title: `League cancelled ${against}`,
        apply: "Cancel game",
        keep: "Keep it on",
        asks: {
          title: `Cancel ${against}?`,
          line: `${gameTime} · Cancelled by the league`,
        },
      };
    return { ...base, ...words, title: `New status for ${against}` };
  }
  const [was, now] = [plain(row.yours), plain(row.league)];
  if (row.field === "locker_room")
    return { ...base, title: `New room for ${against}`, ...choice(was, now) };
  if (row.field === "rink")
    return {
      ...base,
      title: `${rink ? "Rink" : "League"} moved ${against}`,
      ...choice(was, now),
    };
  if (row.field === "opponent")
    return {
      ...base,
      title: `Another opponent for ${row.team || "the team"}`,
      was,
      now,
    };
  return { ...base, title: `League changed ${against}`, was, now };
}

export type Decided = LeagueData["decided"][number];

/** One decision already taken: the game or player, and what was done. */
export function decidedOf(row: Decided, zone: string) {
  const against = row.opponent || "Game";
  const applied = row.decision === "apply";
  const player = row.player || "Player";
  if (row.kind === "roster_removed")
    return {
      title: `${player} left the league roster`,
      outcome: applied ? "Removed" : "Kept on the team",
    };
  if (row.kind === "missing")
    return {
      title: `League dropped ${against}`,
      outcome: applied ? "Cancelled" : "Kept",
    };
  if (row.kind === "adopt")
    return {
      title: `${against} was there twice`,
      outcome: applied ? "Same game" : "Both kept",
    };
  const theirs = row.rink ? RINK_SCHEDULE : "League";
  const thing =
    row.kind === "result"
      ? "score"
      : (
          { time: "time", rink: "rink", locker_room: "room" } as Record<
            string,
            string
          >
        )[row.field];
  const outcome = !applied
    ? "Ours kept"
    : row.rink
      ? `${theirs} used`
      : thing
        ? `League's ${thing} used`
        : "League's used";
  if (row.kind === "result")
    return { title: [against, row.value].filter(Boolean).join(", "), outcome };
  if (row.field === "time")
    return {
      title:
        row.startsAt === null
          ? against
          : `${against} at ${clock(row.startsAt, zone)}`,
      outcome,
    };
  const value =
    row.field === "status"
      ? (STATUS_WORDS[row.value ?? ""] ?? null)
      : row.value;
  return { title: [against, value].filter(Boolean).join(", "), outcome };
}

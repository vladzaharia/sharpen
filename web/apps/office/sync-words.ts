import type { Temporal } from "@js-temporal/polyfill";
import { gameDateTime } from "../../../src/core/game-clock";
import type { Attempt, SyncSource } from "../../../src/sync-history";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { syncOverview } from "../../office-home";
import { clock, dayLabel, plural } from "../../team/format";
import type { LeagueTeam } from "./league-changes";

/** What a team gets from its league, in the order of the table. */
export const FEEDS = [
  { kind: "schedule-check", word: "Schedule" },
  { kind: "results", word: "Results" },
  { kind: "roster", word: "Roster" },
  { kind: "game-sheet", word: "Game sheets" },
] as const;
export type FeedKind = (typeof FEEDS)[number]["kind"];

/** A league source carries its team and its kind in its id. */
export function sourceParts(id: string) {
  try {
    const parts: unknown = JSON.parse(id);
    if (Array.isArray(parts) && parts.length === 2)
      return {
        team: typeof parts[0] === "string" ? parts[0] : null,
        kind: String(parts[1]),
      };
    if (Array.isArray(parts)) return { team: null, kind: "rink" };
  } catch {}
  return { team: null, kind: id };
}

/** What failed, as Sync history lists it, and how much of that came from a league. */
export function failedSyncs(history: readonly SyncSource[]) {
  const rows = syncOverview(history).sources.filter(
    (row) => row.status === "Failed",
  );
  const league = rows.filter(
    (row) => !["rink", "members"].includes(sourceParts(row.id).kind),
  );
  return { failed: rows.length, leagueFailed: league.length };
}

export const feedOf = (
  sources: readonly SyncSource[] | undefined,
  team: string,
  kind: FeedKind,
) => sources?.find((row) => row.id === JSON.stringify([team, kind]));

/** The name of a source's work: the short word of the table, or the server's own. */
export const taskWord = (source: Pick<SyncSource, "id" | "task">) =>
  FEEDS.find((feed) => feed.kind === sourceParts(source.id).kind)?.word ??
  source.task;

/** "4:48 PM", "Sun 11:52 PM" within the week, "Dec 7, 4:48 PM" before it. */
export function moment(
  seconds: number,
  now: number,
  zone = DEFAULT_TIMEZONE,
  today = "",
) {
  const time = clock(seconds, zone);
  const [day, current] = [seconds, now].map((at) =>
    gameDateTime(at, zone).toPlainDate(),
  ) as [Temporal.PlainDate, Temporal.PlainDate];
  const ago = day.until(current).total({ unit: "day" });
  if (ago === 0) return today ? `${today} ${time}` : time;
  const [weekday = "", ...date] = dayLabel(seconds, zone).split(" ");
  return ago > 0 && ago < 7
    ? `${weekday.replace(",", "")} ${time}`
    : `${date.join(" ")}, ${time}`;
}

export type FeedState = {
  /** An exception in a word. A plain update has none. */
  word?: string;
  tone?: "danger" | "warning";
  at?: number;
  reason?: string;
};

/** Where one feed of a team stands. What the league page says of the team counts for its schedule. */
export function feedState(
  team: Pick<LeagueTeam, "problem" | "lastSync">,
  kind: FeedKind,
  source: SyncSource | undefined,
  time: (seconds: number) => string,
): FeedState {
  const latest: Attempt | undefined = source?.attempts[0];
  const at = latest && latest.at / 1000;
  const reason = latest?.reason;
  const own = kind === "schedule-check" ? team.problem : null;
  if (own?.kind === "stale")
    return { word: "Stale", tone: "warning", at: team.lastSync ?? at, reason };
  if (latest?.outcome === "Failed" || (!latest && own?.kind === "failed"))
    return { word: "Failed", tone: "danger", at, reason };
  if (latest?.outcome === "Retrying" || own?.kind === "retrying") {
    const next =
      own?.kind === "retrying"
        ? own.at
        : latest?.retryAt && latest.retryAt / 1000;
    return {
      word: next ? `Retrying ${time(next)}` : "Retrying",
      tone: "warning",
      reason,
    };
  }
  if (latest?.outcome === "Skipped")
    return { word: "Skipped", tone: "warning", at, reason };
  if (latest) return { at };
  if (source?.unavailable) return { word: "Unavailable" };
  if (kind === "schedule-check" && team.lastSync) return { at: team.lastSync };
  return {};
}

/** A team's league in a list: what is wrong, else when it was last read. */
export function leagueState(
  team: Parameters<typeof feedState>[0] | undefined,
  time: (seconds: number) => string,
) {
  if (!team) return null;
  const { word, tone, at } = feedState(team, "schedule-check", undefined, time);
  if (word) return { words: word, tone };
  return at ? { words: `Updated ${time(at)}` } : null;
}

/** The line of a team where its feeds have no columns: the worst of them. */
export function worst(states: readonly { word: string; state: FeedState }[]) {
  const rank = ({ state }: { state: FeedState }) =>
    state.tone === "danger" ? 0 : state.tone === "warning" ? 1 : 2;
  return states.reduce<(typeof states)[number] | undefined>(
    (first, next) => (!first || rank(next) < rank(first) ? next : first),
    undefined,
  );
}

/** "20 attempts, 2 failed", spoken in place of the bars. */
export function traceWords(attempts: readonly Attempt[]) {
  const count = (outcome: Attempt["outcome"]) =>
    attempts.filter((one) => one.outcome === outcome).length;
  return [
    plural(attempts.length, "attempt"),
    ...(["Failed", "Retrying", "Skipped"] as const).flatMap((outcome) =>
      count(outcome) ? [`${count(outcome)} ${outcome.toLowerCase()}`] : [],
    ),
  ].join(", ");
}

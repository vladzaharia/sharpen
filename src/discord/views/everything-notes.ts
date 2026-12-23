/**
 * What each line of Everything says about the person: a fact, nothing where there is none, or false
 * where they have nothing in it and the line is left out.
 */
import {
  DUTY_NAMES,
  POSITION_NAMES,
  REMINDER_LEVELS,
  SUB_REQUEST_WORDS,
} from "../../copy";
import type { TeamContext } from "../../team/discord-controls";
import { dutiesOn, dutyOptIns } from "../../team/duties";
import { playerPrefs } from "../../team/player-prefs";
import {
  playerKind,
  rankedPositions,
  skaterPositions,
} from "../../team/positions";
import { reminderLevel } from "../../team/reminders";
import { rulebooks } from "../../team/rules/discord";
import { currentSeason, leaders, myStats } from "../../team/stats";
import type { Seat } from "./private";
import { changedNote } from "./what-changed";

const PLACES = [
  "first",
  "second",
  "third",
  "fourth",
  "fifth",
  "sixth",
  "seventh",
  "eighth",
  "ninth",
  "tenth",
];
const place = (at: number) =>
  PLACES[at] ??
  `${at + 1}${["st", "nd", "rd"][((((at + 1) % 100) - 20) % 10) - 1] ?? "th"}`;
const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
const listed = (words: string[]) =>
  words
    .map((word, at) => (at ? word.toLowerCase() : word))
    .join(", ")
    .replace(/, ([^,]*)$/, " and $1");

export function everythingNotes(
  context: TeamContext,
  mine: Seat,
): Partial<Record<string, string | false>> {
  const sql = context.core.storage.sql;
  const { personId } = mine;
  const teams = sql
    .exec<{ id: string }>(
      "SELECT id FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray()
    .filter((team) => mine.who.rank(team.id));
  const team = teams[0]?.id ?? "";
  const season = currentSeason(sql, team);
  const stats = myStats(sql, personId);
  const sheet = leaders(sql, team, season);
  const at = sheet.points.findIndex((row) => row.personId === personId);
  const kind = playerKind(sql, personId, team);
  const ranked = rankedPositions(kind, skaterPositions(sql, personId, team));
  const number = sql
    .exec<{ number: string | null }>(
      "SELECT number FROM people WHERE id = ?",
      personId,
    )
    .toArray()[0]?.number;
  const hollow = sql
    .exec<{ preferred_hollow: string | null }>(
      "SELECT preferred_hollow FROM profiles WHERE discord_id = ?",
      context.actor.id,
    )
    .toArray()[0]?.preferred_hollow;
  const profile = [
    number ? `Number ${number}` : "",
    hollow ? `hollow ${hollow}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const duties = [
    ...new Set(dutyOptIns(sql, personId).flatMap((one) => one.duties)),
  ].map((duty) => DUTY_NAMES[duty]);
  const level = reminderLevel(sql, personId);
  const books = rulebooks(context.core, context.dm).titles;
  return {
    stats: stats.games
      ? `${count(stats.goals, "goal")}, ${count(stats.assists, "assist")} in ${count(stats.games, "game")}`
      : false,
    leaders:
      sheet.points.length || sheet.goalies.length
        ? at < 0
          ? ""
          : `You are ${place(at)} in points`
        : false,
    changed: changedNote(context, mine),
    profile: profile.charAt(0).toUpperCase() + profile.slice(1),
    ranks:
      kind === "goalie"
        ? POSITION_NAMES.G
        : ranked
            .map(({ position }, i) =>
              i
                ? POSITION_NAMES[position].toLowerCase()
                : POSITION_NAMES[position],
            )
            .join(", then "),
    "sub-prefs": SUB_REQUEST_WORDS[playerPrefs(sql, personId).subRequests],
    reminders:
      level === "all"
        ? "Everything about your games"
        : REMINDER_LEVELS.find((one) => one.value === level)?.description,
    duties: teams.some((one) => dutiesOn(sql, one.id).length)
      ? listed(duties)
      : false,
    rules: books.length ? books.join(", ") : false,
  };
}

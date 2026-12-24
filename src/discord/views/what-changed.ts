/** What changed in a player's own games since they last looked: moved, called off, lineup, duty. */

import { DUTY_NAMES } from "../../copy";
import type { EmojiName } from "../../emojis";
import { escapeMarkdown } from "../../markdown";
import type { TeamContext, TeamHandler } from "../../team/discord-controls";
import type { Duty } from "../../team/duties";
import { dutyFact, lineOf } from "../../team/game-discord";
import { people } from "../../team/whos-in";
import { fact, press, row, text, view } from "../parts";
import { answerTo, idOf, local, type Seat, seat, under } from "./private";

const DAY = 86_400;
const BACK = 30 * DAY;
const BEFORE = 4;
const lookedKey = (context: TeamContext) => `changes:${context.actor.id}`;
type Look = { since: number; at: number };
/** A look again this soon is the same look: its new list stays. */
const AGAIN = 600;
const lastLook = (context: TeamContext) =>
  context.core.storage.kv.get<Look>(lookedKey(context));
/** The last look; a first one counts a week. */
const looked = (context: TeamContext, now: number) =>
  lastLook(context)?.at ?? now - 7 * DAY;

type Row = {
  id: string;
  team_id: string;
  opponent: string | null;
  starts_at: number;
  time_zone: string;
  status: string;
  previous_starts_at: number | null;
  moved_at: number | null;
};
type Change = {
  at: number;
  emoji: EmojiName;
  starts: Row;
  news: string;
  /** The day the line names, when it is not the game's. */
  on?: number;
};

const say = (at: number, zone: string, options: Intl.DateTimeFormatOptions) =>
  local(at, zone).toLocaleString("en-US", options);
export const dayOf = (at: number, zone: string) =>
  `${say(at, zone, { weekday: "short" })} ${local(at, zone).day}`;
const clock = (at: number, zone: string) =>
  say(at, zone, { hour: "numeric", minute: "2-digit" });
const versus = (game: Row) =>
  game.opponent ? `vs ${escapeMarkdown(game.opponent)}` : "practice";

function changes(context: TeamContext, mine: Seat, now: number): Change[] {
  const sql = context.core.storage.sql;
  const names = people(sql);
  const games = sql
    .exec<Row>(
      `SELECT games.id, games.team_id, games.opponent, games.starts_at, games.time_zone, games.status,
         games.previous_starts_at, games.moved_at
       FROM games JOIN teams ON teams.id = games.team_id
       WHERE games.archived_at IS NULL AND teams.archived_at IS NULL AND games.starts_at > ?
       ORDER BY games.starts_at`,
      now - BACK,
    )
    .toArray()
    .filter((game) => mine.who.rank(game.team_id));
  const found: Change[] = [];
  for (const game of games) {
    const zone = game.time_zone;
    const ahead = game.starts_at > now;
    const cancelled = game.status === "cancelled";
    if (cancelled) {
      const at = sql
        .exec<{ at: number | null }>(
          "SELECT MAX(at) AS at FROM game_changes WHERE game_id = ? AND field = 'status' AND after = 'cancelled'",
          game.id,
        )
        .one().at;
      if (at)
        found.push({
          at,
          emoji: "game_cancelled",
          starts: game,
          news: `the game ${versus(game)} was cancelled`,
        });
      continue;
    }
    if (game.moved_at && game.previous_starts_at) {
      const was = game.previous_starts_at;
      const sameDay = dayOf(was, zone) === dayOf(game.starts_at, zone);
      found.push({
        at: game.moved_at,
        emoji: "game_moved",
        starts: game,
        news: `${versus(game)} is at ${clock(game.starts_at, zone)}, was ${sameDay ? "" : `${dayOf(was, zone)} `}${clock(was, zone)}`,
      });
    }
    const line = ahead && lineOf(sql, game.id, mine.personId);
    if (line) {
      const published = sql
        .exec<{ at: number | null }>(
          "SELECT published_at AS at FROM rosters WHERE game_id = ?",
          game.id,
        )
        .toArray()[0]?.at;
      const beside = line.with.length
        ? ` with ${line.with.map(escapeMarkdown).join(" and ")}`
        : "";
      if (published)
        found.push({
          at: published,
          emoji: `line_${Math.min(line.number, 4)}` as EmojiName,
          starts: game,
          news: `you are on ${line.pair ? "Pair" : "Line"} ${line.number}${beside}`,
        });
    }
    const duties = sql
      .exec<{ duty: Duty; set_by: string; set_at: number }>(
        "SELECT duty, set_by, set_at FROM game_duties WHERE game_id = ? AND person_id = ?",
        game.id,
        mine.personId,
      )
      .toArray();
    for (const held of duties) {
      if (held.set_by === mine.personId || held.set_by === context.actor.id)
        continue;
      const giver = names.get(held.set_by)?.name;
      const what = DUTY_NAMES[held.duty].toLowerCase();
      found.push({
        at: held.set_at,
        emoji: dutyFact(held.duty)[0],
        starts: game,
        on: held.set_at,
        news: `${giver ? `${escapeMarkdown(giver)} gave you` : "You were given"} the ${what} for ${dayOf(game.starts_at, zone)}`,
      });
    }
  }
  return found.sort((a, b) => b.at - a.at);
}

/** "Monday" within the week, then the date. */
function sinceWords(since: number, now: number) {
  const zone = "America/Los_Angeles";
  return now - since < 6 * DAY
    ? say(since, zone, { weekday: "long" })
    : say(since, zone, { month: "short", day: "numeric" });
}

/** The line in Everything: how much is new, nothing when only old news, false when there is none. */
export function changedNote(context: TeamContext, mine: Seat) {
  const now = Math.floor(Date.now() / 1000);
  const all = changes(context, mine, now);
  if (!all.length) return false;
  const since = looked(context, now);
  const fresh = all.filter((one) => one.at > since).length;
  return fresh
    ? `${fresh} ${fresh === 1 ? "thing" : "things"} since ${sinceWords(since, now)}`
    : "";
}

function changedView(context: TeamContext) {
  const mine = seat(context);
  const now = Math.floor(Date.now() / 1000);
  const last = lastLook(context);
  const since =
    last && now - last.at < AGAIN ? last.since : looked(context, now);
  const all = mine ? changes(context, mine, now) : [];
  context.core.storage.kv.put(lookedKey(context), { since, at: now });
  const fresh = all.filter((one) => one.at > since);
  const before = all.filter((one) => one.at <= since).slice(0, BEFORE);
  const said = sinceWords(since, now);
  const head = fresh.length
    ? `${fresh.length} ${fresh.length === 1 ? "thing" : "things"} changed since ${said}`
    : `Nothing changed since ${said}`;
  const newer = fresh.map((one) =>
    fact(
      one.emoji,
      one.on
        ? say(one.on, one.starts.time_zone, { month: "short", day: "numeric" })
        : dayOf(one.starts.starts_at, one.starts.time_zone),
      one.news,
    ),
  );
  const older = before.map((one) =>
    fact(
      one.emoji,
      say(one.at, one.starts.time_zone, { month: "short", day: "numeric" }),
      one.news,
    ),
  );
  const parts = [newer, older.length ? ["**Before**", ...older] : []];
  return view({
    body: [
      text(`### ${head}`),
      ...parts
        .filter((part) => part.length)
        .map((part) => text(part.join("\n"))),
      row([press("reminders", idOf(context, "reminders"))]),
    ],
    ways: under(context, "everything"),
  });
}

export const CHANGE_HANDLERS: Partial<Record<string, TeamHandler>> = {
  changed: (context) => answerTo(context, changedView(context)),
};

/** The first evening with a letter: what is open for the next game, once, in the Captains' thread. */

import { clock, gameDateTime, weekdayOf } from "../../core/game-clock";
import type { Core, PostKind } from "../../core/module";
import { alert, type Buttons, cut, list, press } from "../../discord/parts";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { nameOf } from "../../people/facts";
import { besides } from "../../pictures/attach";
import { letterPicture } from "../../pictures/team";
import type { Message } from "../../protocol";
import { currentCa } from "../alerts";
import { nudgeable, nudgeDueAt } from "../nudges";
import { quietTimes } from "../posts";
import { readRoster } from "../roster";
import { askable, codeFor } from "../subs-discord";
import { benchCount } from "../waitlist";

export const SEAT_POST = "ca-seat";
const DAY = 86_400;
const seatId = (teamId: string, personId: string) =>
  `seat:${teamId}:${personId}`;

/** A row is the mark that this person has had theirs for this team; an inactive one is never drawn. */
function seat(
  core: Core,
  teamId: string,
  personId: string,
  thread: string,
  now: number,
  send: boolean,
) {
  const id = seatId(teamId, personId);
  core.storage.sql.exec(
    `INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, active, module, subject)
     VALUES (?, ?, ?, ?, ?, 0, ?, 'team', ?)`,
    id,
    SEAT_POST,
    thread,
    (now + 7 * DAY) * 1000,
    now * 1000,
    send ? 1 : 0,
    id,
  );
}

/** Somebody was added to a thread. One still being moved to is not the team's thread yet, so it says nothing. */
export function welcomeCaptain(
  core: Core,
  teamId: string,
  discordId: string,
  thread: string,
  now: number,
) {
  const stands = core.storage.sql
    .exec(
      "SELECT 1 FROM ca_threads WHERE team_id = ? AND thread_id = ?",
      teamId,
      thread,
    )
    .toArray().length;
  const ca = currentCa(core, teamId).find((one) => one.discordId === discordId);
  if (stands && ca) seat(core, teamId, ca.personId, thread, now, true);
}

/** A thread that begins, or takes over from another: whoever holds a letter now was there before. */
export function seatCaptains(
  core: Core,
  teamId: string,
  thread: string,
  now: number,
) {
  core.storage.sql.exec(
    "UPDATE posts SET channel_id = ? WHERE kind = ? AND active = 1 AND substr(id, 1, ?) = ?",
    thread,
    SEAT_POST,
    seatId(teamId, "").length,
    seatId(teamId, ""),
  );
  for (const ca of currentCa(core, teamId))
    seat(core, teamId, ca.personId, thread, now, false);
}

export function forgetTeamSeats(sql: Pick<SqlStorage, "exec">, teamId: string) {
  sql.exec(
    "DELETE FROM posts WHERE kind = ? AND substr(id, 1, ?) = ?",
    SEAT_POST,
    seatId(teamId, "").length,
    seatId(teamId, ""),
  );
}

const theirs = (sql: Pick<SqlStorage, "exec">, personId: string) =>
  sql
    .exec<{ id: string }>(
      "SELECT id FROM posts WHERE kind = ? AND substr(id, -?) = ?",
      SEAT_POST,
      personId.length + 1,
      `:${personId}`,
    )
    .toArray()
    .map((row) => row.id);

export function forgetSeats(sql: Pick<SqlStorage, "exec">, personId: string) {
  for (const id of theirs(sql, personId))
    sql.exec("DELETE FROM posts WHERE id = ?", id);
}

/** Two records become one: a mark for the same team on both stays once, on the record that stays. */
export function moveSeats(
  sql: Pick<SqlStorage, "exec">,
  from: string,
  to: string,
) {
  for (const id of theirs(sql, from)) {
    const next = id.slice(0, -from.length) + to;
    sql.exec(
      "UPDATE OR IGNORE posts SET id = ?, subject = ? WHERE id = ?",
      next,
      next,
      id,
    );
    sql.exec("DELETE FROM posts WHERE id = ?", id);
  }
}

function firstEvening(core: Core, id: string, now: number): Message | null {
  const { sql, kv } = core.storage;
  const [, teamId = "", personId = ""] = id.split(":");
  const holders = currentCa(core, teamId);
  const ca = holders.find((one) => one.personId === personId);
  const game = sql
    .exec<{
      id: string;
      team_id: string;
      starts_at: number;
      time_zone: string;
    }>(
      `SELECT g.id, g.team_id, g.starts_at, g.time_zone FROM games g JOIN teams t ON t.id = g.team_id
       WHERE g.team_id = ? AND t.archived_at IS NULL AND g.archived_at IS NULL AND g.status = 'scheduled'
         AND g.starts_at > ? AND g.starts_at <= ? ORDER BY g.starts_at, g.id LIMIT 1`,
      teamId,
      now,
      now + 14 * DAY,
    )
    .toArray()[0];
  if (!ca || !game) return null;
  const first = (person: string) =>
    escapeMarkdown(cut(nameOf(sql, person).split(" ")[0] ?? ""));
  const day = weekdayOf(
    gameDateTime(game.starts_at, game.time_zone).toPlainDate(),
  );

  const noGoalie =
    !benchCount(sql, game.id).goalies.in &&
    !sql
      .exec(
        "SELECT 1 FROM sub_asks WHERE game_id = ? AND kind = 'goalie' AND state = 'asking'",
        game.id,
      )
      .toArray().length;
  const free = noGoalie
    ? askable(
        sql,
        game as Parameters<typeof askable>[1],
        codeFor("goalie", null),
        now,
        ca.discordId,
      )
        .filter((one) => !one.off && !one.out && !one.clash)
        .slice(0, 2)
        .map((one) => first(one.personId))
    : [];

  const waiting = nudgeable(sql, game.id, game.team_id).map(first);
  const named =
    waiting.length > 4
      ? [...waiting.slice(0, 3), `${waiting.length - 3} more`]
      : waiting;
  const time = quietTimes(core);
  const due = time && nudgeDueAt(sql, game, time, now);
  const asked =
    due && due > now
      ? `. They are asked ${weekdayOf(gameDateTime(due, game.time_zone).toPlainDate())} ${clock(due, game.time_zone)}`
      : "";

  const noLines = !readRoster(sql, game.id)?.publishedAt;
  const captain = holders.find((one) => one.rank === "captain");
  const lines =
    captain && captain.personId !== personId
      ? `still open. ${first(captain.personId)} draws them ${day}, you can too`
      : "still open";

  const things = Number(noGoalie) + Number(waiting.length > 0);
  if (!things && !noLines) return null;
  const message = alert({
    say: `${first(personId)}, you wear ${ca.rank === "captain" ? "a C" : "an A"} now. ${
      things
        ? `${day} needs ${things} ${things === 1 ? "thing" : "things"}`
        : `${day} has no lines yet`
    }`,
    facts: [
      noGoalie && [
        "pos_g",
        "Goalie",
        free.length
          ? `nobody yet. ${list(free, "and")} ${free.length === 1 ? "is" : "are"} free`
          : "nobody yet",
      ],
      waiting.length > 0 && [
        "answer_none",
        "Not answered",
        `${list(named, "and")}${asked}`,
      ],
      noLines && ["lineup_draft", "Lines", lines],
    ],
    buttons: [
      noGoalie &&
        press("findgoalie", `tm:game:${game.id}:find-goalie`, {
          label: "Ask for a goalie",
        }),
      press("lines", `tm:game:${game.id}:lineup`),
      press(
        "rally",
        webUrl("/apps/gameday", kv.get<string>("guild-id") ?? ""),
        { label: "Open Rally" },
      ),
    ].filter((one) => !!one) as unknown as Buttons,
  });
  const parts = message.components as { type: number }[];
  const at = parts.findIndex((part) => part.type === 1);
  parts.splice(at, 0, {
    type: 10,
    content: `<@${ca.discordId}>`,
  } as { type: number });
  return besides(
    message,
    letterPicture(
      core,
      game.team_id,
      personId,
      ca.rank === "captain" ? "C" : "A",
    ),
  );
}

export const seatPost: PostKind = {
  ring: () => "captain.today",
  render: (core, post) =>
    firstEvening(core, post.id, Math.floor(Date.now() / 1000)),
  phase: () => "sent",
  edges: () => [],
  mentions: (core, post) => {
    const [, teamId = "", personId] = post.id.split(":");
    const ca = currentCa(core, teamId).find((one) => one.personId === personId);
    return { parse: [], users: ca ? [ca.discordId] : [] };
  },
};

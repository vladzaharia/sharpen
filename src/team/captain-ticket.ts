/** The game's ticket for the Captains, in their channel: one message a game, edited as it changes. */

import { DUTY_NAMES } from "../copy";
import { gameDateTime } from "../core/game-clock";
import type { Core, PostKind } from "../core/module";
import { verifiedChannels } from "../core/slots";
import { ACTIONS, list, name, press, ticket } from "../discord/parts";
import { withoutEmoji } from "../discord-layout";
import { nameOf } from "../people/facts";
import type { Message } from "../protocol";
import { sha256Hex } from "../sha256";
import { gameDuties } from "./duties";
import { issuesLine } from "./issues-view";
import { nudgeable } from "./nudges";
import { teamPlayerKinds } from "./positions";
import { readRoster } from "./roster";
import { dayClock } from "./ticket/times";
import { benchCount } from "./waitlist";

export const BENCH_POST = "ca-bench";

type Game = {
  id: string;
  team_id: string;
  starts_at: number;
  time_zone: string;
  opponent: string;
  status: string;
};

/**
 * The server's Captains channel, only while one team plays here: everybody who reads it is then a
 * Captain of that team, or runs the club.
 */
export function benchChannel(core: Core) {
  const channel = core.storage.kv.get<{
    team?: { captainsChannelId?: string };
  }>("settings")?.team?.captainsChannelId;
  if (!channel || !verifiedChannels(core.storage).has(channel)) return;
  const teams = core.storage.sql
    .exec("SELECT id FROM teams WHERE archived_at IS NULL LIMIT 2")
    .toArray();
  return teams.length === 1 ? channel : undefined;
}

/** 9 in the morning, two days before the game. */
const opensAt = (game: Game) =>
  gameDateTime(game.starts_at, game.time_zone)
    .subtract({ days: 2 })
    .with({ hour: 9, minute: 0, second: 0 }).epochMilliseconds / 1000;

const coming = (core: Core, now: number) =>
  core.storage.sql
    .exec<Game>(
      `SELECT id, team_id, starts_at, time_zone, opponent, status FROM games g
       WHERE archived_at IS NULL AND status = 'scheduled' AND opponent <> '' AND starts_at > ? AND starts_at < ?
         AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.id = 'bench:' || g.id) ORDER BY starts_at`,
      now,
      now + 14 * 86_400,
    )
    .toArray();

export function planBench(core: Core, now: number) {
  const channel = benchChannel(core);
  if (!channel) return;
  for (const game of coming(core, now))
    if (opensAt(game) <= now)
      core.storage.sql.exec(
        `INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject)
         VALUES (?, ?, ?, ?, ?, 0, 'team', ?)`,
        `bench:${game.id}`,
        BENCH_POST,
        channel,
        game.starts_at * 1000,
        now * 1000,
        game.id,
      );
}

export function benchWakes(core: Core, now: number): number[] {
  if (!benchChannel(core)) return [];
  const times = coming(core, now).map((game) => Math.max(now, opensAt(game)));
  return times.length ? [Math.min(...times) * 1000] : [];
}

const gameOf = (core: Core, postId: string) =>
  core.storage.sql
    .exec<Game>(
      "SELECT id, team_id, starts_at, time_zone, opponent, status FROM games WHERE id = ? AND archived_at IS NULL",
      postId.slice("bench:".length),
    )
    .toArray()[0];

const first = (core: Core, personId: string) =>
  name(nameOf(core.storage.sql, personId).split(" ")[0] ?? "");

/** Who plays in goal or is asked to, and whether that place is still open. */
function goalie(core: Core, game: Game) {
  const { sql } = core.storage;
  const people = sql
    .exec<{
      state: string;
      asked: string;
      person_id: string;
      until: number | null;
      started_by: string;
    }>(
      `SELECT a.state, p.state AS asked, p.person_id, p.until, a.started_by FROM sub_asks a
       JOIN sub_ask_people p ON p.ask_id = a.id WHERE a.game_id = ? AND a.kind = 'goalie' ORDER BY p.seq`,
      game.id,
    )
    .toArray();
  if (benchCount(sql, game.id).goalies.in) {
    const sub = people.find((one) => one.asked === "accepted");
    const kinds = teamPlayerKinds(sql, game.team_id);
    const own = sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM availability WHERE game_id = ? AND status = 'in'",
        game.id,
      )
      .toArray()
      .find((one) => kinds.get(one.person_id) === "goalie");
    const who = sub?.person_id ?? own?.person_id;
    if (!who) return { say: "in", open: false };
    return {
      say: sub
        ? `${first(core, who)}, asked by ${first(core, sub.started_by)}`
        : first(core, who),
      open: false,
    };
  }
  const waiting = people.filter(
    (one) => one.state === "asking" && one.asked === "asked",
  );
  const [one] = waiting;
  if (!one) return { say: "nobody yet", open: true };
  const until = one.until
    ? `, until ${dayClock(one.until, game.time_zone)}`
    : "";
  return {
    say: `${first(core, one.started_by)} asked ${list(waiting.map((each) => first(core, each.person_id)))}${until}`,
    open: false,
  };
}

function answers(core: Core, game: Game) {
  const { sql } = core.storage;
  const count = benchCount(sql, game.id).skaters.in;
  const waiting = nudgeable(sql, game.id, game.team_id).length;
  if (!waiting) return `${count}`;
  const by = sql
    .exec<{ by: string }>(
      // A reminder that went out by itself has no person to name.
      "SELECT by FROM nudges WHERE game_id = ? AND by IN (SELECT person_id FROM profiles) ORDER BY at DESC LIMIT 1",
      game.id,
    )
    .toArray()[0]?.by;
  const reminded = by ? `. ${first(core, by)} reminded them` : "";
  return `${count}, and ${waiting} ${waiting === 1 ? "has" : "have"} not answered${reminded}`;
}

export function benchMessage(
  core: Core,
  game: Game,
  { club, rally }: { club?: string; rally?: ReturnType<typeof press> } = {},
): Message {
  const { sql } = core.storage;
  const inGoal = goalie(core, game);
  const duties = gameDuties(sql, game.id);
  const roster = readRoster(sql, game.id);
  const sent = roster?.publishedAt;
  const open =
    (inGoal.open ? 1 : 0) +
    duties.filter((one) => !one.personId).length +
    (sent ? 0 : 1);
  const things = open
    ? `${open} ${open === 1 ? "thing" : "things"} open`
    : "nothing open";
  return ticket({
    say: `${club ? `${name(club)}: ` : ""}${dayClock(game.starts_at, game.time_zone)} ${game.opponent ? `vs ${name(game.opponent)}` : "practice"}: ${things}`,
    facts: [
      ["pos_g", "Goalie", inGoal.say],
      ...duties.map(
        ({ duty, personId }) =>
          [
            `duty_${duty}`,
            DUTY_NAMES[duty],
            personId ? first(core, personId) : "nobody yet",
          ] as const,
      ),
      sent
        ? ([
            "lineup_published",
            "Lines",
            `sent${roster.publishedBy ? ` by ${first(core, roster.publishedBy)}` : ""}, ${dayClock(sent, game.time_zone)}`,
          ] as const)
        : ([
            "lineup_draft",
            "Lines",
            roster?.slots.some((slot) => slot.personId)
              ? "draft, not sent"
              : "not set",
          ] as const),
      ["answer_in", "In", answers(core, game)],
      ...[issuesLine(sql, game.id)].filter(Boolean),
    ],
    buttons: [
      rally
        ? [rally]
        : open
          ? [
              withoutEmoji({
                type: 2,
                style: 1,
                label: ACTIONS.list[0],
                custom_id: `tm:game:${game.id}:manage`,
              }),
              press("lines", `tm:game:${game.id}:lineup`),
            ]
          : [press("lines", `tm:game:${game.id}:lineup`)],
    ],
  });
}

export const benchPost: PostKind = {
  ring: "captain.jobs",
  // From the start of the game the message stays as it is, and so it does
  // once the channel it is in is no longer this team's Captains' own.
  render(core, post) {
    const game = gameOf(core, post.id);
    return game?.status === "scheduled" &&
      game.starts_at > Date.now() / 1000 &&
      benchChannel(core) === post.channel_id
      ? benchMessage(core, game)
      : null;
  },
  phase(core, post) {
    const drawn = benchPost.render(core, post);
    return drawn
      ? sha256Hex(new TextEncoder().encode(JSON.stringify(drawn)))
      : "kept";
  },
  edges(core, post) {
    const game = gameOf(core, post.id);
    return game ? [game.starts_at * 1000] : [];
  },
  mentions: () => ({ parse: [] }),
};

/** Who's in for one game, as its Captain reads it: the roll, a reminder to the silent, and an answer for somebody. */

import {
  ANSWER_IN_ANYWAY_ASK,
  ANSWER_WORDS,
  ANSWERS_CLOSED,
  captainWords,
  PLAYER_REMOVE,
} from "../../copy";
import { answerWord } from "../../core/answers";
import { runMutation } from "../../core/ledger";
import {
  alert,
  fact,
  list,
  name,
  type Part,
  pick,
  press,
  row,
  text,
} from "../../discord/parts";
import { webUrl } from "../../discord-layout";
import { privateReply } from "../../discord-ui";
import { InputError } from "../../errors";
import type { Message } from "../../protocol";
import { answerForPlayer } from "../answer-for";
import { type Answer, answersFor, noReply } from "../availability";
import { type CardGame, people, rankRoles, teamMemberIds } from "../card";
import { contactLimits } from "../contact";
import type { TeamContext, TeamHandler } from "../discord";
import { AnswerAnywayError, suspendedAmong } from "../eligibility";
import { captainSeat, standing } from "../game-discord";
import { removable } from "../manual-player";
import { lastNudges, nudgeable, queueNudge } from "../nudges";
import { phoneFor } from "../phone";
import { gameSeasonStarted } from "../posts";
import { benchCount } from "../waitlist";
import { allowed, gid, isOpen, nowSeconds, partView, show, when } from "./part";

/** A row of the list under the roll that only the waitlist and the maximum need. */
export type Seats = (context: TeamContext, game: CardGame) => Part | undefined;
type Roll = { done?: string; seats?: Seats };

const RANK = { none: 0, maybe: 1, out: 2, in: 3 } as const;

function read(context: TeamContext, game: CardGame) {
  const sql = context.core.storage.sql;
  const rows = answersFor(sql, game.id);
  const members = teamMemberIds(sql, game.team_id);
  const named = people(sql, game.team_id);
  const who = (id: string) => name(named.get(id)?.name ?? "Player");
  const suspended = suspendedAmong(sql, game.id, [
    ...members,
    ...rows.map((r) => r.person_id),
  ]);
  const status = (id: string) =>
    rows.find((r) => r.person_id === id)?.status ?? "none";
  const of = (answer: Answer) =>
    rows
      .filter((r) => r.status === answer && !suspended.has(r.person_id))
      .map((r) => r.person_id);
  return {
    rows,
    members,
    who,
    suspended,
    status,
    in: of("in"),
    maybe: of("maybe"),
    out: of("out"),
    silent: noReply(sql, game.id, members).filter((id) => !suspended.has(id)),
  };
}

/** The silent players a reminder can still reach, and those it cannot. */
function remindable(context: TeamContext, game: CardGame, silent: string[]) {
  const sql = context.core.storage.sql;
  const self = standing(context, context.actor)?.personId;
  const limited = contactLimits(sql, context.actor.id).people;
  // Their messages are closed to us: a reminder would not arrive.
  const closed = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT p.person_id FROM profiles p JOIN dm_channels d ON d.user_id = p.discord_id WHERE d.blocked_at IS NOT NULL",
      )
      .toArray()
      .map((row) => row.person_id),
  );
  const deaf = (id: string) => limited.has(id) || closed.has(id);
  const reached = new Set(nudgeable(sql, game.id, game.team_id));
  const sent = lastNudges(sql, game.id);
  const others = silent.filter((id) => id !== self);
  return {
    ready: others.filter((id) => reached.has(id) && !deaf(id) && !sent.has(id)),
    unreachable: others.filter((id) => !reached.has(id) || deaf(id)),
  };
}

/** The roll: the counts, who is where, one reminder for the silent, and the list to answer for somebody. */
export function rollView(
  context: TeamContext,
  game: CardGame,
  { done, seats }: Roll = {},
): Message {
  const { core } = context;
  const sql = core.storage.sql;
  const open = isOpen(game, nowSeconds());
  const roll = read(context, game);
  const { ready, unreachable } = remindable(context, game, roll.silent);
  const named = (ids: string[]) => list(ids.map(roll.who));
  const head =
    game.status === "cancelled"
      ? captainWords.cancelled(when(game))
      : captainWords.head(roll.in.length, when(game), roll.silent.length);
  const seat = standing(context, context.actor)?.personId;
  const call =
    open && !ready.length && seat
      ? unreachable
          .map((id) => ({
            id,
            phone: phoneFor(sql, seat, id, rankRoles(core)),
          }))
          .find((one) => one.phone)
      : undefined;
  // Whoever the head asks to be called is not named a second time below it.
  const others = unreachable.filter((id) => id !== call?.id);
  const started = gameSeasonStarted(sql, game.id);
  const goalies = benchCount(sql, game.id).goalies.in;
  const facts = [
    roll.silent.length &&
      fact("answer_none", captainWords.silent, named(roll.silent)),
    others.length &&
      fact("dm_blocked", "", captainWords.unreachable(named(others))),
    roll.in.length && fact("answer_in", "In", named(roll.in)),
    roll.maybe.length && fact("answer_maybe", "Maybe", named(roll.maybe)),
    roll.out.length && fact("answer_out", "Out", named(roll.out)),
    fact("goalie_start", "", captainWords.goalies(goalies)),
    open && !started && captainWords.seasonNotStarted,
    roll.suspended.size &&
      fact("susp_active", "Suspended", named([...roll.suspended])),
  ].filter((one): one is string => !!one);
  const pickable = roll.members
    .filter((id) =>
      standing(context, context.actor)?.who.onTeam(game.team_id, id),
    )
    .sort(
      (a, b) =>
        RANK[roll.status(a)] - RANK[roll.status(b)] ||
        roll.who(a).localeCompare(roll.who(b)),
    );
  const extra = open ? seats?.(context, game) : undefined;
  return partView(context, game, "roll", {
    done,
    body: [
      text(
        `### ${call ? captainWords.call(roll.who(call.id), call.phone ?? "") : head}`,
      ),
      text(facts.join("\n")),
      ...(open && ready.length
        ? [
            row([
              {
                ...press("remind", gid(game.id, "nudge-send"), {
                  label: captainWords.remind(ready.length),
                }),
                disabled: !started,
              },
            ]),
          ]
        : []),
      ...(open && pickable.length
        ? [
            pick(
              gid(game.id, "for"),
              captainWords.answerFor,
              pickable.map((id) => ({
                label: roll.who(id),
                value: id,
                note:
                  roll.status(id) === "none"
                    ? captainWords.silent
                    : ANSWER_WORDS[roll.status(id) as Answer],
              })),
            ),
          ]
        : []),
      ...(extra ? [extra] : []),
    ],
  });
}

/** One player's answer, with the buttons that answer for them. */
export function playerView(
  context: TeamContext,
  game: CardGame,
  personId: string,
): Message {
  const sql = context.core.storage.sql;
  const roll = read(context, game);
  const current = roll.rows.find((r) => r.person_id === personId);
  const choose = (action: "in" | "maybe" | "out") =>
    press(action, gid(game.id, `${action}:${personId}`), {
      look: current?.status === action ? "main" : "plain",
    });
  const remind =
    isOpen(game, nowSeconds()) &&
    remindable(context, game, [...roll.silent, ...roll.maybe]).ready.includes(
      personId,
    );
  const remove =
    captainSeat(context, game.team_id) &&
    removable(sql, game.team_id, personId);
  return partView(context, game, "roll", {
    body: [
      text(
        `### ${captainWords.one(roll.who(personId), answerWord(current?.status), when(game))}`,
      ),
      row([choose("in"), choose("maybe"), choose("out")]),
      ...(remind
        ? [
            row([
              press("remind", gid(game.id, `nudge-send:${personId}`), {
                label: captainWords.remindOne,
              }),
            ]),
          ]
        : []),
      ...(remove
        ? [
            row([
              press("removeit", gid(game.id, `player-remove:${personId}`), {
                label: PLAYER_REMOVE,
              }),
            ]),
          ]
        : []),
    ],
  });
}

const anywayKey = (gameId: string, userId: string, personId: string) =>
  `tm-anyway:${gameId}:${userId}:${personId}`;

/** A press that did nothing, and the way back to the game. */
const refusedBack = (gameId: string, why: string) =>
  privateReply(why, [row([press("back", gid(gameId, "manage"))])]);

/** An answer for somebody; one the league may not like is asked about first. */
export const answerFor =
  (status: Answer, seats: Seats, anyway = false): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    // A redelivered interaction replays its first reply and writes nothing more.
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const who = name(
        people(core.storage.sql, game.team_id).get(target.arg ?? "")?.name ??
          "Player",
      );
      const key = anywayKey(game.id, context.actor.id, target.arg ?? "");
      try {
        const shown = anyway ? core.storage.kv.get<string>(key) : undefined;
        const result = answerForPlayer(core, seat.who, game, nowSeconds(), {
          personId: target.arg,
          status,
          ...(typeof shown === "string" ? { anyway: true, hash: shown } : {}),
        });
        core.storage.kv.delete(key);
        return show(
          context,
          rollView(context, game, {
            seats,
            done: captainWords.answered(
              who,
              result.changed,
              ANSWER_WORDS[status],
              when(game),
            ),
          }),
        );
      } catch (error) {
        if (error instanceof AnswerAnywayError) {
          core.storage.kv.put(key, error.hash);
          return show(
            context,
            alert({
              say: error.stale ? captainWords.changed : ANSWER_IN_ANYWAY_ASK,
              note: captainWords.issue(who, error.issues[0]?.kind),
              facts: [fact("elig_roster", "", captainWords.forfeit)],
              buttons: [
                press("markin", gid(game.id, `in-anyway:${target.arg}`), {
                  label: captainWords.markIn(who),
                }),
                press("leaveout", gid(game.id, "back"), {
                  label: captainWords.leaveOut(who),
                }),
                press("rally", webUrl(`/apps/gameday/${game.id}`)),
              ],
            }),
          );
        }
        if (!(error instanceof InputError)) throw error;
        return refusedBack(game.id, error.message);
      }
    });
  };

/** One reminder for everyone silent who can still get one. */
export const remindAll =
  (seats: Seats): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const now = nowSeconds();
      if (!isOpen(game, now)) return refusedBack(game.id, ANSWERS_CLOSED);
      const roll = read(context, game);
      const asked = target.arg ? [target.arg] : roll.silent;
      const { ready } = remindable(context, game, asked);
      const result = queueNudge(core, game.id, seat.personId, ready, now);
      const done = result.season
        ? captainWords.seasonNotStarted
        : result.quiet
          ? captainWords.quiet
          : !result.queued
            ? asked.some((id) => lastNudges(core.storage.sql, game.id).has(id))
              ? captainWords.already
              : captainWords.nobody
            : result.at > now
              ? captainWords.held(result.at)
              : captainWords.reminded(ready.map(roll.who));
      return show(context, rollView(context, game, { done, seats }));
    });
  };

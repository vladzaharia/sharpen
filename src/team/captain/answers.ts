/** Who's in for one game, as its Captain reads it: the roll, a reminder to the silent, and an answer for somebody. */

import {
  ANSWER_WORDS,
  ANSWERS_CLOSED,
  captainWords,
  PLAYER_REMOVE,
  WAITLIST,
} from "../../copy";
import { answerWord } from "../../core/answers";
import { clock, gameDateTime, weekdayOf } from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import {
  F,
  fact,
  form,
  list,
  name,
  type Part,
  pick,
  press,
  row,
  text,
} from "../../discord/parts";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { privateReply } from "../../discord-ui";
import { InputError } from "../../errors";
import { ruleKey } from "../../mobile/model";
import type { Message } from "../../protocol";
import { answerForPlayer } from "../answer-for";
import { ANSWERS, type Answer, answersFor, noReply } from "../availability";
import {
  type CardGame,
  GAME_SQL,
  people,
  rankRoles,
  teamMemberIds,
} from "../card";
import { contactLimits } from "../contact";
import type { TeamContext, TeamHandler } from "../discord";
import { AnswerAnywayError, eligibility, suspendedAmong } from "../eligibility";
import { captainSeat, standing } from "../game-discord";
import { removable } from "../manual-player";
import { lastNudges, nudgeable, nudgeTargets, queueNudge } from "../nudges";
import { phoneFor } from "../phone";
import { personOf } from "../positions";
import { gameSeasonStarted } from "../posts";
import { levelSends, reminderLevel } from "../reminders";
import { rulebooksOn } from "../rules/books/team";
import { seasonKey } from "../rules/resolve";
import { boundSets, listRules, rulesReady } from "../rules/store";
import { benchCount } from "../waitlist";
import {
  allowed,
  gid,
  isOpen,
  namesIn,
  nowSeconds,
  partView,
  show,
  when,
} from "./part";

/** A row of the list under the roll that only the waitlist and the maximum need. */
export type Seats = (context: TeamContext, game: CardGame) => Part | undefined;
type Roll = {
  done?: string;
  mark?: "denied";
  seats?: Seats;
  from?: number;
};

/** What Discord takes in one list. */
const NAMES = 25;

const RANK = { none: 0, maybe: 1, out: 2, in: 3 } as const;

function read(context: TeamContext, game: CardGame) {
  const sql = context.core.storage.sql;
  const rows = answersFor(sql, game.id);
  const members = teamMemberIds(sql, game.team_id);
  const { plain: label, written: who } = namesIn(sql, game.team_id);
  const suspended = suspendedAmong(sql, game.id, [
    ...members,
    ...rows.map((r) => r.person_id),
  ]);
  const status = (id: string) =>
    rows.find((r) => r.person_id === id)?.status ?? "none";
  const waits = (id: string) =>
    rows.some((r) => r.person_id === id && r.wait_seq !== null);
  const of = (answer: Answer) =>
    rows
      .filter((r) => r.status === answer && !suspended.has(r.person_id))
      .map((r) => r.person_id);
  return {
    rows,
    members,
    who,
    label,
    suspended,
    status,
    in: of("in").filter((id) => !waits(id)),
    waiting: of("in").filter(waits),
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
  const targets = new Set(nudgeTargets(sql, game.id, context.actor.id));
  const others = silent.filter((id) => id !== self);
  return {
    ready: others.filter((id) => targets.has(id)),
    unreachable: others.filter(
      (id) =>
        !reached.has(id) ||
        deaf(id) ||
        !levelSends(reminderLevel(sql, id), "nudge"),
    ),
  };
}

/** The list to answer for somebody, the silent first. */
function answerForPick(
  context: TeamContext,
  game: CardGame,
  roll: ReturnType<typeof read>,
  from = 0,
): Part[] {
  const pickable = roll.members
    .filter((id) =>
      standing(context, context.actor)?.who.onTeam(game.team_id, id),
    )
    .sort(
      (a, b) =>
        RANK[roll.status(a)] - RANK[roll.status(b)] ||
        roll.label(a).localeCompare(roll.label(b)),
    );
  const start = from < pickable.length ? from : 0;
  const next = start + NAMES < pickable.length ? start + NAMES : 0;
  const more =
    pickable.length > NAMES
      ? [
          row([
            press("more", gid(game.id, `names:${next}`), {
              label: next
                ? captainWords.otherNames(
                    Math.min(NAMES, pickable.length - next),
                  )
                : captainWords.firstNames(NAMES),
              look: "plain",
            }),
          ]),
        ]
      : [];
  return pickable.length
    ? [
        pick(
          gid(game.id, "for"),
          captainWords.answerFor,
          pickable.slice(start, start + NAMES).map((id) => ({
            label: roll.label(id),
            value: id,
            note:
              roll.status(id) === "none"
                ? captainWords.silent
                : ANSWER_WORDS[roll.status(id) as Answer],
          })),
        ),
        ...more,
      ]
    : [];
}

/** The roll: the counts, who is where, one reminder for the silent, and the list to answer for somebody. */
export function rollView(
  context: TeamContext,
  game: CardGame,
  { done, mark, seats, from }: Roll = {},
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
      : captainWords.head(
          roll.in.length,
          when(game),
          roll.silent.length,
          roll.waiting.length,
        );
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
    roll.waiting.length && fact("waitlist", WAITLIST, named(roll.waiting)),
    roll.maybe.length && fact("answer_maybe", "Maybe", named(roll.maybe)),
    roll.out.length && fact("answer_out", "Out", named(roll.out)),
    fact("goalie_start", "", captainWords.goalies(goalies)),
    open && !started && captainWords.seasonNotStarted,
    roll.suspended.size &&
      fact("susp_active", "Suspended", named([...roll.suspended])),
  ].filter((one): one is string => !!one);
  const extra = open ? seats?.(context, game) : undefined;
  return partView(context, game, "roll", {
    done,
    mark,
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
      ...(open ? answerForPick(context, game, roll, from) : []),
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
      look: current
        ? current.status === action
          ? "main"
          : "plain"
        : action === "in"
          ? "yes"
          : "plain",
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
                look: "plain",
              }),
            ]),
          ]
        : []),
      ...(isOpen(game, nowSeconds()) ? answerForPick(context, game, roll) : []),
      ...(remove
        ? [
            row([
              press("removeit", gid(game.id, `player-remove:${personId}`), {
                label: PLAYER_REMOVE,
                look: "plain",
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

/** The rule behind a doubt, when a book the server enabled has it. */
function ruleLink(sql: SqlStorage, gameId: string, kind: string) {
  if (!rulesReady(sql) || !rulebooksOn(sql).length) return [];
  const season = sql
    .exec<{
      provider: string | null;
      league_ref: string | null;
      season_ref: string | null;
    }>(
      "SELECT t.provider, t.league_ref, g.season_ref FROM games g JOIN teams t ON t.id = g.team_id WHERE g.id = ?",
      gameId,
    )
    .toArray()[0];
  const key =
    kind === "suspended" ? "suspension-and-forfeits" : "ineligible-player";
  const rule = listRules(sql, boundSets(sql, season && seasonKey(season))).find(
    (one) => one.key === key,
  );
  return rule
    ? [press("therule", webUrl(`/apps/player/rules?rule=${ruleKey(rule)}`))]
    : [];
}

/** The question before an In the league may not like, with the game's parts under it. */
function askAnyway(
  context: TeamContext,
  game: CardGame,
  personId: string,
  kind: string,
  { changed = false, late = false } = {},
) {
  const { plain, written } = namesIn(context.core.storage.sql, game.team_id);
  return show(
    context,
    partView(context, game, "roll", {
      body: [
        text(
          `### ${changed ? captainWords.changed : captainWords.ask(written(personId), kind)}`,
        ),
        text(fact("elig_roster", "", captainWords.forfeit)),
        row([
          press(
            "markin",
            gid(game.id, `${late ? "late" : "in"}-anyway:${personId}`),
            {
              label: captainWords.markIn(plain(personId)),
              look: "main",
            },
          ),
          press("leaveout", gid(game.id, "back"), {
            label: captainWords.leaveOut(plain(personId)),
          }),
          ...ruleLink(context.core.storage.sql, game.id, kind),
        ] as unknown as Parameters<typeof row>[0]),
      ],
    }),
  );
}

/** An answer for somebody; one the league may not like is asked about first. */
export const answerFor =
  (status: Answer, seats: Seats, anyway = false, late?: boolean): TeamHandler =>
  (context) => {
    const { core, i, target } = context;
    // A redelivered interaction replays its first reply and writes nothing more.
    return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
      const checked = allowed(context, target.subject);
      if ("error" in checked) return checked.error;
      const { game, seat } = checked;
      const who = namesIn(core.storage.sql, game.team_id).written;
      const key = anywayKey(game.id, context.actor.id, target.arg ?? "");
      // Off the league's list stops nothing, so it is asked here and nowhere else.
      const person = target.arg ?? "";
      if (
        status === "in" &&
        !anyway &&
        isOpen(game, nowSeconds()) &&
        seat.who.onTeam(game.team_id, person) &&
        read(context, game).status(person) !== "in"
      ) {
        const issues = eligibility(core.storage.sql, game.id, person);
        if (
          issues.some((one) => one.kind === "not-on-roster") &&
          !issues.some((one) => one.kind === "suspended")
        )
          return askAnyway(context, game, person, "not-on-roster", { late });
      }
      try {
        const shown = anyway ? core.storage.kv.get<string>(key) : undefined;
        const result = answerForPlayer(core, seat.who, game, nowSeconds(), {
          personId: target.arg,
          status,
          ...(late !== undefined && { late }),
          ...(typeof shown === "string" ? { anyway: true, hash: shown } : {}),
        });
        core.storage.kv.delete(key);
        return show(
          context,
          rollView(context, game, {
            seats,
            done: captainWords.answered(
              who(target.arg ?? ""),
              result.changed,
              late ? captainWords.late : ANSWER_WORDS[status],
              when(game),
            ),
          }),
        );
      } catch (error) {
        if (error instanceof AnswerAnywayError) {
          core.storage.kv.put(key, error.hash);
          return askAnyway(
            context,
            game,
            target.arg ?? "",
            error.issues[0]?.kind ?? "suspended",
            { changed: error.stale, late },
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
              ? captainWords.held(clock(result.at, game.time_zone, "context"))
              : captainWords.reminded(ready.map(roll.who));
      const mark =
        result.season || result.quiet || !result.queued ? "denied" : undefined;
      return show(context, rollView(context, game, { done, mark, seats }));
    });
  };

/** A player's message read as their answer: the next game of theirs the Captain writes for, or nothing. */
export function takeAnswer(context: TeamContext, teamIds: string[]) {
  const sql = context.core.storage.sql;
  const data = context.i.data;
  const message = data?.resolved?.messages?.[data.target_id ?? ""];
  const person = personOf(sql, message?.author?.id ?? "");
  const seat = standing(context, context.actor);
  if (!message || !person || !seat) return;
  const now = nowSeconds();
  const game = sql
    .exec<{ id: string }>(
      "SELECT id FROM games WHERE status = 'scheduled' AND starts_at > ? ORDER BY starts_at",
      now,
    )
    .toArray()
    .map((row) =>
      sql.exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, row.id).one(),
    )
    .find(
      (one) =>
        teamIds.includes(one.team_id) &&
        isOpen(one, now) &&
        seat.who.onTeam(one.team_id, person),
    );
  if (!game) return;
  const who =
    people(sql, game.team_id).get(person)?.name.split(" ")[0] ?? "Player";
  const sent = message.timestamp
    ? `, ${clock(Math.floor(Date.parse(message.timestamp) / 1000), game.time_zone)}`
    : "";
  const day = weekdayOf(gameDateTime(game.starts_at, game.time_zone));
  return form(
    gid(game.id, `take-submit:${person}`),
    captainWords.takeTitle(
      who,
      `${day} ${clock(game.starts_at, game.time_zone)}`,
    ),
    [
      F.say(
        `**${name(who)}${sent}**\n${escapeMarkdown(message.content?.slice(0, 1000) ?? "")}`,
      ),
      F.choose(
        "a",
        captainWords.takeAnswer,
        [
          ...ANSWERS.map((one) => ({ label: ANSWER_WORDS[one], value: one })),
          { label: captainWords.late, value: "late" },
        ],
        captainWords.takeAbout(who),
      ),
    ],
  );
}

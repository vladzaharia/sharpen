/**
 * What a final asks of the Captain and Alternates, by direct message: the score that has not come in,
 * the MVP, and which score stands where the league has another one.
 */

import { Temporal } from "@js-temporal/polyfill";
import { SHEET_WORDS } from "../../copy";
import { enqueueNotice } from "../../core/delivery";
import { runMutation } from "../../core/ledger";
import type { Core } from "../../core/module";
import { DiscordError, discordRequest } from "../../discord";
import {
  alert,
  type Fact,
  name,
  only,
  press,
  sentence,
} from "../../discord/parts";
import type { NoticeRing } from "../../discord/rings";
import { forServer } from "../../discord-layout";
import { InputError } from "../../errors";
import { nameOf } from "../../people/facts";
import { besides } from "../../pictures/attach";
import { mvpPicture } from "../../pictures/team";
import { currentCa } from "../alerts";
import { allowedWriter } from "../captain/part";
import {
  mvpOptions,
  mvpRow,
  openScoreForm,
  own,
  saveScore,
} from "../captain/score";
import { sheetChanges, sheetQuestion } from "../captain/sheet";
import type { CardGame } from "../card";
import { GAME_SQL } from "../card";
import type { TeamHandler } from "../discord";
import { standing } from "../game-discord";
import { applyGamedayOp, GamedayRefusal, mvpCandidates } from "../gameday";
import { hiddenText } from "../league/hidden";
import { decideReview } from "../league/sync";
import { personOf } from "../positions";
import { resultGame, storedSheet } from "../result";
import { wayDown } from "./know";

/** The score is asked for this long after the game ends (seconds), and nothing is asked two days after it. */
const ASK_AFTER = 3600;
const OVER = 48 * 3600;

type Ask = {
  id: string;
  /** Epoch seconds. */
  at: number;
  ring: NoticeRing;
  game: CardGame;
  message: (guildId: string) => ReturnType<typeof alert>;
};

const gameOf = (core: Core, id: string) =>
  core.storage.sql
    .exec<CardGame>(`${GAME_SQL} WHERE games.id = ?`, id)
    .toArray()[0];

const versusName = (game: CardGame) => name(game.opponent ?? "");

const askScore = (game: CardGame, guildId: string) =>
  alert({
    say: `${name(game.team_name)}: how did it end against ${versusName(game)}?`,
    buttons: [[press("score", `tm:dm:${guildId}:${game.id}:score`)]],
  });

const askMvp = (core: Core, game: CardGame, guildId: string, score: string) =>
  besides(
    alert({
      say: `${name(game.team_name)}: ${score}. Who was the MVP?`,
      select: {
        type: 1,
        components: [
          {
            type: 3,
            custom_id: `tm:dm:${guildId}:${game.id}:mvp-pick`,
            placeholder: "Pick a player",
            min_values: 1,
            max_values: 1,
            options: mvpOptions(core, game),
          },
        ],
      },
      buttons: [
        [
          press("score", `tm:dm:${guildId}:${game.id}:score`, {
            label: "Change the score",
            look: "plain",
          }),
        ],
      ],
    }),
    mvpPicture(core, game.team_id),
  );

const scoreOfGame = (ours: number, theirs: number) =>
  `${ours === theirs ? "tied" : ours > theirs ? "won" : "lost"} ${ours}–${theirs}`;

/** 9:00 AM the day after the game, in the team's zone. */
const nextMorning = (game: CardGame) =>
  Math.floor(
    Temporal.Instant.fromEpochMilliseconds(game.starts_at * 1000)
      .toZonedDateTimeISO(game.time_zone)
      .add({ days: 1 })
      .with({ hour: 9, minute: 0, second: 0 }).epochMilliseconds / 1000,
  );

const PERIOD: Record<string, string> = {
  "1": "first period",
  "2": "second period",
  "3": "third period",
  OT: "overtime",
};

type Score = { for: number; against: number };

/**
 * The goal the league has and our count does not, where the sheet settles which one it is: the only goal of a side
 * we count none for. Any other difference could be any of several goals, so none is named.
 */
function missingGoal(
  core: Core,
  game: CardGame,
  league: Score,
  yours: Score,
): Fact[] {
  const stored = resultGame(core.storage.sql, game.id);
  const goals = (stored && storedSheet(core.storage.sql, stored))?.goals ?? [];
  const side = (["for", "against"] as const).find(
    (of) => yours[of] === 0 && league[of] === 1,
  );
  const other = side === "for" ? "against" : "for";
  if (!side || league[other] !== yours[other]) return [];
  const [goal, ...more] = goals.filter((one) => one.ours === (side === "for"));
  if (!goal || more.length || !goal.clock || !PERIOD[goal.period]) return [];
  const team = side === "for" ? game.team_name : (game.opponent ?? "");
  return [
    [
      "stat_goal",
      "Not on ours",
      `${name(team)}, ${PERIOD[goal.period]}, ${goal.clock}`,
    ],
  ];
}

/** Every question a final still has, sent or not. */
function asks(core: Core, now: number): Ask[] {
  const { sql } = core.storage;
  const out: Ask[] = [];
  // This runs after every write: the games just over, and of those to come only the next to end, for its wake.
  // The next of a team that has a Captain: another team's game would never be asked about.
  const captained = JSON.stringify(
    sql
      .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
      .toArray()
      .filter((team) => currentCa(core, team.id).length)
      .map((team) => team.id),
  );
  const open =
    "opponent <> '' AND status IN ('scheduled', 'final') AND archived_at IS NULL";
  for (const { id } of sql
    .exec<{ id: string }>(
      `SELECT id FROM games WHERE ${open} AND ends_at > ? AND ends_at <= COALESCE((SELECT MIN(ends_at) FROM games WHERE ${open} AND ends_at > ? AND team_id IN (SELECT value FROM json_each(?))), ?)`,
      now - OVER,
      now,
      captained,
      now,
    )
    .toArray()) {
    const game = gameOf(core, id);
    if (!game) continue;
    const { goals_for: ours, goals_against: theirs } = sql
      .exec<{ goals_for: number | null; goals_against: number | null }>(
        "SELECT goals_for, goals_against FROM games WHERE id = ?",
        id,
      )
      .one();
    if (ours === null || theirs === null) {
      const again = nextMorning(game);
      const score = { game, message: (g: string) => askScore(game, g) };
      // The first is silent. Still no score in the morning, a new one rings and takes its place.
      if (now < again)
        out.push({
          id: `final:score:${id}`,
          at: game.ends_at + ASK_AFTER,
          ring: "captain.score",
          ...score,
        });
      out.push({
        id: `final:again:${id}`,
        at: again,
        ring: "captain.question",
        ...score,
      });
    } else if (!mvpRow(core, id) && mvpCandidates(sql, id).length)
      out.push({
        id: `final:mvp:${id}`,
        at: now,
        ring: "captain.score",
        game,
        message: (guildId) =>
          askMvp(core, game, guildId, scoreOfGame(ours, theirs)),
      });
  }
  for (const row of sql
    .exec<{ id: string; game_id: string; detail: string }>(
      "SELECT id, game_id, detail FROM league_review WHERE kind = 'result' AND decision IS NULL AND json_extract(detail, '$.superseded') IS NULL",
    )
    .toArray()) {
    const game = gameOf(core, row.game_id);
    if (!game || game.ends_at <= now - OVER) continue;
    const { league, yours } = JSON.parse(row.detail) as {
      league?: { for: number; against: number };
      yours?: { for: number; against: number };
    };
    if (!league || !yours) continue;
    const theirs = `${league.for}–${league.against}`;
    const ours = `${yours.for}–${yours.against}`;
    // The press says which two scores it showed: the row can be rewritten under it.
    const shown = `${league.for}-${league.against}-${yours.for}-${yours.against}`;
    out.push({
      id: `final:review:${row.id}:${theirs}:${ours}`,
      at: now,
      ring: "captain.question",
      game,
      message: (guildId) =>
        alert({
          say: `${name(game.team_name)}: the league has ${theirs}, we have ${ours}. Which one?`,
          facts: missingGoal(core, game, league, yours),
          buttons: [
            [
              press("use", `tm:dm:${guildId}:${row.id}:result-use:${shown}`, {
                label: `Use ${theirs}`,
              }),
              press("keep", `tm:dm:${guildId}:${row.id}:result-keep:${shown}`, {
                label: `Keep ${ours}`,
              }),
            ],
          ],
        }),
    });
  }
  const published = hiddenText(sql);
  for (const row of sql
    .exec<{ id: string; game_id: string; detail: string; updated_at: number }>(
      "SELECT id, game_id, detail, updated_at FROM league_review WHERE kind = 'sheet' AND decision IS NULL AND json_extract(detail, '$.superseded') IS NULL",
    )
    .toArray()) {
    const game = gameOf(core, row.game_id);
    if (!game || game.ends_at <= now - OVER) continue;
    const detail = JSON.parse(row.detail);
    detail.league = published(detail.league);
    detail.yours = published(detail.yours);
    if (!sheetChanges(detail).length) continue;
    out.push({
      id: `final:review:${row.id}:${row.updated_at}`,
      at: now,
      ring: "captain.question",
      game,
      message: (guildId) =>
        sheetQuestion(
          game,
          (action) => `tm:dm:${guildId}:${row.id}:${action}`,
          detail,
          row.updated_at,
        ),
    });
  }
  return out;
}

const told = (ask: Ask) => `told:${ask.id}`;

/** A question that reached a Captain, by the id of its notice. */
type Sent = {
  channelId: string;
  messageId: string;
  until: number;
  edited?: boolean;
};
const ASKED = "asked:";
const EDIT = "final:edit:";

const sentQuestions = (core: Core) =>
  [...core.storage.kv.list<Sent>({ prefix: ASKED })].map(([key, sent]) => {
    const noticeId = key.slice(ASKED.length);
    const [, kind = "", subject = ""] = noticeId.split(":");
    return { key, noticeId, kind, subject, sent };
  });

const scoreRow = (core: Core, gameId: string) =>
  core.storage.sql
    .exec<{
      goals_for: number | null;
      goals_against: number | null;
      result_source: string | null;
      result_by: string | null;
      status: string;
      archived_at: number | null;
    }>(
      "SELECT goals_for, goals_against, result_source, result_by, status, archived_at FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];

const reviewRow = (core: Core, id: string) =>
  core.storage.sql
    .exec<{
      game_id: string;
      kind: string;
      detail: string;
      updated_at: number;
      decision: string | null;
      decided_by: string | null;
    }>(
      "SELECT game_id, kind, detail, updated_at, decision, decided_by FROM league_review WHERE id = ?",
      id,
    )
    .toArray()[0];

/** Whether a question is still open. */
function stands(core: Core, kind: string, subject: string) {
  if (kind === "review") {
    const row = reviewRow(core, subject);
    return !!row && !row.decision && !JSON.parse(row.detail).superseded;
  }
  const game = scoreRow(core, subject);
  if (
    !game ||
    game.archived_at !== null ||
    !["scheduled", "final"].includes(game.status)
  )
    return false;
  return kind === "mvp"
    ? !mvpRow(core, subject)?.person_id
    : game.goals_for === null || game.goals_against === null;
}

/** Who answered and what, for a question that is no longer open. */
function answer(core: Core, kind: string, subject: string) {
  const { sql } = core.storage;
  const row = kind === "review" ? reviewRow(core, subject) : undefined;
  const gameId = row?.game_id ?? subject;
  const game = gameOf(core, gameId);
  const score = scoreRow(core, gameId);
  const who = (discordId: string | null | undefined) => {
    const person = discordId ? personOf(sql, discordId) : null;
    return person ? name(nameOf(sql, person)) : "Somebody";
  };
  const line = () => {
    if (!game || !score) return "That game is gone";
    const now =
      score.goals_for === null || score.goals_against === null
        ? undefined
        : `${score.goals_for}–${score.goals_against}`;
    if (row?.kind === "sheet" && row.decision)
      return SHEET_WORDS.answered(
        who(row.decided_by),
        row.decision === "apply",
      );
    if (row?.decision === "apply" || row?.decision === "keep")
      return `${who(row.decided_by)} ${row.decision === "apply" ? "took" : "kept"} ${now}`;
    if (kind === "mvp") {
      const award = sql
        .exec<{ person_id: string | null; set_by: string }>(
          "SELECT person_id, set_by FROM game_awards WHERE game_id = ? AND award = 'mvp'",
          gameId,
        )
        .toArray()[0];
      return award?.person_id
        ? `${who(award.set_by)} picked ${name(nameOf(sql, award.person_id))} as MVP`
        : "No MVP to pick";
    }
    if (!now) return "No score to enter";
    return score.result_source === "ca"
      ? `${who(score.result_by)} entered ${now}`
      : `${now} is in, from the league`;
  };
  return sentence({
    say: game ? `${name(game.team_name)}: ${line()}` : line(),
    buttons: wayDown(core, gameId),
  });
}

/** A question that reached its Captain, or an edit of one that did: what team's notices report back. */
export function finalSent(
  core: Core,
  noticeId: string,
  sent: { channelId: string; messageId: string },
) {
  const { kv } = core.storage;
  if (noticeId.startsWith(EDIT)) {
    kv.delete(`${ASKED}${noticeId.slice(EDIT.length)}`);
    return;
  }
  kv.put<Sent>(`${ASKED}${noticeId}`, {
    ...sent,
    until: Math.floor(Date.now() / 1000) + OVER,
  });
}

/** Where an edit of a sent question goes; undefined for any other notice. */
export function finalEdit(core: Core, noticeId: string) {
  if (!noticeId.startsWith(EDIT)) return undefined;
  return (
    core.storage.kv.get<Sent>(`${ASKED}${noticeId.slice(EDIT.length)}`) ??
    ("drop" as const)
  );
}

/** A question answered while it waited is not sent. */
export function finalReady(core: Core, noticeId: string): "send" | "drop" {
  if (noticeId.startsWith(EDIT)) return "send";
  const [, kind = "", subject = ""] = noticeId.split(":");
  return stands(core, kind, subject) ? "send" : "drop";
}

type Settle = ReturnType<typeof sentQuestions>[number] & {
  act: "forget" | "edit" | "remove";
};

/** What is left to do with the questions already sent: edit the answered ones, take away the replaced ones. */
function settled(core: Core, now: number) {
  const sent = sentQuestions(core);
  const reached = new Set(sent.map((one) => one.noticeId));
  return sent.flatMap((one): Settle[] => {
    if (one.sent.until <= now) return [{ ...one, act: "forget" as const }];
    if (!stands(core, one.kind, one.subject))
      return one.sent.edited ? [] : [{ ...one, act: "edit" as const }];
    return one.kind === "score" &&
      reached.has(one.noticeId.replace(":score:", ":again:"))
      ? [{ ...one, act: "remove" as const }]
      : [];
  });
}

async function settle(core: Core, now: number, token: string | undefined) {
  for (const one of settled(core, now)) {
    if (one.act === "edit") {
      const userId = one.noticeId.slice(one.noticeId.lastIndexOf(":") + 1);
      enqueueNotice(core.storage, {
        id: `${EDIT}${one.noticeId}`,
        userId,
        message: forServer(core.storage, () =>
          answer(core, one.kind, one.subject),
        ),
        ring: "captain.score",
        startsAt: null,
        module: "team",
      });
      core.storage.kv.put<Sent>(one.key, { ...one.sent, edited: true });
      continue;
    }
    if (one.act === "remove")
      try {
        await discordRequest(
          "DELETE",
          `/channels/${one.sent.channelId}/messages/${one.sent.messageId}`,
          undefined,
          token,
        );
      } catch (error) {
        // Gone already, or not ours to take away any more: the old message stays.
        if (
          !(error instanceof DiscordError) ||
          error.status === 429 ||
          error.status >= 500
        )
          throw error;
      }
    core.storage.kv.delete(one.key);
  }
}

/** Queues each question once, to whoever captains the team when it is due, then tidies the ones already sent. */
export async function askCaptains(core: Core, now: number, token?: string) {
  const guildId = core.storage.kv.get<string>("guild-id");
  if (!guildId) return;
  for (const ask of asks(core, now)) {
    if (ask.at > now || core.storage.kv.get(told(ask))) continue;
    const cas = currentCa(core, ask.game.team_id);
    if (!cas.length) continue;
    const message = forServer(core.storage, () => ask.message(guildId));
    for (const ca of cas)
      enqueueNotice(core.storage, {
        id: `${ask.id}:${ca.discordId}`,
        userId: ca.discordId,
        message,
        ring: ask.ring,
        startsAt: ask.game.starts_at,
        module: "team",
      });
    core.storage.kv.put(told(ask), 1);
  }
  await settle(core, now, token);
}

export const askWakes = (core: Core, now: number) => [
  ...asks(core, now)
    .filter(
      (ask) =>
        !core.storage.kv.get(told(ask)) &&
        currentCa(core, ask.game.team_id).length,
    )
    .map((ask) => Math.max(ask.at, now) * 1000),
  ...settled(core, now)
    .filter((one) => one.act !== "forget")
    .map(() => now * 1000),
];

const refused = (context: Parameters<TeamHandler>[0], say: string) => ({
  type: 4,
  data: {
    ...only(
      sentence({ say, buttons: wayDown(context.core, context.target.subject) }),
    ),
    flags: 32768 | 64,
  },
});

const said = (context: Parameters<TeamHandler>[0], say: string) => ({
  type: 7,
  data: only(
    sentence({ say, buttons: wayDown(context.core, context.target.subject) }),
  ),
});

/** The message answered on says so itself: it is not edited again. */
function answered({ core, i }: Parameters<TeamHandler>[0]) {
  for (const one of sentQuestions(core))
    if (one.sent.messageId === i.message?.id) core.storage.kv.delete(one.key);
}

/** One write by whoever pressed, once per interaction. Their rank is read by the write, in the same step. */
const write =
  (
    change: (
      context: Parameters<TeamHandler>[0],
      seat: NonNullable<ReturnType<typeof standing>>,
      now: number,
    ) => string,
  ): TeamHandler =>
  (context) =>
    runMutation(
      context.core.storage,
      "mutations",
      `tm-int:${context.i.id}`,
      () => {
        const seat = standing(context, context.actor);
        try {
          if (!seat) throw new InputError("Only a Captain or Alternate can.");
          const done = change(context, seat, Math.floor(Date.now() / 1000));
          answered(context);
          return said(context, done);
        } catch (error) {
          if (!(error instanceof InputError || error instanceof GamedayRefusal))
            throw error;
          return refused(context, error.message);
        }
      },
    );

const gamedayCaller = (
  context: Parameters<TeamHandler>[0],
  seat: NonNullable<ReturnType<typeof standing>>,
) => ({ discordId: context.actor.id, rank: seat.who.rank });

const openScore: TeamHandler = (context) => {
  // The letter may be gone since the message was sent: no form for somebody who could not send it.
  const checked = own(context, context.target.subject);
  if ("error" in checked) return noScore(context, checked.error);
  return openScoreForm(context, checked.game, scoreId(context, "score-submit"));
};

/** Somebody who is not a manager either is told whose this is. */
const noScore = (context: Parameters<TeamHandler>[0], error: object) =>
  "error" in allowedWriter(context, context.target.subject)
    ? refused(context, "Only a Captain or Alternate can.")
    : error;

const scoreId = (context: Parameters<TeamHandler>[0], action: string) =>
  `tm:dm:${context.i.data?.custom_id?.split(":")[2]}:${context.target.subject}:${action}`;

const submitScore: TeamHandler = (context) =>
  runMutation(
    context.core.storage,
    "mutations",
    `tm-int:${context.i.id}`,
    () => {
      const checked = own(context, context.target.subject);
      if ("error" in checked) return noScore(context, checked.error);
      const saved = saveScore(
        context,
        checked.game,
        checked.caller,
        scoreId(context, "score"),
      );
      if ("refusal" in saved) return { type: 4, data: saved.refusal };
      answered(context);
      return said(context, saved.done);
    },
  );

const pickMvp = write((context, seat, now) => {
  const gameId = context.target.subject;
  const personId = (context.i.data as { values?: string[] }).values?.[0];
  if (!personId) throw new InputError("Pick a player.");
  // The first pick counts and can be changed, so the version is the one standing now.
  applyGamedayOp(context.core.storage.sql, gamedayCaller(context, seat), now, {
    action: "mvp-set",
    gameId,
    personId,
    expectedVersion: mvpRow(context.core, gameId)?.version ?? null,
  });
  return `${name(nameOf(context.core.storage.sql, personId))} is MVP`;
});

const decide = (decision: "apply" | "keep") =>
  write((context, seat, now) => {
    decideReview(
      context.core.storage.sql,
      {
        actorId: context.actor.id,
        access: context.access,
        rank: seat.who.rank,
      },
      now,
      context.target.subject,
      decision,
      undefined,
      context.core,
      undefined,
      context.target.arg ?? "",
    );
    return decision === "apply"
      ? "The league’s score is in"
      : "Our score stays";
  });

/** The sheet's own buttons: the one shown is the one decided, or nothing is. */
const decideSheet = (decision: "apply" | "keep") =>
  write((context, seat, now) => {
    const id = context.target.subject;
    const row = reviewRow(context.core, id);
    if (row && String(row.updated_at) !== context.target.arg)
      throw new InputError("That changed. Look again.");
    decideReview(
      context.core.storage.sql,
      {
        actorId: context.actor.id,
        access: context.access,
        rank: seat.who.rank,
      },
      now,
      id,
      decision,
      undefined,
      context.core,
    );
    return decision === "apply" ? SHEET_WORDS.taken : SHEET_WORDS.stays;
  });

export const DM_FINAL_HANDLERS: Partial<Record<string, TeamHandler>> = {
  score: openScore,
  "score-submit": submitScore,
  "mvp-pick": pickMvp,
  "result-use": decide("apply"),
  "result-keep": decide("keep"),
  "sheet-use": decideSheet("apply"),
  "sheet-keep": decideSheet("keep"),
};

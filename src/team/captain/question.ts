/** A Captain's question to the team: its message in the team's channel with a button for each answer. */

import { Temporal } from "@js-temporal/polyfill";
import { QUESTION_SEEN } from "../../copy";
import { dayOfDate } from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import type { Core, PostKind } from "../../core/module";
import { teamPostChannel } from "../../core/slots";
import {
  atMost,
  F,
  form,
  type Part,
  press,
  row,
  text,
  view,
} from "../../discord/parts";
import { refused } from "../../discord/refusals";
import { under } from "../../discord/views/private";
import { escapeMarkdown } from "../../discord-layout";
import { modalValue } from "../../discord-ui";
import { pictured } from "../../pictures/attach";
import { votesPicture } from "../../pictures/team";
import { type Message, noMentions } from "../../protocol";
import type { CardGame } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import { playingSeat } from "../game-discord";
import { settingsOf } from "../posts";
import { allowedTeam, kept } from "./games";
import { allowed, gid, namesIn, nowSeconds, show } from "./part";
import {
  addQuestion,
  askedSince,
  closeQuestion,
  findQuestion,
  isAsking,
  openQuestions,
  openUntil,
  type Question,
  questionPostId,
  takeDownQuestion,
  vote,
  votesOf,
} from "./question-store";
import { whatIsUp } from "./words";

export const QUESTION_POST = "question";
const OPEN_AT_ONCE = 3;
const A_DAY = 10;
const QUESTION_MAX = 60;
const ANSWER_MAX = 40;

/** The day a game is on, as `Wed`. */
const weekday = (game: CardGame) =>
  dayOfDate(
    Temporal.Instant.fromEpochMilliseconds(game.starts_at * 1000)
      .toZonedDateTimeISO(game.time_zone)
      .toPlainDate()
      .toString(),
    null,
  ).split(/[ ,]/)[0];

/* ---- the message in the channel */

/** A question that is over still leads somewhere: every message has a control. */
const ONWARD = row([press("next", "tm:me:-:next")]);

const votesText = (count: number) =>
  count === 1 ? "1 vote" : `${count} votes`;

function channelMessage(core: Core, question: Question): Message {
  const sql = core.storage.sql;
  const answers = JSON.parse(question.answers) as string[];
  const votes = votesOf(sql, question.id);
  const names = namesIn(sql, question.team_id);
  const asker =
    question.asked_by === "gone" ? "" : names.written(question.asked_by);
  const tally = answers.map((answer, at) => ({
    at,
    answer: escapeMarkdown(answer),
    who: votes
      .filter((one) => one.answer === at)
      .map((one) => names.written(one.person_id)),
  }));
  const asking = isAsking(question, nowSeconds());
  const counted = (asking ? tally : [...tally].sort(byCount))
    .filter((one) => one.who.length)
    .map((one) => `**${one.answer}, ${one.who.length}:** ${atMost(one.who)}`)
    .join("\n");
  const title = escapeMarkdown(question.text);
  if (asking) {
    const about = [
      asker && `${asker} asks`,
      openUntil(question, settingsOf(core)?.timeZone),
    ]
      .filter(Boolean)
      .join(". ");
    return {
      flags: 32768,
      allowed_mentions: noMentions,
      components: [
        text(`### ${title}${about ? `\n${about}` : ""}`),
        ...(counted ? [text(counted)] : []),
        text(QUESTION_SEEN),
        row(
          answers.map((answer, at) =>
            press("vote", `${gid(question.id, "vote")}:${at}`, {
              label: answer,
            }),
          ) as unknown as Parameters<typeof row>[0],
        ),
      ],
    } as Message;
  }
  const [first, second] = [...tally].sort(byCount);
  const won =
    first && first.who.length > (second?.who.length ?? 0) ? first : undefined;
  const total = won
    ? `${won.who.length} of ${votesText(votes.length)}`
    : votes.length
      ? votesText(votes.length)
      : "No votes";
  return pictured(
    {
      flags: 32768,
      allowed_mentions: noMentions,
      components: [
        text(
          [
            `### ${won ? won.answer : title}`,
            ...(won ? [title] : []),
            asker ? `${asker} asked. ${total}` : total,
          ].join("\n"),
        ),
        ...(counted ? [text(counted)] : []),
        ONWARD,
      ],
    } as Message,
    won &&
      votesPicture(
        core,
        question.team_id,
        [...tally].sort(byCount).map((one) => ({
          word: answers[one.at] ?? "",
          votes: one.who.length,
        })),
      ),
  );
}

const byCount = (a: { who: string[] }, b: { who: string[] }) =>
  b.who.length - a.who.length;

const found = (core: Core, postId: string) =>
  findQuestion(core.storage.sql, postId.slice(questionPostId("").length));

export const questionPost: PostKind = {
  render(core, post) {
    const question = found(core, post.id);
    if (!question) return null;
    if (!question.text)
      return {
        flags: 32768,
        allowed_mentions: noMentions,
        components: [text("Taken down"), ONWARD],
      } as Message;
    return channelMessage(core, question);
  },
  phase: (core, post) =>
    found(core, post.id)?.closed_at === null ? "open" : "closed",
  edges: () => [],
  ring: "team.question",
  startsAt(core, post) {
    const question = found(core, post.id);
    return question?.ends_at ?? undefined;
  },
  mentions: () => ({ parse: [], users: [], roles: [] }),
};

/* ---- asking */

const questionForm = (game: CardGame, now: number) => {
  const drop = game.starts_at > now;
  return form(gid(game.id, "question-send"), "Ask the team", [
    F.write("q", "Question", { must: true, max: QUESTION_MAX }),
    F.write("a", "Answers, one a line", {
      long: true,
      must: true,
      max: 200,
      hint: "2 to 4",
    }),
    F.choose("end", "Open until", [
      ...(drop
        ? [
            {
              value: "game",
              label: `Puck drop on ${weekday(game)}`,
              on: true,
            },
          ]
        : []),
      { value: "day", label: "Tomorrow, 6:00 PM", on: !drop },
      { value: "me", label: "I close it" },
    ]),
  ] as unknown as Parameters<typeof form>[2]);
};

const ask: TeamHandler = (context) => {
  const checked = allowed(context, context.target.subject);
  if ("error" in checked) return checked.error;
  return questionForm(checked.game, nowSeconds());
};

const read = (context: TeamContext, id: string) => {
  const value = modalValue(context.i, id);
  return [value?.value ?? value?.values ?? ""].flat()[0] ?? "";
};

/** What was typed, or what is wrong with it. */
function typed(context: TeamContext, game: CardGame, now: number) {
  const question = read(context, "q").replaceAll(/\s+/g, " ").trim();
  const answers = read(context, "a")
    .split("\n")
    .map((one) => one.trim())
    .filter(Boolean);
  const end = read(context, "end") || "me";
  if (!question || question.length > QUESTION_MAX)
    return { wrong: `Write a question of ${QUESTION_MAX} letters or fewer` };
  if (answers.length < 2 || answers.length > 4)
    return { wrong: "Give 2 to 4 answers, one a line" };
  if (answers.some((one) => one.length > ANSWER_MAX))
    return { wrong: `Keep each answer to ${ANSWER_MAX} letters or fewer` };
  if (new Set(answers.map((one) => one.toLowerCase())).size !== answers.length)
    return { wrong: "Two answers are the same" };
  if (end === "game" && game.starts_at <= now)
    return { wrong: "That puck has dropped" };
  if (!["game", "day", "me"].includes(end))
    return { wrong: "Choose how long it is open" };
  const until =
    end === "day"
      ? Math.floor(
          Temporal.Instant.fromEpochMilliseconds(now * 1000)
            .toZonedDateTimeISO(game.time_zone)
            .toPlainDate()
            .add({ days: 1 })
            .toZonedDateTime({
              timeZone: game.time_zone,
              plainTime: "18:00",
            }).epochMilliseconds / 1000,
        )
      : null;
  return { question, answers, until, drop: end === "game" ? 1 : 0 };
}

/** One new question, once per press. */
const send: TeamHandler = (context) => {
  const { core, i, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const checked = allowed(context, target.subject);
    if ("error" in checked) return checked.error;
    const { game, seat } = checked;
    // An archived team asks nothing, from a form left open too.
    const team = allowedTeam(context, game.team_id);
    if ("error" in team) return team.error;
    const now = nowSeconds();
    const channel = teamPostChannel(core, game.team_id);
    const input = typed(context, game, now);
    const wrong = !channel
      ? "There is no team channel to ask in"
      : openQuestions(sql, game.team_id, now).length >= OPEN_AT_ONCE
        ? `${OPEN_AT_ONCE} questions are open already`
        : askedSince(sql, game.team_id, now - 86_400) >= A_DAY
          ? `The team has had ${A_DAY} questions in a day`
          : input.wrong;
    if (!channel || wrong || input.wrong !== undefined)
      return show(
        context,
        kept(context, wrong ?? "", gid(game.id, "question-send"), {
          again: gid(game.id, "question"),
        }),
      );
    const id = crypto.randomUUID();
    addQuestion(sql, {
      id,
      team_id: game.team_id,
      game_id: game.id,
      text: input.question,
      answers: JSON.stringify(input.answers),
      asked_by: seat.personId,
      asked_at: now,
      until_at: input.until,
      at_drop: input.drop,
      closed_at: null,
    });
    const ends = input.drop
      ? game.starts_at
      : (input.until ?? now + 90 * 86_400);
    sql.exec(
      `INSERT INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject)
       VALUES (?, ?, ?, ?, ?, 0, 'team', ?)`,
      questionPostId(id),
      QUESTION_POST,
      channel.channelId,
      (ends + 7 * 86_400) * 1000,
      Date.now(),
      game.id,
    );
    return show(context, whatIsUp(context, game, { done: "It goes out now" }));
  });
};

/* ---- the answers */

const gone = () => refused("That question is gone", [ONWARD]);

const answer: TeamHandler = (context) => {
  const { core, i, target } = context;
  const sql = core.storage.sql;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const question = findQuestion(sql, target.subject);
    if (!question?.text) return show(context, gone());
    const team = sql
      .exec<{ name: string }>(
        "SELECT name FROM teams WHERE id = ?",
        question.team_id,
      )
      .toArray()[0];
    const at = playingSeat(context, question.team_id, team?.name ?? "");
    if (at.error) return at.error;
    const now = nowSeconds();
    const answers = JSON.parse(question.answers) as string[];
    const chosen = Number(target.arg);
    if (!isAsking(question, now))
      return show(context, refused("That question is closed", [ONWARD]));
    if (!Object.hasOwn(answers, target.arg ?? "")) return show(context, gone());
    const held = vote(sql, question.id, at.seat.personId, chosen, now);
    return show(
      context,
      view({
        done:
          held === null
            ? "Your answer is taken back"
            : `You answered ${escapeMarkdown(answers[held] ?? "")}`,
        body: [text(escapeMarkdown(question.text))],
        ways: under(context, "everything"),
      }),
    );
  });
};

/* ---- closing and taking down */

/** The open question and the game it was asked beside, for a Captain or Alternate of its team. */
const forAsker =
  (run: (context: TeamContext, question: Question) => object): TeamHandler =>
  (context) => {
    const question = findQuestion(
      context.core.storage.sql,
      context.target.subject,
    );
    if (!question?.text) return show(context, gone());
    const checked = allowedTeam(context, question.team_id);
    return "error" in checked ? checked.error : run(context, question);
  };

const back = (question: Question) =>
  press("back", gid(question.game_id ?? "-", "words"));

const about = (context: TeamContext, question: Question, done?: string) => {
  const open = isAsking(question, nowSeconds());
  const body: Part[] = [
    text(
      `### ${escapeMarkdown(question.text)}\n${open ? openUntil(question, settingsOf(context.core)?.timeZone) || "Open until you close it" : "Closed"}`,
    ),
    row([
      ...(open ? [press("closeask", gid(question.id, "question-close"))] : []),
      press("take", gid(question.id, "question-drop")),
      back(question),
    ] as unknown as Parameters<typeof row>[0]),
  ];
  return view({ done, body, ways: under(context, "everything") });
};

const mend = forAsker((context, question) =>
  show(context, about(context, question)),
);

const close = forAsker((context, question) => {
  const sql = context.core.storage.sql;
  closeQuestion(sql, question.id, nowSeconds());
  return show(
    context,
    about(context, findQuestion(sql, question.id) ?? question, "Closed"),
  );
});

const drop = forAsker((context, question) => {
  takeDownQuestion(context.core.storage.sql, question.id, nowSeconds());
  return show(
    context,
    view({
      done: "Taken down",
      body: [row([back(question)])],
      ways: under(context, "everything"),
    }),
  );
});

export const QUESTION_HANDLERS: Partial<Record<string, TeamHandler>> = {
  question: ask,
  "question-send": send,
  vote: answer,
  "question-mend": mend,
  "question-close": close,
  "question-drop": drop,
};

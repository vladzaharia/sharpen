// The thumbs under what Hone+ says, in the reader's own private message. Every id carries the state it wants, so a
// press delivered twice ends the same.
import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { rowsOfFour } from "../../discord/parts";
import { chosenEmoji, keepOrder } from "../../discord-layout";
import { modalValue, onPrivate, privateReply } from "../../discord-ui";
import { InputError } from "../../errors";
import type { Message, MessageRows } from "../../protocol";
import type { TeamContext } from "../discord";
import { leagueOnly } from "../night-goals";
import { check, keyOf, row, type Training } from "./discord-controls";
import {
  COMMENT,
  type RatingChange,
  REASONS,
  type Reason,
  type Subject,
  type Verdict,
} from "./rating-types";
import { answersOf, type Kept, rate, ratingsFor } from "./ratings";
import { honeView } from "./view";

const WORDS: Record<Reason, [code: string, label: string]> = {
  notMe: ["n", "Not me"],
  didntHappen: ["h", "Didn't happen"],
  notUseful: ["u", "Not useful"],
  wrongTeam: ["t", "Wrong team"],
  wrongPosition: ["p", "Wrong position"],
};
const QUESTION: Record<Verdict, string> = {
  up: "What helped?",
  down: "What was off?",
};
/** In an id: no reason, which takes the saved one back. */
const NONE = "x";

const rows = (...given: MessageRows) => rowsOfFour(keepOrder(given));
/** An answer's name in an id. A play's is marked, so a press says what it was about once the answer is gone. */
const tag = (key: string) =>
  `${key.startsWith("play:") ? "p" : ""}${keyOf(key)}`;
/** An id's argument: the answer, what the press says of it, and what its page needs to be drawn again. */
const argument = (...parts: string[]) => parts.filter(Boolean).join(".");

/**
 * "Helpful" and "Not helpful" for one answer, marked as the reader left them. Nothing where the reader rates nothing.
 * `view`: what the page needs to be drawn again that the answer does not say.
 */
export function rateRow(
  c: Training,
  key: string | undefined,
  view = "",
): MessageRows {
  const data = c.data.rate;
  if (!data || !key) return [];
  const verdict = data.mine[key]?.verdict;
  const hash = tag(key);
  const thumb = (own: Verdict, label: string) => {
    const at = argument(hash, view);
    return verdict === own
      ? // Pressed again it is taken back. The sign stays the thumb's own.
        chosenEmoji(
          c.button("rate-none", label, at, 1),
          own === "up" ? "helpful" : "not_helpful",
        )
      : c.button(`rate-${own}`, label, at);
  };
  return rows(
    row(
      thumb("up", "Helpful"),
      thumb("down", "Not helpful"),
      ...(verdict === "up"
        ? [c.button("rate-say", "Comment", argument(hash, "u", view))]
        : []),
    ),
  );
}

/** The page an answer stands on, as the press that draws it, without its "train-" or "group-". */
function pageOf(
  subject: Subject,
  key: string,
  view: string,
): { action: string; arg?: string; value?: string } {
  const role = view === "g" ? "goalie" : view === "s" ? "skater" : "";
  switch (subject.kind) {
    case "play": {
      // `play:<clip>.<side>.<metric>`
      const clip = key.slice("play:".length).split(".").slice(0, -2).join(".");
      return {
        action: "clip",
        arg: argument(role, keyOf(subject.game)),
        value: keyOf(clip),
      };
    }
    case "step":
      return { action: "develop", arg: role || "skater" };
    case "habit":
      return {
        action: "scout",
        arg: `${keyOf(subject.opponent)}.d.${subject.metric}`,
        value: view || "all",
      };
    case "lineup":
      return { action: "why-lines" };
    case "review":
      return { action: "review", arg: argument(role, "overall") };
  }
}

/** "What was off?" in place of the message's own controls; its words and pictures stay. */
function asking(message: Message, controls: MessageRows): Message {
  type Part = { type: number; components?: Part[] };
  const bare = (parts: Part[]): Part[] => {
    const kept = parts.flatMap((part) =>
      part.type === 1
        ? []
        : part.type === 17
          ? [{ ...part, components: bare(part.components ?? []) }]
          : [part],
    );
    while (kept.at(-1)?.type === 14) kept.pop();
    return kept;
  };
  const added = [
    { type: 10, content: QUESTION.down },
    ...controls,
  ] as unknown as Part[];
  const parts = bare((message.components ?? []) as unknown as Part[]);
  const box = parts.findLast((part) => part.type === 17);
  if (box) box.components?.push(...added);
  else parts.push(...added);
  return { ...message, components: parts as Message["components"] };
}

function reasons(
  c: Training,
  subject: Subject,
  chosen: Reason | undefined,
  hash: string,
  view: string,
) {
  const own =
    (subject.kind === "play" && subject.about === "me") ||
    (subject.kind === "review" && subject.who === "me");
  return rows(
    row(
      ...REASONS[subject.kind]
        .filter((reason) => reason !== "notMe" || own)
        .map((reason) => {
          const [code, label] = WORDS[reason];
          const marked = reason === chosen;
          return c.button(
            "rate-why",
            label,
            argument(hash, marked ? NONE : code, view),
            marked ? 1 : 2,
          );
        }),
      c.button("rate-say", "Comment", argument(hash, "d", view)),
    ),
    row(c.button("rate-back", "Back", argument(hash, view))),
  );
}

function commentForm(c: Training, verdict: Verdict) {
  const question = QUESTION[verdict];
  const modal = new ModalBuilder()
    .setTitle(question)
    .setCustomId(c.id("rated", c.arg))
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(question)
        .setDescription("Only Sharpen reads this.")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("comment")
            .setStyle(2)
            .setMaxLength(COMMENT)
            .setRequired(false),
        ),
    );
  return { type: 9, data: modal.toJSON() };
}

/**
 * A press on a thumb, a reason, "Comment", "Back" or the sent form. What it says is saved before anything is drawn.
 * `draw` answers as a press on the answer's own page would, and throws where that press would be refused. The page
 * stays on the answer pressed; "Back" leaves it, and the page is drawn as it opens now.
 */
export function rateAction(
  c: Training,
  action: string,
  draw: (context: TeamContext, kept?: Kept) => object,
): object | undefined {
  if (action !== "rated" && !action.startsWith("rate-")) return;
  const { context, sql, actor } = c;
  const coded = ["rate-why", "rate-say", "rated"].includes(action);
  const [hash = "", ...rest] = c.arg.split(".");
  const code = coded ? (rest.shift() ?? "") : "";
  const view = rest[0] ?? "";

  const verdict: Verdict = code === "u" ? "up" : "down";
  let change: RatingChange | undefined;
  if (action === "rate-up") change = { verdict: "up" };
  else if (action === "rate-down") change = { verdict: "down" };
  else if (action === "rate-none") change = { verdict: null };
  else if (action === "rate-why") {
    const reason = (Object.keys(WORDS) as Reason[]).find(
      (name) => WORDS[name][0] === code,
    );
    check(reason || code === NONE);
    change = { verdict: "down", reason: reason ?? null };
  } else if (action === "rated") {
    const comment = modalValue(context.i, "comment")?.value?.trim();
    // An empty form says nothing: what is stored stays.
    if (comment) change = { verdict, comment };
  } else check(action === "rate-back" || action === "rate-say");

  // The view anew inside the transaction, so a right lost a moment ago counts.
  const done = context.core.storage.transactionSync(() => {
    const data = honeView(leagueOnly(sql), actor);
    const answers = answersOf(sql, actor, data);
    const found = [...answers].find(([key]) => tag(key) === hash);
    if (!found) return;
    const [key, answer] = found;
    let saved: ReturnType<typeof rate> | undefined;
    // A delivery that arrives late never turns back a later press.
    if (change)
      c.once(() => {
        saved = rate(sql, actor, data, key, change);
      });
    if (saved && "gone" in saved) return;
    const rating =
      saved && "rating" in saved
        ? saved.rating
        : ratingsFor(sql, actor, answers).mine[key];
    // With a wait, the words are only when to try again.
    const bad =
      saved && "bad" in saved
        ? `${saved.wait ? "Too many tries. " : ""}${saved.bad}`
        : undefined;
    return { ...answer, key, rating, bad };
  });
  if (!done)
    return c.page(
      "Reviews",
      [hash.startsWith("p") ? "This clip has changed." : "This has changed."],
      [row(c.button("review", "Reviews"), c.home)],
    );
  check(!done.bad, done.bad);
  if (action === "rate-say") return commentForm(c, verdict);
  if (action === "rated" && !onPrivate(context.i))
    return privateReply(change ? "Comment saved" : "Nothing changed", [
      row(c.home),
    ]);

  const page = pageOf(done.subject, done.key, view);
  const shown =
    action === "rate-down" || action === "rate-why"
      ? (message: Message) =>
          asking(
            message,
            reasons(c, done.subject, done.rating?.reason, hash, view),
          )
      : (message: Message) => message;
  const respond = context.core.respond;
  const redraw = {
    ...context,
    core: {
      ...context.core,
      // A page with a picture leaves this way; the others come back.
      ...(respond && {
        respond: (message: Message) =>
          respond(message.pictures ? shown(message) : message),
      }),
    },
    i: {
      ...context.i,
      type: 3,
      data: {
        custom_id: context.i.data?.custom_id,
        values: page.value === undefined ? undefined : [page.value],
      },
    },
    target: {
      ...context.target,
      action: `${c.staff ? "group" : "train"}-${page.action}`,
      arg: page.arg,
    },
  } as TeamContext;
  let reply: { type: number; data?: Message };
  try {
    reply = draw(
      redraw,
      action === "rate-back" ? undefined : done,
    ) as typeof reply;
  } catch (error) {
    // What was said is saved by now: a page that cannot be drawn again is no refusal.
    if (!change || !(error instanceof InputError)) throw error;
    return privateReply("Saved", [row(c.home)]);
  }
  return reply.data?.components ? { ...reply, data: shown(reply.data) } : reply;
}

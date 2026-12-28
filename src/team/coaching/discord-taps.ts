// "Is this you?" in Discord. Reading a film and saving an answer wait on storage, so both happen before the press is
// routed (`Workshop.handle`); the pages here draw what came of it.

import { watchClip } from "../../copy";
import { clock, dayLabel } from "../../core/game-clock";
import { atMost } from "../../discord/parts";
import { escapeMarkdown } from "../../discord-layout";
import type { MessageRows } from "../../protocol";
import { parseTeamId } from "../discord-controls";
import { filmClock } from "../film-facts";
import { check, row, type Training } from "./discord-controls";
import type { TapAnswer, TapPress, Taps } from "./record/tap-types";
import type { Scrimmage } from "./scrimmage-types";

/**
 * What came of the read or the press. `refused`: why the press saved nothing. `own`: the player's shifts as the film's
 * record tells them.
 */
export type TapsRead = (
  | { taps: Taps; refused?: string }
  | { failed: true }
  | { none: true }
) & { own?: { from: number; to: number }[] | "failed" };

// A shift's name is two numbers with a dot, which parts a custom id's argument. In base 36 to fit its 40 characters.
const numbers = (shift: string) => shift.split(".").map(Number);
const written = (shift: string) =>
  numbers(shift)
    .map((n) => n.toString(36))
    .join("_");
const shiftOf = (word = "") =>
  word
    .split("_")
    .map((n) => Number.parseInt(n, 36))
    .join(".");
// A skipped one is carried shorter still: three names in full would not fit. It only has to differ from the others
// that are asked.
const skipped = (shift: string) => {
  const [path = 0, first = 0] = numbers(shift);
  return ((path * 144_000 + first) % 36 ** 4).toString(36);
};
const dated = /^\d{4}-\d\d-\d\d$/;

/** The film a press is about, and the answer it gives. Nothing: a press that shows none of the player's shifts. */
export function tapsPress(custom: string, values: string[] = []) {
  const target = parseTeamId(custom);
  const verb =
    /^train-scrim-(you|me|not|untap|compare|date|jersey|shift|study)$/.exec(
      target?.action ?? "",
    )?.[1];
  if (target?.scope !== "me" || !verb) return;
  const path = [...(target.arg ?? "").split("."), ...values];
  const date = path.findLast((part) => dated.test(part));
  if (!date || (verb === "date" && path[0] !== "mine")) return;
  const answer: TapAnswer | null | undefined =
    verb === "me" || verb === "not"
      ? verb
      : verb === "untap"
        ? null
        : undefined;
  const press: TapPress | undefined =
    answer === undefined ? undefined : { shift: shiftOf(path[1]), answer };
  // The number whose page the press opens. Nothing: the page is the player's own whatever it is.
  const number =
    ["compare", "jersey", "shift", "study"].includes(verb) && path[0] !== "mine"
      ? path[verb === "compare" ? 0 : 1]
      : undefined;
  return {
    team: target.subject,
    film: `scrimmage-${date}`,
    press,
    sweater: number === "t" ? undefined : number,
  };
}

/** An answer and the moment that was asked about, as it was said then. */
const named = ({ answer, clip }: Taps["answered"][number]) =>
  `${answer === "me" ? "Me" : "Not me"}, ${filmClock(Math.floor(clip.from))}`;

const myShifts = (c: Training, date: string) =>
  c.button("scrim-compare", "My shifts", `mine.${date}`);

/** "Is this you?" on its own row of My shifts, while something is asked or answered. */
export function tapsEntry(c: Training, date: string): MessageRows {
  const read = c.context.core.honeTaps;
  if (!read || !("taps" in read)) return [];
  const { ask, answered } = read.taps;
  return ask.length || answered.length
    ? [row(c.button("scrim-you", "Is this you?", date))]
    : [];
}

/**
 * The question in place of the page that was pressed. `skipped` is carried in the buttons alone: nothing is stored.
 * Nothing: every open shift was skipped, so the caller goes back to My shifts.
 */
export function tapsPage(c: Training, s: Scrimmage, action: string) {
  const read = c.context.core.honeTaps;
  check(!c.staff && read, "Scrimmage unavailable.");
  const [, pressed, carried = ""] = c.arg.split(".");
  const verb = action.slice("scrim-".length);
  const shift = shiftOf(c.value ?? pressed);
  const day = `Scrimmage, ${dayLabel(s.startsAt, c.data.now)}`;
  const page = (title: string, lines: string[], rows: MessageRows) =>
    c.page(title, lines, rows, true);

  if ("none" in read)
    return page(
      "No shifts to check",
      [day],
      [row(myShifts(c, s.date), c.home)],
    );
  if ("failed" in read) {
    const saving = verb !== "you";
    const arg = verb === "untap" ? `${s.date}.${written(shift)}` : c.arg;
    return page(
      saving ? "Couldn’t save" : "Couldn’t load shifts",
      [day],
      [row(c.button(action, "Try again", arg, 1), myShifts(c, s.date))],
    );
  }

  const { taps, refused } = read;
  // The shifts skipped in this visit, those that are still asked.
  const skips = (verb === "you" ? (pressed ?? "") : carried)
    .split("-")
    .filter((word) => taps.ask.some((q) => skipped(q.shift) === word));
  const question = taps.ask.find((q) => !skips.includes(skipped(q.shift)));
  // After an answer the page stays, to say what came of it.
  if (!question && taps.ask.length && verb === "you") return;

  const given = taps.answered.find((a) => a.shift === shift);
  const status =
    verb === "you"
      ? ""
      : refused
        ? refused
        : verb === "untap"
          ? "Answer taken back"
          : given?.answer === "not"
            ? "Left out of My shifts"
            : // Two who say Me to one shift count for neither: saved, and in nobody's list.
              given && taps.mine.includes(given.from)
              ? "Added to My shifts"
              : given
                ? "Answer saved"
                : "Film changed";

  // The moment that is asked about: said here, and where its button opens.
  const moment = question && Math.floor(question.clip.from);
  const rows: MessageRows = [];
  if (question) {
    const at = [s.date, written(question.shift), skips.join("-")]
      .filter(Boolean)
      .join(".");
    rows.push(
      row(
        c.button("scrim-me", "Me", at),
        c.button("scrim-not", "Not me", at),
        c.button(
          "scrim-you",
          "Skip",
          `${s.date}.${[...skips, skipped(question.shift)].join("-")}`,
        ),
      ),
    );
  }
  const takes = taps.answered;
  if (takes.length > 2)
    rows.push(
      c.select(
        "scrim-untap",
        "Take back",
        takes.map((a) => ({
          label: named(a),
          value: written(a.shift),
        })),
        s.date,
      ),
    );
  rows.push(
    row(
      ...(moment !== undefined && moment < s.endsAt - s.startsAt
        ? [
            c.open(watchClip(filmClock(moment)), {
              scrimmage: s.date,
              number: s.myNumber,
              replay: moment,
            }),
          ]
        : []),
      ...(takes.length > 2
        ? []
        : takes.map((a) =>
            c.button(
              "scrim-untap",
              `Take back ${named(a).toLowerCase()}`,
              `${s.date}.${written(a.shift)}`,
            ),
          )),
      myShifts(c, s.date),
    ),
  );

  return page(
    taps.ask.length ? "Is this you?" : "Nothing left to check",
    [
      question
        ? `Shift ${question.number} of ${question.of}, ${filmClock(Math.floor(question.clip.from))} into the film. Question ${taps.answered.length + 1} of ${taps.questions}.`
        : "",
      question?.with.length
        ? `On the ice with ${atMost(question.with.map(escapeMarkdown))}`
        : "",
      `${day}, ${clock(s.startsAt)}`,
      status,
    ],
    rows,
  );
}

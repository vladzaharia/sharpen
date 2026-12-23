/**
 * Every "no". `refuse(reason, facts, to)` says what did not happen, the fact behind it, and the next step.
 * The table below names the next step of each reason: one without it does not compile, and `to` must give an
 * address for each step it names. "back" is the way back to what the press was about, given as `rows`.
 */
import { escapeMarkdown, messageRows } from "../discord-layout";
import type { MessageRows } from "../protocol";
import {
  type Action,
  type Buttons,
  cut,
  name,
  only,
  type Private,
  press,
  refusal,
  row,
  sentence,
} from "./parts";

type Next = "back" | readonly [Action] | readonly [Action, Action];
type Reason = {
  say: (f: never) => string;
  note?: (f: never) => string;
  next: Next;
};

export const REASONS = {
  // Too late
  played: {
    say: () => "That game is played. Nothing was saved",
    next: "back",
  },
  answers_closed: {
    say: (f: { time: string; answer: string }) =>
      `Answers closed at ${f.time}. You are still ${f.answer}`,
    next: "back",
  },
  started: {
    say: (f: { time: string }) =>
      `The game started at ${f.time}. Your answer was not saved`,
    next: "back",
  },
  reserve_late: {
    say: () => "Too late to reserve. You have no slot",
    next: "back",
  },
  cancel_late: {
    say: () => "Too late to cancel. Your slot stands",
    next: "back",
  },
  week_over: {
    say: () => "That week is over. Nothing was saved",
    next: "back",
  },
  underway: {
    say: (f: { time: string }) =>
      `The game started at ${f.time}. Nothing was saved`,
    next: "back",
  },
  // Full
  session_full: {
    say: (f: { slots: number }) =>
      f.slots === 1
        ? "The slot is taken. You have none"
        : `All ${f.slots} slots are taken. You have none`,
    next: "back",
  },
  role_full: {
    say: (f: { day: string }) => `${f.day} is full. You were not added`,
    next: "back",
  },
  // Not allowed
  settings: {
    say: () => "Settings are on the dashboard. Nothing changed",
    next: "back",
  },
  server_only: {
    say: () => "Sessions live in the server. Nothing was made",
    next: "back",
  },
  server_press: {
    say: () => "That only works in the server. Nothing was saved",
    next: "back",
  },
  sharpeners_only: {
    say: () => "Only sharpeners can confirm a pair. Nothing was saved",
    next: "back",
  },
  members_only: {
    say: (f: { team: string }) => `For ${name(f.team)} only. You have no slot`,
    next: "back",
  },
  role_only: {
    say: (f: { role: string }) => `For <@&${f.role}> only. You have no slot`,
    next: "back",
  },
  not_on: {
    say: (f: { team: string }) =>
      `You are not on the ${name(f.team)} yet. Nothing was saved`,
    next: "back",
  },
  not_in: {
    say: () => "You are not in for that game. Nothing was saved",
    next: "back",
  },
  // Somebody was faster
  faster: {
    say: (f: { by: string; what: string; time: string }) =>
      `${name(f.by)} was faster. ${f.what} at ${f.time}`,
    next: ["open"],
  },
  put_away: {
    say: (f: { by: string; time: string }) =>
      `${name(f.by)} put this away at ${f.time}. It is done`,
    next: ["open"],
  },
  /** Somebody was faster, where who and when are not known. */
  beaten: {
    say: () => "Somebody was faster. Nothing was saved",
    next: "back",
  },
  /** Over, and not by another person: one's own earlier press, or the system. */
  settled: { say: () => "That is already settled", next: "back" },
  // Changed meanwhile
  cancelled: {
    say: (f: { day: string }) =>
      `${f.day} is cancelled. Nobody needs your answer`,
    next: ["next"],
  },
  left_server: {
    say: (f: { name: string }) => `${name(f.name)} left the server`,
    next: ["else"],
  },
  two_captains: {
    say: () => "Two Captains, one list. Yours is not sent yet",
    next: ["keep", "use"],
  },
  outdated: {
    say: () => "This list is out of date. Nothing was saved",
    next: "back",
  },
  // A date or a time that can't be read
  unread: {
    say: (f: { typed: string; kind: "day" | "time"; like: string }) =>
      `"${escapeMarkdown(cut(f.typed, 24))}" is not a ${f.kind}. Nothing was saved`,
    note: (f: { typed: string; kind: "day" | "time"; like: string }) =>
      `Write it like ${f.like}. The rest of the form is kept.`,
    next: ["reopen"],
  },
  skipped_hour: {
    say: (f: { time: string; day: string }) =>
      `${f.time} does not exist on ${f.day}. Nothing was saved`,
    note: () => "The clocks go forward that night",
    next: ["reopen"],
  },
  /** Any other field a form refuses, in the form's own words. */
  form: {
    say: (f: { why: string }) => first(f.why),
    note: () => "Nothing was saved. The rest of the form is kept.",
    next: ["reopen"],
  },
  outdated_button: {
    say: () => "That button is out of date. Nothing was saved",
    next: "back",
  },
  game_gone: {
    say: () => "That game is gone. Nothing was saved",
    next: "back",
  },
  module_off: {
    say: (f: { what: string }) => `${f.what}. Nothing was saved`,
    next: "back",
  },
  form_gone: {
    say: () => "That form is no longer kept. Nothing was saved",
    next: "back",
  },
  // A limit
  names_limit: {
    say: (f: { most: number; over: number }) =>
      `${f.most} names fit in one ask. ${f.over} were not asked`,
    next: ["askmore"],
  },
  // No signal to Discord
  no_messages: {
    say: (f: { name: string }) =>
      `${name(f.name)} takes no messages from Sharpen`,
    next: ["else"],
  },
  channel_closed: {
    say: () => "That channel is closed to Sharpen. Nothing was posted",
    next: ["channel"],
  },
  // Something of ours broke
  broke: {
    say: () => "Nothing was saved. Something of ours broke",
    next: "back",
  },
  /** The change may have been saved: Discord refused only the answer, or nobody can tell. */
  broke_after: {
    say: () => "Something broke on our end",
    note: () => "Check before you press again.",
    next: "back",
  },
  unreadable: {
    say: (f: { what: string }) =>
      `${f.what} can't be read right now. Nothing is lost`,
    next: ["again"],
  },
} as const satisfies Record<string, Reason>;
export type ReasonId = keyof typeof REASONS;
type FactsOf<R extends ReasonId> =
  Parameters<(typeof REASONS)[R]["say"]> extends [infer F]
    ? F
    : Record<string, never>;
type Ways<R extends ReasonId> =
  (typeof REASONS)[R]["next"] extends readonly (infer A)[]
    ? { [K in A & Action]: string }
    : { rows: MessageRows };

const first = (words: string) => words.replace(/\.$/, "");
/** The words of a reason alone, for an error whose way back is known where it is caught. */
export function says<R extends ReasonId>(reason: R, facts: FactsOf<R>): string {
  return (REASONS[reason] as Reason).say(facts as never);
}
export function refuse<R extends ReasonId>(
  reason: R,
  facts: FactsOf<R>,
  to: Ways<R>,
): Private {
  const { say, note, next } = REASONS[reason] as Reason;
  if (next === "back")
    return refused(
      say(facts as never),
      (to as { rows: MessageRows }).rows,
      note?.(facts as never),
    );
  const steps = next.map((action) =>
    press(action, (to as Record<string, string>)[action] ?? ""),
  );
  return refusal({
    say: say(facts as never),
    note: note?.(facts as never),
    buttons: steps as unknown as Buttons,
  });
}

const isButton = (part: MessageRows[number]["components"][number]) =>
  part.type === 2;
/** A refusal in the words of the rule that made it. Its first sentence leads; the rest stands under it. */
export function refused(
  words: string,
  rows: MessageRows,
  note?: string,
): Private {
  // "Nothing was saved" belongs to the sentence before it, so only words too long for one line are parted.
  let [, lead = words, rest] =
    [...words].length > 60 ? (/^(.+?[.?!]) (.+)$/s.exec(words) ?? []) : [];
  // A first sentence that is still too long for one line stands under what happened.
  if ([...lead].length > 60)
    [lead, rest] = ["Nothing was saved", [lead, rest].join(" ").trim()];
  return only(
    sentence({
      mark: "denied",
      say: first(lead),
      note: [rest, note].filter(Boolean).join(" ") || undefined,
      more: messageRows(rows).flatMap((given) => {
        if (!given.components.every(isButton)) return [given];
        const kept: MessageRows = [];
        for (let at = 0; at < given.components.length; at += 4)
          kept.push(row(given.components.slice(at, at + 4) as never));
        return kept;
      }),
    }),
  );
}

/** A press from outside a server is refused in the words of what was pressed. */
export const outsideServer = (data?: { custom_id?: string; name?: string }) =>
  data?.name === "sharpen" || data?.custom_id?.startsWith("sharpen:")
    ? ("server_only" as const)
    : ("server_press" as const);

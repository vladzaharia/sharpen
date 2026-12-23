/**
 * Every "no". `refuse(reason, facts, to)` says what did not happen, the fact behind it, and the next step.
 * The table below names the next step of each reason: one without it does not compile, and `to` must give an
 * address for each step it names. "back" is the way back to what the press was about, given as `rows`.
 */
import { escapeMarkdown, messageRows } from "../discord-layout";
import { DrawnRefusal } from "../errors";
import type { Message, MessageRows } from "../protocol";
import {
  type Action,
  type Buttons,
  cut,
  name,
  only,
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
  started: {
    say: (f: { time: string }) =>
      `The game started at ${f.time}. Your answer was not saved`,
    next: "back",
  },
  reserve_late: {
    say: (_: { since: string; by: string }) =>
      "Too late to reserve. You have no slot",
    note: (f: { since: string; by: string }) =>
      `Closed since ${f.since}. <@${f.by}> can still take you as a Walk-in`,
    next: "back",
  },
  cancel_late: {
    say: (_: { since: string; slot: string }) =>
      "Too late to cancel. Your slot stands",
    note: (f: { since: string; slot: string }) =>
      `Closed since ${f.since}. Skates in at ${f.slot}`,
    next: "back",
  },
  underway: {
    say: (f: { time: string }) =>
      `The game started at ${f.time}. Nothing was saved`,
    next: "back",
  },
  // Not theirs to do
  pair_refused: {
    say: () => "Only sharpeners can confirm a pair. Nothing was saved",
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
  // Not allowed
  settings: {
    say: () => "Settings are on the dashboard. Nothing changed",
    next: "back",
  },
  answer_others: {
    say: (f: { who: string }) => `Only ${f.who} can answer for others`,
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
  book_first: {
    say: (f: { role: string; from: string }) =>
      `<@&${f.role}> book first. You have no slot yet`,
    note: (f: { role: string; from: string }) =>
      `Everyone can reserve from ${f.from}`,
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
  // A date or a time that can't be read
  unread: {
    say: (f: { typed: string; kind: "day" | "time"; like: string }) =>
      `"${escapeMarkdown(cut(f.typed, 24))}" is not a ${f.kind}${f.kind === "time" ? ". Nothing was saved" : ""}`,
    note: (f: {
      typed: string;
      kind: "day" | "time";
      like: string;
      kept?: string;
    }) =>
      f.kind === "time"
        ? `Write it like ${f.like}. The rest of the form is kept.`
        : [`Write it like ${f.like}`, f.kept && escapeMarkdown(f.kept)]
            .filter(Boolean)
            .join(". "),
    next: ["reopen"],
  },
  no_session: {
    say: (f: {
      date: string;
      time: string;
      what: string;
      slots: string;
      posted: string;
    }) =>
      `“${escapeMarkdown(cut(f.date, 12))}, ${escapeMarkdown(cut(f.time, 8))}” is not a date and time`,
    note: (f: { what: string; slots: string; posted: string }) =>
      `No session was made. You wrote ${escapeMarkdown(cut(f.what, 60))}, ${escapeMarkdown(cut(f.slots, 4))} slots, posted ${f.posted}`,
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
  // Ice times
  ice_full: {
    say: (f: { when: string }) => `${f.when} is full. You were not added`,
    note: () => "The arena may still have a waitlist",
    next: ["another", "site"],
  },
  ice_started: {
    say: (f: { when: string; at: string }) =>
      `${f.when}'s ice started at ${f.at}. You were not added`,
    next: ["another"],
  },
  ice_unread: {
    say: (f: { rink: string }) =>
      `${f.rink.length <= 10 ? `${f.rink}'s` : "The arena's"} times can't be read right now. Nothing was saved`,
    next: ["again", "site"],
  },
  outdated_button: {
    say: () => "That button is out of date. Nothing was saved",
    next: "back",
  },
  played: {
    say: (f: { next?: string }) =>
      f.next
        ? `That game is played. Your next one is ${f.next}`
        : "That game is played. Nothing was saved",
    next: "back",
  },
  cancelled: {
    say: (f: { day: string; postponed?: boolean }) =>
      `${f.day} is ${f.postponed ? "postponed" : "cancelled"}. Nobody needs your answer`,
    next: ["next"],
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
  // No signal to Discord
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
/** The same reason, to be thrown: the words with their note and the one step that leads on. */
export function drawn<R extends ReasonId>(
  message: string,
  reason: R,
  facts: FactsOf<R>,
  step: Parameters<typeof press>,
): DrawnRefusal {
  const { note } = REASONS[reason] as Reason;
  return new DrawnRefusal(message, {
    say: says(reason, facts),
    note: note?.(facts as never),
    rows: [row([press(...step)])],
  });
}
export function refuse<R extends ReasonId>(
  reason: R,
  facts: FactsOf<R>,
  to: Ways<R>,
): Message {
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
): Message {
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

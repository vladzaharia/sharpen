import type { MessageRows } from "./protocol";

/** `discord` of a day or a time nobody can read: the form comes back with what was typed. */
export const UNREAD = "Nobody can read that day or time";
export class InputError extends Error {
  /** The form field that caused the refusal, when one did. */
  field?: string;
  /** How a Discord reply words the refusal; the message is what the web shows. */
  discord?: string;
  constructor(message: string, field?: string, discord?: string) {
    super(message);
    this.name = "InputError";
    this.field = field;
    this.discord = discord;
  }
}
/** A "no" that is drawn with a line under it and a next step of its own. */
export class DrawnRefusal extends InputError {
  readonly note?: string;
  readonly rows: MessageRows;
  constructor(
    message: string,
    drawn: { say: string; note?: string; rows: MessageRows },
  ) {
    super(message, undefined, drawn.say);
    this.note = drawn.note;
    this.rows = drawn.rows;
  }
}
/** A day nobody can read, with what the refusal says about the rest of the form. */
export class UnreadDay extends InputError {
  readonly facts: { typed: string; kind: "day"; like: string; kept?: string };
  constructor(field: string, facts: UnreadDay["facts"]) {
    super(`"${facts.typed.slice(0, 24)}" is not a day`, field);
    this.facts = facts;
  }
}
/** A local time the clocks jump over: the message for the web, the facts for Discord's words. */
export class SkippedHour extends InputError {
  readonly facts: { time: string; day: string };
  constructor(message: string, facts: { time: string; day: string }) {
    super(message, "time");
    this.facts = facts;
  }
}

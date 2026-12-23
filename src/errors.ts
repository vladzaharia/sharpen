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
/** A local time the clocks jump over: the message for the web, the facts for Discord's words. */
export class SkippedHour extends InputError {
  readonly facts: { time: string; day: string };
  constructor(message: string, facts: { time: string; day: string }) {
    super(message, "time");
    this.facts = facts;
  }
}

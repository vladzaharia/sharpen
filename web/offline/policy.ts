type Whose<Data> =
  | { of: "person" }
  /** A team's answer goes with the team: it says which one it was for. */
  | { of: "team"; team(data: Data): string };

/** What an answer tells the app about who is signed in, before a page opens with it. */
type Opens<Data> = {
  /** The Discord id of the person the server answered. Another person's copies go first. */
  person?(data: Data): string;
  /** Changes with the person's roles and modules in the server. The server's copies go when it does. */
  grants?(data: Data): string;
  /** Every server the person belongs to. Copies of any other server go. */
  servers?(data: Data): string[];
};

type Stored<Data, Fields> = Whose<Data> & {
  /** Whether it names other people: it goes when somebody is blocked. */
  names: boolean;
  /** Raised when the shape of `Fields` changes; an older record is ignored and deleted. */
  version: number;
  /** What is written. A field that is not named here is not written. */
  fields(data: Data): Fields;
  /** When it ends, in epoch ms. `confirmed` is when the server last confirmed the person. */
  until(data: Data, confirmed: number): number;
};
export type Kept<Data, Fields = unknown> = Stored<Data, Fields> & {
  /** Back to what the screen reads. Left-out facts are absent, never invented. */
  restore(kept: Fields): Data;
  /** Set on what a page needs before it can open: the server is asked first, and the saved copy stands in when it fails or is slow. */
  opens?: Opens<Data>;
};
/** How long and which part of an answer may stay on the phone. */
export type Keep<Data, Fields = unknown> = "never" | Kept<Data, Fields>;
/** Kept for a part of the screen alone, in that part's own type. The rest of the screen waits for the server. */
export type KeptPart<Data, Part, Fields = unknown> = Stored<Data, Fields> & {
  restore(kept: Fields): Part;
  opens?: undefined;
};

/** Whether a write waits for a signal. "waits": through the queue; "needs": the control is disabled without one. */
export type WriteMode = "waits" | "needs";

const HOUR = 3_600_000;
const OWN_DAYS = { stride: 14, rally: 7 } as const;

/** The reader's own data. */
export const untilOwn = (
  confirmed: number,
  app: keyof typeof OWN_DAYS = "stride",
) => confirmed + OWN_DAYS[app] * 24 * HOUR;
/** What names others in a game, from the game's end in epoch seconds. */
export const untilOthersInGame = (end: number) => end * 1000 + 24 * HOUR;
/** A sharpening session's queue and names, from the session's end in epoch seconds. */
export const untilSession = (end: number) => end * 1000 + 12 * HOUR;

/** The named fields and nothing else. */
export function pick<Value extends object, Key extends keyof Value>(
  value: Value,
  keys: readonly Key[],
): Pick<Value, Key> {
  const picked = {} as Pick<Value, Key>;
  for (const key of keys)
    if (value[key] !== undefined) picked[key] = value[key];
  return picked;
}

/** A name or a note without the Discord id it may carry: a mention, or an account that never set a name. */
export const withoutIds = (text: string) =>
  text.replace(/<@!?\d+>|\d{15,}/g, "").trim();

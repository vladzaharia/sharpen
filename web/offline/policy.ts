type Whose<Data> =
  /** A person's own answer says which teams' data is in it: it goes with any of them. */
  | { of: "person"; teams(data: Data): string[] }
  /** A team's answer goes with the team: it says which one it was for. */
  | { of: "team"; team(data: Data): string };

export type Who = { discordId: string; personId: string | null };

/** What an answer tells the app about who is signed in, before a page opens with it. */
type Opens<Data> = {
  /** Who the server answered. Another person's copies go first. */
  person?(data: Data): Who;
  /** Changes with the person's roles and modules in the server. The server's copies go when it does. */
  grants?(data: Data): string;
  /** Every server the person belongs to. Copies of any other server go; their changes wait on. */
  servers?(data: Data): string[];
};

type Stored<Data, Fields> = Whose<Data> & {
  /** Whether it names other people: it goes when somebody is blocked. */
  names: boolean;
  /** Raised when the shape of `Fields` changes; an older record is ignored and deleted. */
  version: number;
  /** What is written. A field that is not named here is not written. */
  fields(data: Data): Fields;
  /** Every team the person is on. What was kept of any other team goes. */
  myTeams?(data: Data): string[];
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

const EMOJI = /<a?:\w+:\d+>/;
const LINK = /\b(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?[/?#][^\s<>]*/;
/** A Discord link that names an account. */
const ACCOUNT = /discord(?:app)?\.com\/\S*(?:users|avatars)\/\d/i;
const WORDS = new RegExp(
  `(${EMOJI.source}|${LINK.source})|<[@#][!&]?\\d+>|\\d{15,}`,
  "gi",
);
/** Words somebody wrote, without the Discord id they may carry: a mention, or an account that never set a name. An emoji's own id stays, and a link stays whole or goes whole. */
export const withoutIds = (text: string) =>
  text
    .replace(WORDS, (_, whole?: string) =>
      whole && !ACCOUNT.test(whole) ? whole : "",
    )
    .trim();

/** The named fields, their words `withoutIds`. */
export function words<Value extends object, Key extends keyof Value>(
  value: Value,
  keys: readonly Key[],
): Pick<Value, Key> {
  const picked = pick(value, keys);
  for (const key of keys) {
    const text = picked[key];
    if (typeof text === "string")
      picked[key] = withoutIds(text) as Value[Key] & string;
  }
  return picked;
}

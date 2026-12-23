type Issued = {
  id: string;
  issues: { kind: string; hard: boolean }[];
};

/** Who among these ids the server says is suspended for the game: marking them here asks first. */
export const suspendedOf = <P extends Issued>(people: P[], ids: string[]) =>
  people.filter(
    (person) =>
      ids.includes(person.id) &&
      person.issues.some((issue) => issue.kind === "suspended"),
  );

/** How many of these ids count toward the start: no hard issue on the server's list, as the server's minimum counts them. */
export const eligibleAmong = (people: Issued[], ids: string[]) =>
  people.filter(
    (person) =>
      ids.includes(person.id) && !person.issues.some((issue) => issue.hard),
  ).length;

/** The window before the start in which the count is called out, in the server's time. */
export const START_WINDOW_MS = 15 * 60_000;
export const inStartWindow = (startsAt: number, serverNowMs: number) =>
  serverNowMs < startsAt * 1000 &&
  serverNowMs >= startsAt * 1000 - START_WINDOW_MS;

/** How many more eligible players the start needs, in the window; 0 otherwise. */
export const shortBy = (
  here: number,
  minimum: number | null,
  inWindow: boolean,
) => (minimum && inWindow && here < minimum ? minimum - here : 0);

let short = 0;
const listeners = new Set<() => void>();
/** Roll call publishes the shortfall; the hero appends it to its countdown line, so nothing is added or moved. */
export const publishShort = (value: number) => {
  if (value === short) return;
  short = value;
  for (const listener of listeners) listener();
};
export const subscribeShort = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const readShort = () => short;

/** A press this soon after somebody else's change was aimed at what stood before it. */
export const MOMENT_MS = 1200;

export type Changes = Map<string, { version: number; at: number }>;

/** When this page first showed each mark as it stands. What it opened with, and its own, is no change. */
export function changesSeen(
  before: Changes | null,
  rows: { personId: string; version: number; byId: string | null }[],
  viewerId: string,
  now: number,
): Changes {
  return new Map(
    rows.map((row) => {
      const known = before?.get(row.personId);
      const theirs = before !== null && row.byId !== viewerId;
      return [
        row.personId,
        known?.version === row.version
          ? known
          : { version: row.version, at: theirs ? now : 0 },
      ];
    }),
  );
}

export const justChanged = (changes: Changes | null, id: string, now: number) =>
  now - (changes?.get(id)?.at ?? 0) < MOMENT_MS;

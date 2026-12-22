import type { Person } from "./person";
import type { Who } from "./policy";
import type { Part, Saved } from "./saved";

/** The changes that wait to be sent. */
export type Queue = {
  clear(): Promise<void>;
  drop(server: string, team?: string): Promise<void>;
  /** Removes what somebody other than `who` left, by the names in it, and says whether anything of `who` waits. */
  keepOnly(server: string, who: Who): Promise<boolean>;
};

type Dependencies = {
  person: Person;
  saved: Saved;
  /** Deletes every database of saved answers but the one of `keep`. */
  removeShelves(keep: () => string | undefined, known?: string): Promise<void>;
  queue: Queue;
  /** Removes the service worker and its files. */
  files(): Promise<void>;
  /** Runs before anything is deleted, so an answer on its way is not saved again. */
  onWipe(): void;
  /** Runs when a step failed: something may still be there. */
  onFailed(): void;
};

/** Every way out of the phone, in one place. Nothing here rejects: a step that fails never holds up another. */
export function createWipe({
  person,
  saved,
  removeShelves,
  queue,
  files,
  onWipe,
  onFailed,
}: Dependencies) {
  const all = async (steps: (Promise<void> | undefined)[]) => {
    const ends = await Promise.allSettled(steps);
    if (ends.some(({ status }) => status === "rejected")) onFailed();
  };
  /** The note goes first: without it no database opens again. */
  function answers() {
    const known = person.holder()?.person;
    onWipe();
    person.forget();
    return removeShelves(() => person.holder()?.person, known);
  }
  /** The session ended, or cannot be told. Unsent changes wait for the same person. */
  const ended = () => all([answers()]);
  /** Deletes a part of the saved answers. If it cannot be taken out alone, everything saved goes. */
  async function part(gone: Part) {
    // The first list of teams names no lost access: what is on its way stays good.
    if (!("only" in gone)) onWipe();
    const holder = person.holder();
    if (holder && !(await saved.drop(holder, gone))) await ended();
  }
  const everything = (emptied: () => Promise<void>) => {
    // Whose changes wait stays noted until they are gone, also when the page closes in between.
    const owner = person.sender();
    const queued = emptied().then(() => person.forgetSender(owner));
    return all([answers(), queued, files()]);
  };
  return {
    /** Signed out on purpose in this app. */
    signedOut: () => everything(queue.clear),
    /** The server named somebody else, `who`. Resolves to whether changes of their own wait. */
    async replaced(server: string, who: Who) {
      let theirs = false;
      await everything(async () => {
        theirs = await queue.keepOnly(server, who);
      });
      return theirs;
    },
    ended,
    /** A server, or one team of it, no longer lets the person of the session `asked` in. */
    lost(asked: string, server: string, team?: string) {
      // Only their own changes go: a confirmation has removed everybody else's.
      // With nobody confirmed in that session, what waits may be somebody else's.
      const theirs = person.holder()?.marker === asked;
      return all([
        part(team ? { server, team } : { server }),
        theirs ? queue.drop(server, team) : undefined,
      ]);
    },
    /** Answers that may no longer be right, while unsent changes still are. */
    outdated: part,
    /** Somebody was blocked: what names people goes. */
    blocked: (server: string) => part({ server, names: true }),
  };
}
export type Wipe = ReturnType<typeof createWipe>;

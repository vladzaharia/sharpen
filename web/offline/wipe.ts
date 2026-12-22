import type { Person } from "./person";
import type { Who } from "./policy";
import type { Part, Saved } from "./saved";

/** The changes that wait to be sent. */
export type Queue = {
  clear(): Promise<void>;
  drop(server: string, team?: string): Promise<void>;
  /** Removes what somebody other than `who` left. */
  keepOnly(server: string, who: Who): Promise<void>;
};

type Dependencies = {
  person: Person;
  saved: Saved;
  /** Deletes every database of saved answers but the one of `keep`. */
  removeShelves(keep: () => string | undefined, known?: string): Promise<void>;
  queue: Queue;
  /** Removes the service worker and its files. */
  files(): Promise<void>;
  /** The phone app drops what it holds of the page and its plans, where the page runs in one. */
  device(): Promise<void>;
  /** Runs before anything is deleted, so an answer on its way is not saved again. */
  onWipe(): void;
};

/** Every way out of the phone, in one place. Nothing here rejects: a step that fails never holds up another. */
export function createWipe({
  person,
  saved,
  removeShelves,
  queue,
  files,
  device,
  onWipe,
}: Dependencies) {
  const all = async (steps: (Promise<void> | undefined)[]) => {
    await Promise.allSettled(steps);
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
    onWipe();
    const holder = person.holder();
    if (holder && !(await saved.drop(holder, gone))) await ended();
  }
  /** Signed out on purpose in this app, which tells the phone itself. */
  const signedOut = () => {
    // Whose changes wait stays noted until they are gone, also when the page closes in between.
    const owner = person.sender();
    const emptied = async () => {
      await queue.clear();
      person.forgetSender(owner);
    };
    return all([answers(), emptied(), files()]);
  };
  return {
    signedOut,
    /** The server named somebody else. The phone app comes last: it reaches less than the page does. */
    async replaced() {
      await signedOut();
      await all([device()]);
    },
    ended,
    /** A server, or one team of it, no longer lets the person in. */
    lost: (server: string, team?: string) =>
      all([
        part(team ? { server, team } : { server }),
        queue.drop(server, team),
      ]),
    /** Answers that may no longer be right, while unsent changes still are. */
    outdated: part,
    /** Somebody was blocked: what names people goes. */
    blocked: (server: string) => part({ server, names: true }),
  };
}
export type Wipe = ReturnType<typeof createWipe>;

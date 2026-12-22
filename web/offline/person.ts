import { sha256Hex } from "../../src/sha256";

/** The person the server last confirmed here, without a readable id. */
export type Holder = {
  /** Names the person and their database. */
  person: string;
  marker: string;
  /** The server they last opened. */
  server?: string;
  /** When the server last confirmed them, in epoch ms. */
  confirmedAt: number;
  /** When reads were last fetched ahead, in epoch ms. */
  filledAt?: number;
  /** The teams the server last listed for the person, by server. */
  teams?: Record<string, string[]>;
};
export type Notes = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const HOLDER = "sharpen-holder";
/** Outlives the holder when a session expires, so that unsent changes meet only their own person. */
const SENDER = "sharpen-sender";

const tag = (salt: string, id: string) =>
  sha256Hex(new TextEncoder().encode(`${salt}\0${id}`)).slice(0, 32);

type Dependencies = {
  /** Undefined where the browser keeps nothing for this page. */
  notes(): Notes | undefined;
  marker(): string | undefined;
  now(): number;
};

/**
 * "none": nobody was confirmed. "held": the same session. "changed": another
 * session, none that can be told (signed out on another Sharpen site, or a
 * browser that dropped the marker), or a clock that stands before the last
 * confirmation. Only the server can say who it is now.
 */
export type Standing = "none" | "held" | "changed";

export function createPerson({ notes, marker, now }: Dependencies) {
  const attempt = <T>(run: (notes: Notes) => T): T | undefined => {
    try {
      const store = notes();
      return store && run(store);
    } catch {
      return undefined;
    }
  };
  const readNote = <T>(name: string, valid: (value: T) => boolean) =>
    attempt((store) => {
      const value = JSON.parse(store.getItem(name) ?? "null") as T | null;
      return value && valid(value) ? value : undefined;
    });
  const write = (name: string, value: object) =>
    attempt((store) => {
      store.setItem(name, JSON.stringify(value));
      return true;
    }) ?? false;
  const remove = (name: string) =>
    attempt((store) => store.removeItem(name)) as undefined;

  const holder = () =>
    readNote<Holder>(
      HOLDER,
      (value) =>
        typeof value.person === "string" &&
        typeof value.marker === "string" &&
        typeof value.confirmedAt === "number",
    );
  const sender = () =>
    readNote<{ salt: string; tag: string }>(
      SENDER,
      (value) =>
        typeof value.salt === "string" && typeof value.tag === "string",
    );

  return {
    holder,
    standing(): Standing {
      const held = holder();
      if (!held) return "none";
      return marker() === held.marker && now() >= held.confirmedAt
        ? "held"
        : "changed";
    },
    /** Whether what is on the phone, answers or unsent changes, was left by somebody else. */
    isOther(id: string): boolean {
      const held = holder();
      if (held) return held.person !== tag(held.marker, id);
      const left = sender();
      return left !== undefined && left.tag !== tag(left.salt, id);
    },
    /** Whether `held` was noted for this person. */
    isNamed: (held: Holder, id: string) => held.person === tag(held.marker, id),
    /** Notes the person the server confirmed under this marker. False where nothing can be kept. */
    confirm(id: string, current: string, server?: string): boolean {
      const held = holder();
      const person = tag(current, id);
      const kept = write(HOLDER, {
        ...(held?.person === person ? held : {}),
        person,
        marker: current,
        server,
        confirmedAt: now(),
      } satisfies Holder);
      write(SENDER, { salt: current, tag: person });
      return kept;
    },
    filled(at: number | undefined) {
      const held = holder();
      if (held) write(HOLDER, { ...held, filledAt: at } satisfies Holder);
    },
    /** Whether the server has listed the person's teams here before. */
    teamsListed: (server: string) => !!holder()?.teams?.[server],
    /** Whether the listed teams leave out `team`. */
    leftOut(server: string, team: string) {
      const listed = holder()?.teams?.[server];
      return !!listed && !listed.includes(team);
    },
    /** The teams of an earlier answer that this one no longer lists. */
    teamsLost: (server: string, listed: string[]) =>
      (holder()?.teams?.[server] ?? []).filter((id) => !listed.includes(id)),
    /** Notes the teams the server listed. */
    listed(server: string, teams: string[]) {
      const held = holder();
      if (held)
        write(HOLDER, {
          ...held,
          teams: { ...held.teams, [server]: teams },
        } satisfies Holder);
    },
    /** Names whose unsent changes wait; undefined when there is no note of it. */
    sender: () => sender()?.tag,
    /** Forgets the person. Whose changes wait stays noted. */
    forget: () => remove(HOLDER),
    /** Forgets whose changes waited, unless somebody else's do by now. */
    forgetSender(tag: string | undefined) {
      if (sender()?.tag === tag) remove(SENDER);
    },
  };
}
export type Person = ReturnType<typeof createPerson>;

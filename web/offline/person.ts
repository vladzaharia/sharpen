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
};
export type Notes = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const HOLDER = "sharpen-holder";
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
 * "none": nobody was confirmed. "held": the same session. "left": signed out,
 * here or on another Sharpen site. "changed": another session, or a clock that
 * stands before the last confirmation.
 */
export type Standing = "none" | "held" | "left" | "changed";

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
      const current = marker();
      if (!current) return "left";
      return current === held.marker && now() >= held.confirmedAt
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
    /** Forgets the person. `sender` too, when their unsent changes go as well. */
    forget({ sender: alsoSender }: { sender: boolean }) {
      remove(HOLDER);
      if (alsoSender) remove(SENDER);
    },
  };
}
export type Person = ReturnType<typeof createPerson>;

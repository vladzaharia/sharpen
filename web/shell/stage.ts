import { createContext, useContext, useLayoutEffect, useState } from "react";
import type { Paint } from "../../packages/ui/src/paint";
import type { Job } from "../../src/shell/jobs";

export type Field = {
  paint: Paint;
  quiet?: boolean;
  /** What lies under the right end on a narrow screen, when that is another field. */
  far?: Paint;
};

/** What the frame draws around a page, told by the page itself. */
export type Stage = {
  /** The field under the header. */
  setTop(field: Field | null): void;
  /** The open block, when its own edge is lit. The long cut beside it is lit as well. */
  setLit(field: Field | null): void;
  /** Where "Details" goes among the quiet actions. */
  setQuiet(change: (before: HTMLElement | null) => HTMLElement | null): void;
  /** Names the page in the browser. */
  name(title: string): void;
  /** A page stands: it takes the focus if another one was there before, and is named. */
  arrive(title: string, heading: HTMLElement | null): void;
};
export const StageContext = createContext<Stage | null>(null);
export function useStage(): Stage {
  const stage = useContext(StageContext);
  if (!stage) throw new Error("Outside the shell");
  return stage;
}

export type Named = { field: Field; frame: boolean; turn: number };
/** Every field a standing part has named, the one that counts last. */
const named = new WeakMap<Stage["setTop"], Named[]>();
let turns = 0;
/** A frame lies under every part, and a part under the ones drawn inside it. */
export function nameField(all: Named[], said: Named) {
  const over = all.findIndex((other) =>
    other.frame === said.frame ? other.turn > said.turn : said.frame,
  );
  all.splice(over < 0 ? all.length : over, 0, said);
}

/** Colors the header like the field under it. Without a paint it says nothing, so a page keeps
 * what a part inside it says; a part that goes hands back what was named before it. `frame` is
 * said by what stands around a page, and counts only while nothing in the page says more. */
export function useTop(
  paint: Paint | null,
  quiet = false,
  far?: Paint,
  frame = false,
) {
  // The wait of a page also stands where there is no shell.
  const setTop = useContext(StageContext)?.setTop;
  // Effects run from the inside out, rendering from the outside in: only the second is an order.
  const [turn] = useState(() => ++turns);
  // A team's paint is written anew at every render.
  const key = JSON.stringify([paint, far]);
  useLayoutEffect(() => {
    const [own, end] = JSON.parse(key) as [Paint | null, Paint | null];
    if (!own || !setTop) return;
    const field: Field = { paint: own, quiet, ...(end && { far: end }) };
    const said: Named = { field, frame, turn };
    const all = named.get(setTop) ?? [];
    named.set(setTop, all);
    nameField(all, said);
    setTop(all.at(-1)?.field ?? null);
    return () => {
      all.splice(all.indexOf(said), 1);
      setTop(all.at(-1)?.field ?? null);
    };
  }, [key, quiet, frame, turn, setTop]);
}

export type Tally = { seen: Job[]; left: number; done: number };

/** One slat a job. It lights when the job is done, not when its time was up. After the last one,
 * new jobs start a new count. */
export function tally(before: Job[], jobs: Job[], now: number): Tally {
  const open = new Set(jobs.map(({ id }) => id));
  const past = before.filter(
    ({ id, until }) => !open.has(id) && !(until !== undefined && until <= now),
  );
  const fresh =
    jobs.length > 0 &&
    before.length > 0 &&
    !before.some(({ id }) => open.has(id));
  const done = fresh ? [] : past;
  return {
    seen: [...done, ...jobs],
    left: jobs.length,
    done: done.length,
  };
}

/** How something that was pressed is found again on a page that was drawn anew. */
export type Pressed = {
  tag: string;
  id: string;
  href: string | null;
  words: string;
};
export const pressedOn = (target: EventTarget | null): Pressed | null => {
  const at =
    target instanceof Element && target.closest<HTMLElement>("a, button");
  return at
    ? {
        tag: at.localName,
        id: at.id,
        href: at.getAttribute("href"),
        words: wordsOf(at),
      }
    : null;
};
const wordsOf = (element: Element) =>
  element.getAttribute("aria-label") ?? element.textContent?.trim() ?? "";

export function findPressed(
  root: Element,
  { tag, id, href, words }: Pressed,
): HTMLElement | undefined {
  const all = [...root.querySelectorAll<HTMLElement>(tag)].filter(
    (element) =>
      element.getClientRects().length > 0 && !element.closest("[inert]"),
  );
  // React's own ids change with every mount.
  if (id && !/[«»:_]/.test(id)) return all.find((element) => element.id === id);
  const same = all.filter((element) => element.getAttribute("href") === href);
  return (
    same.find((element) => wordsOf(element) === words) ??
    (href ? same[0] : undefined)
  );
}

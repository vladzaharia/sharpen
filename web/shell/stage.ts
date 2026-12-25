import { createContext, useContext, useLayoutEffect } from "react";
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

/** Every field a standing part has named, the last one on top. */
const named = new WeakMap<Stage["setTop"], Field[]>();

/** Colors the header like the field under it. Without a paint it says nothing, so a page keeps
 * what a part inside it says; a part that goes hands back what was named before it. */
export function useTop(paint: Paint | null, quiet = false, far?: Paint) {
  // The wait of a page also stands where there is no shell.
  const setTop = useContext(StageContext)?.setTop;
  // A team's paint is written anew at every render.
  const key = JSON.stringify([paint, far]);
  useLayoutEffect(() => {
    const [own, end] = JSON.parse(key) as [Paint | null, Paint | null];
    if (!own || !setTop) return;
    const field: Field = { paint: own, quiet, ...(end && { far: end }) };
    const fields = named.get(setTop) ?? [];
    named.set(setTop, fields);
    fields.push(field);
    setTop(field);
    return () => {
      fields.splice(fields.indexOf(field), 1);
      setTop(fields.at(-1) ?? null);
    };
  }, [key, quiet, setTop]);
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

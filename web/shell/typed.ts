import { useLayoutEffect, useState } from "react";

type Words = HTMLInputElement | HTMLTextAreaElement;

/** Whether a field that is still there holds other words than it did. */
export const changed = (
  was: ReadonlyMap<{ isConnected: boolean; value: string }, string>,
) =>
  [...was].some(([field, value]) => field.isConnected && field.value !== value);

const typedIn = (target: EventTarget | null): target is Words =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement &&
    !["search", "checkbox", "radio", "range"].includes(target.type));

/** The fields a person was in, with what each held before. */
export function useTyped(own: HTMLElement) {
  const [was] = useState(() => new Map<Words, string>());
  useLayoutEffect(() => {
    const note = ({ target }: Event) => {
      if (typedIn(target) && !was.has(target)) was.set(target, target.value);
    };
    own.addEventListener("focusin", note);
    own.addEventListener("beforeinput", note);
    return () => {
      own.removeEventListener("focusin", note);
      own.removeEventListener("beforeinput", note);
    };
  }, [own, was]);
  return () => changed(was);
}

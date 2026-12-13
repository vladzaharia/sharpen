import {
  type Ref,
  type RefObject,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** Native controls still expose their actual DOM node to the caller. */
export function useControlRef<T extends HTMLElement>(ref: Ref<T> | undefined) {
  const node = useRef<T>(null);
  useImperativeHandle(ref, () => node.current as T, []);
  return node;
}

/** The default action of a native reset runs after the listeners, even
 * after a microtask queued by a click. Read the restored values before paint. */
export function onFormReset(
  form: HTMLFormElement | null | undefined,
  reset: () => void,
) {
  if (!form) return;
  function onReset(event: Event) {
    requestAnimationFrame(() => {
      if (!event.defaultPrevented) reset();
    });
  }
  form.addEventListener("reset", onReset);
  return () => form.removeEventListener("reset", onReset);
}

export function useFormReset(
  node: RefObject<
    HTMLInputElement | HTMLTextAreaElement | HTMLFieldSetElement | null
  >,
  reset: () => void,
) {
  useLayoutEffect(() =>
    onFormReset(node.current?.form, () => {
      if (node.current) reset();
    }),
  );
}

/** Complex controls share the native field's reset behavior. */
export function useChoice<T>(
  node: RefObject<HTMLInputElement | HTMLFieldSetElement | null>,
  props: {
    value?: T;
    defaultValue?: T;
    onValueChange?: (value: T) => void;
  },
  empty: T,
) {
  const [draft, setDraft] = useState(props.defaultValue ?? empty);
  useFormReset(node, () => {
    if (props.value === undefined) setDraft(props.defaultValue ?? empty);
  });
  return [
    props.value ?? draft,
    (next: T) => {
      if (props.value === undefined) setDraft(next);
      props.onValueChange?.(next);
    },
  ] as const;
}

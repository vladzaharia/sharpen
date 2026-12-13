import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from "react";

// Form checks native validity, including initial values and controlled resets.
// Also set it in onChange, before the event bubbles to Field.
export function useFieldValidity<
  T extends HTMLInputElement | HTMLTextAreaElement,
>(ref: Ref<T> | undefined, message: string) {
  const control = useRef<T>(null);
  useImperativeHandle(ref, () => control.current as T, []);
  useLayoutEffect(() => control.current?.setCustomValidity(message), [message]);
  return control;
}

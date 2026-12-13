import { type RefObject, useLayoutEffect, useState } from "react";
import { useFormReset } from "./input-state.js";

// An incomplete edit belongs to the value it started from. A slider or a
// swatch can replace that value and later return to the same point.
export function useColorDraft<T extends string | number>(
  control: RefObject<HTMLInputElement | null>,
  source: T,
) {
  const [draft, setDraft] = useState<{ source: T; text: string }>();
  useFormReset(control, () => setDraft(undefined));
  useLayoutEffect(() => {
    if (draft && draft.source !== source) setDraft(undefined);
  }, [draft, source]);
  return [draft?.source === source ? draft.text : undefined, setDraft] as const;
}

import { useRef, useState } from "react";

/** What is saved, or what was pressed last until it is. Presses during a save are sent after it. */
export function useKept<T>(saved: T, send: (next: T) => Promise<unknown>) {
  const [draft, setDraft] = useState<{ value: T }>();
  const next = useRef<{ value: T }>(undefined);
  const running = useRef(false);
  const change = async (value: T) => {
    next.current = { value };
    setDraft({ value });
    if (running.current) return;
    running.current = true;
    while (next.current) {
      const now: { value: T } = next.current;
      next.current = undefined;
      await send(now.value);
    }
    running.current = false;
    setDraft(undefined);
  };
  return [draft ? draft.value : saved, change] as const;
}

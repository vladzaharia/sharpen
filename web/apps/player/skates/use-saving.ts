import { useState } from "react";
import { feel } from "../../../../packages/ui/src/feel";
import type { SkateLog } from "../skate-log";

export type SaveLog = (next: SkateLog) => Promise<void>;

/** One save at a time; what it says no to stands in the form. */
export function useSaving() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error>();
  const run = async (save: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await save();
    } catch (cause) {
      feel("failure");
      setError(
        cause instanceof Error
          ? cause
          : new Error("Couldn’t save on this device."),
      );
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

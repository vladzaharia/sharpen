import { useSyncExternalStore } from "react";

function onSignal(change: () => void) {
  addEventListener("online", change);
  addEventListener("offline", change);
  return () => {
    removeEventListener("online", change);
    removeEventListener("offline", change);
  };
}

/** Whether the browser has a signal, as it is now. */
export const useOnline = () =>
  useSyncExternalStore(
    onSignal,
    () => navigator.onLine,
    () => true,
  );

/** Runs `run` each time the browser says that the signal is back. */
export function onSignalBack(run: () => void, target: EventTarget = window) {
  target.addEventListener("online", run);
  return () => target.removeEventListener("online", run);
}

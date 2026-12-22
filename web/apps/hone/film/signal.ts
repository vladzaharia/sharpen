import { useSyncExternalStore } from "react";

const online = () => navigator.onLine;
function watch(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}
export const useOnline = () => useSyncExternalStore(watch, online, () => true);

import { useQueryClient } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AppStart } from "./apps/shell";
import { offlineOf } from "./offline/attached";
import type { Cover } from "./offline/cover";
import { useSignal } from "./offline/signal";

type App = ComponentProps<typeof AppStart>["app"];

function Drawn({ app }: { app: App }) {
  const { on } = useSignal();
  useLayoutEffect(() => {
    const root = document.documentElement;
    const field = document.activeElement;
    root.dataset.covered = "";
    return () => {
      delete root.dataset.covered;
      // What is hidden loses the focus: typing goes on where it stopped.
      if (field instanceof HTMLElement && field.isConnected)
        field.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <div className="session-cover">
      <AppStart app={app}>
        {!on && <p role="status">You are offline.</p>}
      </AppStart>
    </div>,
    document.body,
  );
}

function Covering({ cover, app }: { cover: Cover; app: App }) {
  return useSyncExternalStore(cover.subscribe, cover.get, () => false) ? (
    <Drawn app={app} />
  ) : null;
}

/** Hides the page, and leaves it as it is, until the server says that it is still the same person's. */
export function SessionCover({ app }: { app: App }) {
  const cover = offlineOf(useQueryClient())?.cover;
  return cover ? <Covering cover={cover} app={app} /> : null;
}

import type { FollowEnv } from "./follow";

/** The page's own sources of change. */
export function pageEnv(): FollowEnv {
  const on = (
    target: EventTarget | null | undefined,
    types: string[],
    options: AddEventListenerOptions | boolean,
    long: boolean,
  ) => ({
    long,
    listen: (callback: () => void) => {
      if (!target) return () => {};
      for (const type of types)
        target.addEventListener(type, callback, options);
      return () => {
        for (const type of types)
          target.removeEventListener(type, callback, options);
      };
    },
  });
  return {
    raf: (callback) => requestAnimationFrame(callback),
    caf: (frame) => cancelAnimationFrame(frame),
    resize: (callback) => new ResizeObserver(callback),
    mutations: (callback) => {
      const observer = new MutationObserver(callback);
      // A bottom bar writes its clearance on the root inside ResizeObserver.
      // Follow the write on the next frame, outside the bar's resize cycle.
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["style", "data-toast"],
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "hidden"],
      });
      return observer;
    },
    triggers: [
      on(window, ["resize"], false, false),
      on(document, ["scroll"], { capture: true, passive: true }, false),
      on(window.visualViewport, ["resize", "scroll"], false, false),
      on(
        document,
        [
          "transitionend",
          "transitioncancel",
          "animationend",
          "animationcancel",
          "load",
        ],
        true,
        true,
      ),
      {
        long: true,
        listen: (callback) => {
          let live = true;
          const run = () => live && callback();
          void document.fonts?.ready.then(run);
          document.fonts?.addEventListener("loadingdone", run);
          return () => {
            live = false;
            document.fonts?.removeEventListener("loadingdone", run);
          };
        },
      },
    ],
  };
}

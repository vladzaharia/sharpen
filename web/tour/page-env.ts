import type { FollowEnv } from "./follow";
import type { Box } from "./place";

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

/** The room a card may use. For a control of the page, the menu beside it stays uncovered. */
export function clearOf(
  layer: Box,
  inDialog = false,
  anchor?: Element | null,
): Box {
  const viewport = window.visualViewport;
  let left = layer.left;
  let right = layer.left + layer.width;
  let top = Math.max(layer.top, viewport?.offsetTop ?? 0);
  let bottom = Math.min(
    layer.top + layer.height,
    (viewport?.height ?? innerHeight) + (viewport?.offsetTop ?? 0),
  );
  for (const node of inDialog
    ? []
    : document.querySelectorAll(
        "[data-tour-clear], .app-header, .app-nav, .shell-header, .shell-bar",
      )) {
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    if (node.matches(".app-nav, .shell-bar")) {
      const style = getComputedStyle(node);
      if (style.position !== "fixed") continue;
      // A side rail consumes width only, including on a left-handed display.
      if (
        style.flexDirection.startsWith("column") ||
        rect.height > rect.width
      ) {
        if (rect.left > layer.left + layer.width / 2)
          right = Math.min(right, rect.left);
        else left = Math.max(left, rect.right);
        continue;
      }
    }
    if (rect.top > layer.top + layer.height / 2)
      bottom = Math.min(bottom, rect.top);
    else top = Math.max(top, rect.bottom);
  }
  const menu = document.querySelector('.shell-everything[aria-label="Places"]');
  if (anchor && menu && !inDialog && !menu.contains(anchor)) {
    const beside = menu.getBoundingClientRect().right;
    if (anchor.getBoundingClientRect().left >= beside)
      left = Math.max(left, beside);
  }
  return {
    left,
    width: Math.max(0, right - left),
    top,
    height: Math.max(0, bottom - top),
  };
}

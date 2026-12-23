import { useEffect, useState } from "react";

const INSIDE = ".stride-settings";
let opened: Element | null = null;

/** The sides of Settings hand over to each other, so the one that closes cannot know what
 * opened the first of them. This keeps it, and gives it the focus back. */
export function useReturnFocus() {
  useState(() => {
    const at = globalThis.document?.activeElement;
    if (at && at !== document.body && !at.closest(INSIDE)) opened = at;
  });
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        const now = document.activeElement;
        if (now !== document.body && !now?.closest("[data-leaving]")) return;
        const still = [...document.querySelectorAll(INSIDE)].some(
          (side) => !side.closest("[data-leaving]"),
        );
        if (!still && opened?.isConnected && opened instanceof HTMLElement)
          opened.focus({ preventScroll: true });
      });
    },
    [],
  );
}

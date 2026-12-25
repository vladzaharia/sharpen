import { X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { IconButton } from "../../packages/ui/src";
import { dateLabel } from "../../src/core/game-clock";
import { nativeClient } from "../../src/core/native-client";
import { get } from "../client";

const PUT_AWAY = "sharpen-update-by";

const putAway = () => {
  try {
    return localStorage.getItem(PUT_AWAY);
  } catch {
    return null;
  }
};

/** In an app that will soon be too old: the day, and the way to the newer one. */
export function UpdateBy() {
  const [notice, setNotice] = useState<{ by: string; href: string }>();
  useEffect(() => {
    if (!nativeClient(navigator.userAgent)) return;
    let gone = false;
    get<{ by: string | null; href: string }>("/api/app-update").then(
      ({ by, href }) => {
        if (!gone && by && by !== putAway()) setNotice({ by, href });
      },
      // Without an answer there is nothing to say; the next page asks again.
      () => {},
    );
    return () => {
      gone = true;
    };
  }, []);
  // The page, the menu and the toasts end above the strip, however tall its words make it.
  const strip = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    const root = document.documentElement.style;
    const watch = new ResizeObserver(() =>
      root.setProperty("--update-strip", `${node.offsetHeight}px`),
    );
    watch.observe(node, { box: "border-box" });
    return () => {
      watch.disconnect();
      root.removeProperty("--update-strip");
    };
  }, []);
  if (!notice) return null;
  return (
    <aside ref={strip} className="shell-shell__update" aria-label="Update">
      <p role="status">Update by {dateLabel(notice.by, null)}</p>
      <a className="button button--primary" href={notice.href}>
        Update
      </a>
      <IconButton
        label="Dismiss"
        onClick={() => {
          try {
            localStorage.setItem(PUT_AWAY, notice.by);
          } catch {}
          setNotice(undefined);
        }}
      >
        <X aria-hidden />
      </IconButton>
    </aside>
  );
}

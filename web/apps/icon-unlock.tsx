import { type RefObject, useEffect, useState } from "react";
import { iconColors, iconImage } from "../../src/core/app-icons";
import {
  EDITIONS,
  type Edition,
  newEdition,
  unlockAt,
} from "../../src/core/editions";
import type { ProductTheme } from "../theme";
import { ConfirmDialog, toast } from "../ui";

// Dismissal is local to this product on this device. Switching teams or
// signing in again should not replay the same announcement.
const seen = new Map<string, number>();
function lastSeen(key: string) {
  try {
    const stored = localStorage.getItem(key);
    if (stored !== null && Number.isSafeInteger(Number(stored)))
      return Math.max(Number(stored), seen.get(key) ?? 0);
  } catch {}
  return seen.get(key) ?? null;
}

function remember(key: string, stamp: number) {
  seen.set(key, stamp);
  try {
    localStorage.setItem(key, String(stamp));
  } catch {}
}

export function IconUnlock({
  anchor,
  theme,
  enabled,
}: {
  anchor: RefObject<HTMLElement | null>;
  theme: ProductTheme;
  enabled: boolean;
}) {
  const { app, canChangeIcon, now, icon, pack } = theme;
  const [edition, setEdition] = useState<Edition>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const key = `sharpen.icon-release.${app}`;
  useEffect(() => {
    if (!enabled || !canChangeIcon) {
      setEdition(undefined);
      setFailure("");
      return;
    }
    if (document.hidden) return;
    const check = () => {
      if (
        document.querySelector("dialog[open], [role=dialog][data-open]") ||
        !anchor.current?.getClientRects().length
      )
        return;
      const last = lastSeen(key);
      const latest = newEdition(last, now);
      if (!latest) {
        if (last === null) remember(key, now);
        return;
      }
      remember(key, unlockAt(latest));
      if (latest !== icon) setEdition(latest);
    };
    check();
    // A permission prompt, tour or picker may already be using the header.
    document.addEventListener("close", check, true);
    return () => document.removeEventListener("close", check, true);
  }, [key, now, icon, anchor, canChangeIcon, enabled]);
  if (!edition || !enabled || !canChangeIcon || edition === icon) return null;
  const label = `${EDITIONS[edition].label} icon`;
  const close = () => {
    setEdition(undefined);
    setFailure("");
  };
  const use = async () => {
    if (busy) return;
    const worn = { icon, pack };
    setBusy(true);
    setFailure("");
    const error = await theme.save({ icon: edition });
    setBusy(false);
    if (error) return setFailure(error);
    close();
    toast("Icon changed", "success", {
      undo: () =>
        void theme
          .save(worn)
          .then((refused) => refused && toast(refused, "error")),
    });
  };
  return (
    <ConfirmDialog
      title={`${label} unlocked`}
      confirm={failure ? "Try again" : "Use icon"}
      cancel="Dismiss"
      paint="snow"
      busy={busy}
      error={failure ? new Error(failure) : null}
      onConfirm={() => void use()}
      onClose={close}
    >
      <img
        className="icon-unlock"
        src={iconImage(app, iconColors(app, edition))}
        width="112"
        height="112"
        alt=""
      />
    </ConfirmDialog>
  );
}

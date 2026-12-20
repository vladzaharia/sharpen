import { Lock, SlidersHorizontal, Users, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { Button, IconButton, InFlight } from "../../ui";
import { rulebookTarget } from "../rulebook-link";
import { type DockKey, type DockLine, dockLine, type Sync } from "./dock-line";
import { conflictLine } from "./review";

export type { DockLine, Sync } from "./dock-line";

type Shown = { icon?: ReactNode; text: ReactNode; action?: ReactNode };

function shown(
  key: DockKey | null,
  sync: Sync,
  status?: DockLine,
): Shown | null {
  const { held, ops, signIn, discard, conflicts } = sync;
  if (key === "now" || key === "quiet") return status ?? null;
  if (key === "held" && held)
    return {
      icon: <Lock size={16} aria-hidden />,
      text: held.message,
      action: held.signedOut ? (
        <a className="button button--secondary" href={signIn}>
          Sign in
        </a>
      ) : (
        <Button onClick={() => void discard()}>Discard</Button>
      ),
    };
  if (key === "offline")
    return {
      icon: <WifiOff size={16} aria-hidden />,
      text: `Offline${ops.length ? ` · ${ops.length} not saved` : ""}`,
    };
  if (key === "conflict")
    return {
      icon: <Users size={16} aria-hidden />,
      text: conflictLine(conflicts),
      action: <Button onClick={sync.onReview}>Review</Button>,
    };
  if (key === "saving") return { text: <InFlight>Saving…</InFlight> };
  return null;
}

/** The dock: one status line that never changes height, then the actions. */
export function Dock({
  sync,
  status,
  actions,
  tools,
  onOptions,
}: {
  sync: Sync;
  status?: DockLine;
  actions: ReactNode;
  /** Icon buttons beside Options, such as Find player. */
  tools?: ReactNode;
  onOptions: () => void;
}) {
  return (
    <>
      <DockStatus sync={sync} status={status} />
      <div className="scan-footer">
        <div className="scan-primary">{actions}</div>
        {tools}
        <IconButton ref={rulebookTarget} label="Options" onClick={onOptions}>
          <SlidersHorizontal size={17} aria-hidden />
        </IconButton>
      </div>
    </>
  );
}

/** Home can save a mark directly, with identical pending, receipt and conflict behavior. */
export function DockStatus({
  sync,
  status,
  home,
}: {
  sync: Sync;
  status?: DockLine;
  home?: boolean;
}) {
  const key = dockLine(sync, status);
  const line = shown(key, sync, status);
  if (home && !line) return null;
  return (
    <div
      className={`gd-dock-line${key === "conflict" ? " conflict-line" : ""}`}
      data-line={key ?? "none"}
      data-tour-clear={home ? undefined : ""}
      role={key === "held" ? "alert" : "status"}
    >
      {line && (
        <>
          {line.icon}
          <span className="gd-dock-text">{line.text}</span>
          {line.action}
        </>
      )}
    </div>
  );
}

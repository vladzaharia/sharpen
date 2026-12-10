import type { ReactNode } from "react";
import type { Op } from "../queue-store";
import type { Held } from "./gameday";
import type { Conflict } from "./ops";

/** What a screen says in the dock: a receipt or a mode (`now`), or a quiet fact about the game. */
export type DockLine = { text: ReactNode; action?: ReactNode; now?: boolean };

export type Sync = {
  online: boolean;
  ops: Op[];
  held: Held | null;
  conflicts: Conflict[];
  discard: () => Promise<void>;
  signIn: string;
  onReview: () => void;
};

export type DockKey =
  | "now"
  | "held"
  | "offline"
  | "conflict"
  | "saving"
  | "quiet";

/**
 * Which state owns the dock's one line. A receipt or a mode the screen asked for comes first,
 * for as long as it lasts; then what needs the Captain (held, offline, changes by others),
 * then saving, then the screen's quiet fact.
 */
export function dockLine(
  sync: Pick<Sync, "online" | "ops" | "held" | "conflicts">,
  status?: DockLine,
): DockKey | null {
  if (status?.now) return "now";
  const queued = sync.ops.length;
  if (sync.online && queued && sync.held) return "held";
  if (!sync.online) return "offline";
  if (sync.conflicts.length) return "conflict";
  if (queued) return "saving";
  return status ? "quiet" : null;
}

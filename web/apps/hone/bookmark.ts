import { playerPaths } from "../../../src/core/player-paths";
import {
  catalogEntry,
  summaries,
  validSetup,
} from "../../../src/training/summary";

// Earlier drill bookmarks used a catalog slug and an optional group code.
// Sign-in deliberately rejects fragments. Only pass on a known drill and setup.
export function drillBookmark(hash: string) {
  const route = /^#?([a-z0-9-]+)(?:\/([1-3][sg]))?$/.exec(hash);
  if (!route) return;
  const page = summaries.findIndex((_, i) => catalogEntry(i).id === route[1]);
  const detail = route[2];
  if (
    page < 0 ||
    (detail && !validSetup(page, Number(detail[0]), detail[1] === "g"))
  )
    return;
  return { page, detail };
}

export function drillDestination(hash: string) {
  const choice = drillBookmark(hash);
  const query = new URLSearchParams({
    section: choice ? String(choice.page) : "library",
  });
  if (choice?.detail) query.set("detail", choice.detail);
  return `${playerPaths.hone}?${query}`;
}

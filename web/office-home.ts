import type { SyncSource } from "../src/sync-history";

/** An update resolves a preceding failure or retry. A skipped attempt on its
 * own tells us nothing about recovery. Source histories are newest first. */
export function syncStatus(source: SyncSource) {
  if (source.unavailable) return "Unavailable";
  const [latest, ...older] = source.attempts;
  if (!latest) return "No sync yet";
  if (latest.outcome !== "Updated") return latest.outcome;
  const previous = older.find((a) => a.outcome !== "Skipped");
  return previous && previous.outcome !== "Updated" ? "Recovered" : "Updated";
}

/** One row per source and task from Sync history. Only the trace is clipped
 * and reversed. Uneven intervals must never be presented as calendar days. */
export function syncOverview(history: readonly SyncSource[]) {
  const sources = history.map((source) => {
    const { id, name, task } = source;
    const status = syncStatus(source);
    const attempts = source.unavailable
      ? []
      : source.attempts.slice(0, 10).reverse();
    return { id, name, task, status, latest: attempts.at(-1), attempts };
  });
  return {
    failed: sources.filter((s) => s.status === "Failed").length,
    unavailable: sources.filter((s) => s.status === "Unavailable").length,
    sources,
  };
}

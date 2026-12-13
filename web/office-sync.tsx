import { Link, useSearch } from "@tanstack/react-router";
import type { Attempt } from "../src/sync-history";
import { ListRow, RowList } from "./list";
import type { syncOverview } from "./office-home";
import styles from "./office-overview.css?url";
import { Badge, when } from "./ui";
import { scopedSearch, useWorkspace } from "./workspace";

declare module "@tanstack/react-router" {
  interface HistoryState {
    syncList?: boolean;
  }
}

export type SyncSummary = ReturnType<typeof syncOverview>;
type Source = SyncSummary["sources"][number];

export function OverviewStyles() {
  return <link rel="stylesheet" href={styles} precedence="office-overview" />;
}

export function SyncOutcome({ status }: { status: Source["status"] }) {
  if (status === "Failed" || status === "Retrying" || status === "Unavailable")
    return (
      <Badge tone={status === "Failed" ? "error" : "warning"}>{status}</Badge>
    );
  return <span className="muted">{status}</span>;
}

/** The bars represent attempts, not equal units of elapsed time. */
function Trace({ attempts, zone }: { attempts: Attempt[]; zone?: string }) {
  if (!attempts.length) return null;
  return (
    <span className="office-trace">
      <span className="sr-only">
        {attempts
          .map((a) => `${when(a.at / 1000, zone)} ${a.outcome}`)
          .join(", ")}
      </span>
      {attempts.map((attempt) => (
        <span key={attempt.id} data-outcome={attempt.outcome} aria-hidden />
      ))}
    </span>
  );
}

export function priority(a: Source, b: Source) {
  const order = (source: Source) => {
    switch (source.status) {
      case "Failed":
        return 0;
      case "Unavailable":
        return 1;
      case "Retrying":
        return 2;
      default:
        return 3;
    }
  };
  return order(a) - order(b) || (b.latest?.at ?? 0) - (a.latest?.at ?? 0);
}

export function SyncList({
  rows,
  zone,
  compact = false,
  failed = false,
  selected,
  wide,
}: {
  rows: Source[];
  zone?: string;
  compact?: boolean;
  failed?: boolean;
  selected?: string;
  wide?: boolean;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  return (
    <RowList
      label={compact ? "Recent syncs" : "Sources"}
      cells={{ last: true }}
    >
      {rows.map(({ id, name, task, status, latest, attempts }) => (
        <ListRow
          key={id}
          className="list-row--wrap"
          name={
            <span className="office-source">
              <span>
                {name} · {task}
                {!compact && latest && (
                  <span className="office-source-time">
                    {when(latest.at / 1000, zone)}
                  </span>
                )}
                {latest?.retryAt != null && (
                  <span className="office-source-time">
                    Next attempt {when(latest.retryAt / 1000, zone)}
                  </span>
                )}
              </span>
              <span className="office-source-status">
                <SyncOutcome status={status} />
              </span>
              <Trace attempts={attempts} zone={zone} />
            </span>
          }
          open={
            <Link
              to="/sync-history"
              search={scopedSearch(search, guild, {
                source: id,
                status: failed ? "failed" : undefined,
              })}
              aria-current={id === selected ? "true" : undefined}
              aria-haspopup={!wide && !compact ? "dialog" : undefined}
              state={!compact && !wide ? { syncList: true } : {}}
              resetScroll={compact}
            />
          }
        />
      ))}
    </RowList>
  );
}

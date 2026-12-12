import { useQuery } from "@tanstack/react-query";
import { ChevronRight, RotateCw } from "lucide-react";
import type { Attempt, SyncSource } from "../src/sync-history";
import { get, settingsQuery, workspaceKey } from "./client";
import { QueryContent } from "./dashboard";
import { Badge, Button, Empty, PageHeading, when } from "./ui";
import { useWorkspace } from "./workspace";

function attemptLine(attempt: Attempt, zone?: string) {
  const { outcome, at, reason, retryAt } = attempt;
  return (
    <span className="actions">
      {outcome === "Failed" || outcome === "Retrying" ? (
        <Badge tone={outcome === "Failed" ? "error" : "warning"}>
          {outcome}
        </Badge>
      ) : (
        <span>{outcome}</span>
      )}
      <span>{when(at / 1000, zone)}</span>
      {reason && <span>{reason}</span>}
      {retryAt && <span>Next attempt {when(retryAt / 1000, zone)}</span>}
    </span>
  );
}

function priority(row: SyncSource) {
  return row.unavailable ||
    ["Failed", "Retrying"].includes(row.attempts[0]?.outcome ?? "")
    ? 0
    : 1;
}

export function SyncHistory() {
  const { guild } = useWorkspace();
  const settings = useQuery(settingsQuery(guild));
  const zone = settings.data?.settings.timeZone;
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "sync-history"],
    queryFn: ({ signal }) =>
      get<SyncSource[]>("/api/settings", {
        guild,
        signal,
        values: { sync: "1" },
      }),
    enabled: settings.data?.scope === "manager",
    staleTime: 0,
    refetchInterval: 60000,
  });
  return (
    <QueryContent query={settings}>
      {(data) =>
        data.scope !== "manager" ? (
          <PageHeading title="Manager access required" />
        ) : (
          <>
            <PageHeading title="Sync history">
              <Button
                disabled={query.isFetching}
                onClick={() => void query.refetch()}
              >
                <RotateCw size={16} aria-hidden /> Refresh
              </Button>
            </PageHeading>
            <QueryContent query={query}>
              {(rows) =>
                rows.length ? (
                  <div className="record-list sync-records">
                    {[...rows]
                      .sort((a, b) => priority(a) - priority(b))
                      .map(({ id, name, task, attempts, unavailable }) => {
                        const latest = attempts[0];
                        const title = (
                          <span className="record-label">
                            <strong>
                              {name} · {task}
                            </strong>
                            {latest ? (
                              attemptLine(latest, zone)
                            ) : (
                              <span>
                                {unavailable ? "Unavailable" : "No sync yet"}
                              </span>
                            )}
                          </span>
                        );
                        return (
                          <div className="record" key={id}>
                            {attempts.length > 1 ? (
                              <details className="disclosure sync-log">
                                <summary>
                                  {title}
                                  <ChevronRight
                                    className="disclosure-icon"
                                    size={17}
                                    aria-hidden
                                  />
                                </summary>
                                {attempts.slice(1).map((attempt) => (
                                  <div className="record" key={attempt.id}>
                                    {attemptLine(attempt, zone)}
                                  </div>
                                ))}
                              </details>
                            ) : (
                              title
                            )}
                          </div>
                        );
                      })}
                  </div>
                ) : (
                  <Empty>No sync history.</Empty>
                )
              }
            </QueryContent>
          </>
        )
      }
    </QueryContent>
  );
}

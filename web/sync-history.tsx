import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import type { SyncSource } from "../src/sync-history";
import { get, workspaceKey } from "./client";
import { QueryContent } from "./dashboard";
import { Button, Modal, when } from "./ui";
import { useWorkspace } from "./workspace";

export function SyncHistory({ zone }: { zone: string }) {
  const { guild } = useWorkspace();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: [...workspaceKey(guild), "sync-history"],
    queryFn: ({ signal }) =>
      get<SyncSource[]>("/api/settings", {
        guild,
        signal,
        values: { sync: "1" },
      }),
    enabled: open,
    staleTime: 0,
  });
  return (
    <>
      <Button onClick={() => setOpen(true)}>Sync history</Button>
      {open && (
        <Modal
          title="Sync history"
          onClose={() => setOpen(false)}
          footer={
            <Button
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Refresh
            </Button>
          }
        >
          <QueryContent query={query}>
            {(rows) => (
              <div className="record-list">
                {rows.map(({ id, name, task, attempts, unavailable }) => {
                  const latest = attempts[0];
                  const title = (
                    <span className="record-label">
                      <strong>
                        {name} · {task}
                      </strong>
                      <span>
                        {latest
                          ? `${latest.outcome} · ${when(latest.at / 1000, zone)}`
                          : unavailable
                            ? "Unavailable"
                            : "No sync yet"}
                      </span>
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
                              {attempt.outcome} ·{" "}
                              {when(attempt.at / 1000, zone)}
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
            )}
          </QueryContent>
        </Modal>
      )}
    </>
  );
}

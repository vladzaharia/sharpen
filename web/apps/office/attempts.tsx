import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { Button } from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { SYNC_NOW } from "../../../src/copy";
import { moment } from "../../../src/core/game-clock";
import { officeAccess } from "../../../src/core/office";
import type { SyncSource } from "../../../src/sync-history";
import { syncHistoryQuery } from "../../client";
import { Styles } from "../../shell/styles";
import { scopedSearch, useWorkspace } from "../../workspace";
import css from "./attempts.css?url";
import type { LeagueTeam } from "./league-changes";
import type { LeagueSync } from "./league-sync";
import { OfficePane } from "./parts/office-pane";
import { Trace } from "./parts/trace";
import { taskWord } from "./sync-words";

/** The history of every sync, for those who may read it. */
export const useSyncHistory = () =>
  useQuery({
    ...syncHistoryQuery(useWorkspace()),
    refetchOnWindowFocus: "always",
  });

/** One source and its last twenty attempts. */
export function AttemptsPane({
  source,
  zone,
  now,
  team,
  sync,
  upload,
  onClose,
}: {
  source: SyncSource;
  zone?: string;
  now: number;
  team?: LeagueTeam;
  sync?: LeagueSync;
  /** Given when this team takes files. */
  upload?: { open: (team: string) => void };
  onClose: () => void;
}) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const again = team !== undefined && sync?.canSync(team);
  const people = source.id === "members" && officeAccess(scope).sharpening;
  const time = (at: number) => moment(at / 1000, now, zone);
  return (
    <OfficePane
      title={taskWord(source)}
      fact={source.name}
      onClose={onClose}
      footer={
        (again || (team && upload) || people) && (
          <>
            {team && upload && (
              <Button onClick={() => upload.open(team.id)}>
                Add from a file
              </Button>
            )}
            {again && team && sync && (
              <Button
                variant="primary"
                aria-busy={sync.asked === team.id || undefined}
                disabled={sync.checking || !sync.isReady(team)}
                onClick={() => sync.one(team)}
              >
                {source.attempts[0]?.outcome === "Failed"
                  ? "Try again"
                  : SYNC_NOW}
              </Button>
            )}
            {people && (
              <Link
                className={buttonClass({})}
                to="/people"
                search={scopedSearch(search, scope.guild)}
              >
                People
              </Link>
            )}
          </>
        )
      }
    >
      <Styles href={css} />
      <div className="office-attempts" data-tour="office-attempts">
        {source.attempts[0]?.outcome === "Failed" && !source.unavailable && (
          <p className="office-attempts__cause">
            <TriangleAlert size={18} aria-hidden />
            {source.attempts[0].reason ?? "The league site didn’t answer"}
          </p>
        )}
        {source.unavailable ? (
          <p>History unavailable</p>
        ) : !source.attempts.length ? (
          <p>No sync yet</p>
        ) : (
          <>
            {source.attempts.length > 1 && (
              <Trace attempts={source.attempts} count={20} big />
            )}
            <ul aria-label="Attempts">
              {source.attempts.map((one) => (
                <li key={one.id}>
                  <span>
                    <b>{time(one.at)}</b>
                    {/* The latest failure's cause stands above. */}
                    {one.reason &&
                      !(
                        one === source.attempts[0] && one.outcome === "Failed"
                      ) && <small>{one.reason}</small>}
                    {one.retryAt != null && (
                      <small>Next attempt {time(one.retryAt)}</small>
                    )}
                  </span>
                  {one.outcome === "Updated" ? (
                    <span className="sr-only">Updated</span>
                  ) : (
                    <span
                      className="office-attempts__outcome"
                      data-tone={
                        one.outcome === "Failed" ? "danger" : "warning"
                      }
                    >
                      {one.outcome}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </OfficePane>
  );
}

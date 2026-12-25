import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Ban, BookOpen, CalendarDays, Trophy, Users } from "lucide-react";
import { useEffect } from "react";
import { Button, Empty } from "../../../packages/ui/src";
import { Chips } from "../../../packages/ui/src/chips";
import { LEAGUE_UPDATE_NOW, MANAGERS_ONLY } from "../../../src/copy";
import { moment } from "../../../src/core/game-clock";
import { officeAccess } from "../../../src/core/office";
import type { SyncSource } from "../../../src/sync-history";
import { Crest, emojiCrest } from "../../brand";
import { profileQuery } from "../../client";
import { syncOverview } from "../../office-home";
import { priority } from "../../office-sync";
import { useSessionClock } from "../../session-clock";
import { Sign as MenuSign } from "../../shell/sign";
import { Styles } from "../../shell/styles";
import { scopedSearch, useWorkspace } from "../../workspace";
import { AttemptsPane, useSyncHistory } from "./attempts";
import { LeaguePlace, useLeague, useUpload } from "./league-place";
import { useLeagueSync } from "./league-sync";
import { Trace, TraceKey } from "./parts/trace";
import { EmptyPage, FailedRead, LoadingRows, NotHere } from "./states";
import { feedState, sourceParts, taskWord } from "./sync-words";
import css from "./syncs.css?url";

/** What a source without a team is about. */
function Sign({ id }: { id: string }) {
  const { kind } = sourceParts(id);
  if (id === "members") return <Users aria-hidden />;
  if (kind === "suspensions" || kind === "restricted-list")
    return <Ban aria-hidden />;
  if (kind === "rules-file") return <BookOpen aria-hidden />;
  if (kind === "rink") return <CalendarDays aria-hidden />;
  return <Trophy aria-hidden />;
}

export function SyncHistory() {
  const scope = useWorkspace();
  const { overview, offered } = useLeague();
  const query = useSyncHistory();
  if (!officeAccess(scope).server)
    return (
      <NotHere
        id="office-sync"
        title="Sync history"
        sign={<MenuSign of="past" />}
      >
        {MANAGERS_ONLY}
      </NotHere>
    );
  // The overview says whether this is League's tab or a page of its own: no name until it has.
  // Waited for once: a refusal is an answer too, and what stands below asks again by itself.
  if (overview.isLoading && !overview.isFetched)
    return (
      <LeaguePlace at="history">
        <LoadingRows what="sync history" />
      </LeaguePlace>
    );
  if (query.data) return <History history={query.data} />;
  return (
    <LeaguePlace at="history" offered={offered}>
      {query.isError ? (
        <FailedRead
          what="sync history"
          error={query.error}
          retry={() => void query.refetch()}
        />
      ) : (
        <LoadingRows what="sync history" />
      )}
    </LeaguePlace>
  );
}

function History({ history }: { history: SyncSource[] }) {
  const scope = useWorkspace();
  const search = useSearch({ strict: false });
  const navigate = useNavigate();
  const league = useLeague();
  const data =
    league.query.data?.guildId === scope.guild ? league.query.data : undefined;
  const upload = useUpload(data);
  const sync = useLeagueSync(data);
  const viewer = useQuery({ ...profileQuery(scope.guild), enabled: false });
  const zone = viewer.data?.timeZone ?? data?.timeZone;
  const now = useSessionClock([], zone);
  const overview = syncOverview(history).sources;
  const found = overview.find((row) => row.id === search.source);
  const failed =
    search.status === "failed" &&
    (!search.source || found?.status === "Failed");
  const rows = overview
    .filter((row) => !failed || row.status === "Failed")
    .sort(priority);
  const chosen = history.find((row) => row.id === found?.id);
  const teamOf = (id: string) => {
    const { team, kind } = sourceParts(id);
    return data?.teams.find((one) => one.id === (team ?? kind));
  };
  const go = (source: string | undefined, failures = failed) =>
    void navigate({
      to: "/sync-history",
      search: scopedSearch(search, scope.guild, {
        source,
        status: failures ? "failed" : undefined,
      }),
      replace: true,
      resetScroll: false,
    });

  // Retire a missing source, even if it returns on a later poll.
  const gone = Boolean(search.source && !found);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it is gone
  useEffect(() => {
    if (gone) go(undefined, false);
  }, [gone]);

  const team = chosen && teamOf(chosen.id);
  return (
    <LeaguePlace
      at="history"
      data={data}
      offered={league.offered}
      upload={upload.able ? upload : undefined}
      leaving={upload.leaving}
    >
      <Styles href={css} />
      <div className="office-syncs">
        {overview.length > 0 && (
          <div className="office-syncs__line" data-tour="office-sync-filter">
            <Chips<"all" | "failed">
              label="Latest attempt"
              single
              value={[failed ? "failed" : "all"]}
              onChange={([value]) => go(undefined, value === "failed")}
              options={[
                { value: "all", label: "All", count: overview.length },
                {
                  value: "failed",
                  label: "Failed",
                  count: overview.filter((row) => row.status === "Failed")
                    .length,
                },
              ]}
            />
            {rows.length > 0 && <TraceKey />}
          </div>
        )}
        {rows.length ? (
          <ul className="office-syncs__rows" aria-label="Sources">
            {rows.map(({ id, status, latest }) => {
              const source = history.find((row) => row.id === id) as SyncSource;
              const crest = teamOf(id);
              const state = feedState(
                { problem: null, lastSync: null },
                "results",
                source,
                (at) => moment(at, now, zone),
              );
              const again = status === "Failed" && crest && sync.canSync(crest);
              return (
                <li key={id} data-chosen={id === chosen?.id || undefined}>
                  <span className="office-syncs__sign">
                    {crest ? (
                      <Crest team={emojiCrest(crest)} size={28} decorative />
                    ) : (
                      <Sign id={id} />
                    )}
                  </span>
                  <span className="office-syncs__what">
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      aria-current={id === chosen?.id || undefined}
                      onClick={() => go(id)}
                    >
                      {source.name}
                    </button>
                    <span>{taskWord(source)}</span>
                    {state.reason && <small>{state.reason}</small>}
                  </span>
                  <span className="office-syncs__trace">
                    <Trace
                      attempts={source.unavailable ? [] : source.attempts}
                      count={20}
                      running={crest !== undefined && sync.asked === crest.id}
                    />
                  </span>
                  <span className="office-syncs__at">
                    {latest && moment(latest.at / 1000, now, zone)}
                  </span>
                  <span className="office-syncs__out">
                    {state.word ? (
                      <b data-tone={state.tone}>{state.word}</b>
                    ) : status === "Updated" ? (
                      <span className="sr-only">Updated</span>
                    ) : (
                      status
                    )}
                  </span>
                  <span className="office-syncs__do">
                    {again && (
                      <Button
                        aria-label={`Try again, ${source.name}`}
                        aria-busy={sync.asked === crest.id || undefined}
                        disabled={sync.checking || !sync.isReady(crest)}
                        onClick={() => sync.one(crest)}
                      >
                        Try again
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : failed ? (
          <Empty>Nothing failed</Empty>
        ) : (
          <EmptyPage
            sign={<MenuSign of="past" />}
            action={
              sync.able && (
                <Button
                  variant="primary"
                  aria-busy={sync.checking || undefined}
                  disabled={sync.checking || !sync.ready}
                  onClick={() => void sync.every()}
                >
                  {LEAGUE_UPDATE_NOW}
                </Button>
              )
            }
          >
            Nothing has synced yet
          </EmptyPage>
        )}
      </div>
      {chosen && (
        <AttemptsPane
          key={chosen.id}
          source={chosen}
          zone={zone}
          now={now}
          team={team}
          sync={sync}
          upload={
            data?.uploadTeams.some((one) => one.id === team?.id)
              ? upload
              : undefined
          }
          onClose={() => go(undefined)}
        />
      )}
      {upload.dialog}
    </LeaguePlace>
  );
}

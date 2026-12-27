import { type ReactNode, useEffect } from "react";
import { moment } from "../../../src/core/game-clock";
import type { SyncSource } from "../../../src/sync-history";
import { Crest, emojiCrest } from "../../brand";
import { type SideProps, useSide } from "../../shell/area";
import { Styles } from "../../shell/styles";
import { clock } from "../../team/format";
import { useWorkspace } from "../../workspace";
import { AttemptsPane, useSyncHistory } from "./attempts";
import css from "./league.css?url";
import type { LeagueTeam } from "./league-changes";
import { useLeague, useUpload } from "./league-place";
import { type LeagueRead, type LeagueSync, useLeagueSync } from "./league-sync";
import { OfficePane } from "./parts/office-pane";
import { Trace } from "./parts/trace";
import { FailedRead, LoadingRows } from "./states";
import {
  FEEDS,
  type FeedState,
  feedOf,
  feedState,
  inside,
  worst,
} from "./sync-words";

// The league page itself only tells of the schedule: the rest is history.
const feedsOf = (data: LeagueRead, sources?: readonly SyncSource[]) =>
  FEEDS.filter(
    ({ kind }) =>
      kind === "schedule-check" ||
      data.teams.some((team) => feedOf(sources, team.id, kind)),
  );

const cellsOf = (
  team: LeagueTeam,
  data: LeagueRead,
  sources: readonly SyncSource[] | undefined,
  time: (seconds: number) => string,
) =>
  feedsOf(data, sources).map((feed) => {
    const source = feedOf(sources, team.id, feed.kind);
    return {
      ...feed,
      source,
      state: feedState(team, feed.kind, source, time),
    };
  });

/** Every team and what its league last sent, one column for each kind. */
export function FeedTable({
  data,
  sources,
  sync,
  action,
}: {
  data: LeagueRead;
  sources?: readonly SyncSource[];
  sync: LeagueSync;
  action: (team: LeagueTeam, failed: boolean) => ReactNode;
}) {
  const side = useSide();
  // `side=league/<team>/<source>`
  const chosenSource =
    side.name === "league" ? side.rest.split("/")[1] : undefined;
  const open = (team: string, source?: string) =>
    side.open(`league/${team}${source ? `/${source}` : ""}`);
  const zone = data.timeZone;
  const time = (seconds: number) => moment(seconds, sync.now, zone);
  const feeds = feedsOf(data, sources);
  const rows = data.teams.map((team) => {
    const cells = cellsOf(team, data, sources, time);
    const first = worst(cells);
    return {
      team,
      cells,
      first,
      failed: cells.some((cell) => cell.state.tone === "danger"),
      running: sync.asked === team.id,
      summary: [
        team.leagueTeam === team.name ? null : team.leagueTeam,
        team.season,
      ]
        .filter(Boolean)
        .join(", "),
      next:
        sync.cooling(team) && team.syncOpensAt !== null
          ? `Next update ${clock(team.syncOpensAt, zone)}`
          : "",
    };
  });
  return (
    <>
      {/* biome-ignore-start lint/a11y/noRedundantRoles: laid out as blocks on a phone, which drops the roles */}
      <table className="office-league__feeds" role="table">
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">
              Team
            </th>
            {feeds.map((feed) => (
              <th
                key={feed.kind}
                scope="col"
                role="columnheader"
                data-kind={feed.kind}
              >
                {feed.word} updated
              </th>
            ))}
            <td role="cell" />
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map(
            ({ team, cells, first, failed, running, summary, next }) => (
              <tr key={team.id} role="row">
                <th scope="row" role="rowheader">
                  <span className="office-league__feeds-team">
                    <Crest team={emojiCrest(team)} size={36} decorative />
                    <span>
                      <button
                        type="button"
                        className="office-league__feeds-open"
                        aria-haspopup="dialog"
                        onClick={() => open(team.id)}
                      >
                        {team.name}
                      </button>
                      <b>{team.name}</b>
                      {summary && (
                        <small className="office-league__feeds-summary">
                          {summary}
                        </small>
                      )}
                      {first && (
                        <small className="office-league__feeds-worst">
                          {running ? (
                            "Checking"
                          ) : (
                            <Worst
                              word={first.word}
                              state={first.state}
                              time={time}
                            />
                          )}
                        </small>
                      )}
                      {next && <small>{next}</small>}
                    </span>
                  </span>
                </th>
                {cells.map((cell) => (
                  <td
                    key={cell.kind}
                    role="cell"
                    data-kind={cell.kind}
                    data-source={cell.source ? "" : undefined}
                    data-chosen={
                      cell.source && chosenSource === cell.source.id
                        ? ""
                        : undefined
                    }
                  >
                    <Feed
                      name={`${team.name}, ${cell.word}`}
                      source={cell.source}
                      state={cell.state}
                      running={running}
                      chosen={
                        cell.source !== undefined &&
                        chosenSource === cell.source.id
                      }
                      time={time}
                      open={(id) => open(team.id, id)}
                    />
                  </td>
                ))}
                <td className="office-league__feeds-do" role="cell">
                  <span>{action(team, failed)}</span>
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      {/* biome-ignore-end lint/a11y/noRedundantRoles: end of the table */}
    </>
  );
}

/** One team of the league, or one of its sources, beside whatever page is read:
 * `side=league/<team>/<source>`. It reads by itself. */
export function LeagueSide({ rest, onClose }: SideProps) {
  const [teamId = "", sourceId] = rest.split("/");
  const { guild, manager } = useWorkspace();
  const { overview, query } = useLeague();
  const data = query.data?.guildId === guild ? query.data : undefined;
  const sync = useLeagueSync(data);
  const upload = useUpload(data);
  const sources = useSyncHistory().data;
  const side = useSide();
  const team = data?.teams.find((item) => item.id === teamId);
  // Nothing of that name for this person: the address drops it without a word.
  const stray =
    !manager || overview.data?.league === false || (!!data && !team);
  const { replace } = side;
  useEffect(() => {
    if (stray) replace(undefined);
  }, [stray, replace]);
  if (!data || !team)
    return (
      !stray && (
        <OfficePane title="Team" onClose={onClose}>
          {overview.isError || query.isError ? (
            <FailedRead
              what="the league"
              error={overview.error ?? query.error}
              retry={() => void query.refetch()}
            />
          ) : (
            <LoadingRows what="the league" />
          )}
        </OfficePane>
      )
    );
  const time = (seconds: number) => moment(seconds, sync.now, data.timeZone);
  const source = sources?.find((item) => item.id === sourceId);
  return (
    <>
      <Styles href={css} />
      {source ? (
        <AttemptsPane
          key={source.id}
          source={source}
          zone={data.timeZone}
          now={sync.now}
          team={team}
          sync={sync}
          upload={
            data.uploadTeams.some((item) => item.id === team.id)
              ? upload
              : undefined
          }
          onClose={onClose}
        />
      ) : (
        <OfficePane title={team.name} fact={team.season} onClose={onClose}>
          <ul className="office-league__feeds-list">
            {cellsOf(team, data, sources, time).map((cell) => (
              <li key={cell.kind}>
                <b>{cell.word}</b>
                <Feed
                  name={`${team.name}, ${cell.word}`}
                  source={cell.source}
                  state={cell.state}
                  running={sync.asked === team.id}
                  time={time}
                  open={(id) => side.open(`league/${team.id}/${id}`)}
                />
              </li>
            ))}
          </ul>
        </OfficePane>
      )}
      {upload.dialog}
    </>
  );
}

function Worst({
  word,
  state,
  time,
}: {
  word: string;
  state: FeedState;
  time: (seconds: number) => string;
}) {
  if (!state.word)
    return state.at ? `Updated ${inside(time(state.at))}` : "No sync yet";
  return (
    <>
      <b data-tone={state.tone}>
        {state.word === "Failed" ? `${word} failed` : state.word}
      </b>
      {state.reason && <span>{state.reason}</span>}
    </>
  );
}

/** One feed of one team: when it last came, its last ten attempts, and all of them behind it. */
function Feed({
  name,
  source,
  state,
  running,
  chosen,
  time,
  open,
}: {
  name: string;
  source?: SyncSource;
  state: FeedState;
  running: boolean;
  chosen?: boolean;
  time: (seconds: number) => string;
  open: (id: string) => void;
}) {
  const inside = (
    <>
      <span className="office-league__feed-at">
        {state.word ? (
          <>
            <b data-tone={state.tone}>{state.word}</b>{" "}
            {state.at && <small>{time(state.at)}</small>}
          </>
        ) : state.at ? (
          <b>{time(state.at)}</b>
        ) : (
          <small>No sync yet</small>
        )}
      </span>
      {state.reason && (
        <span className="office-league__feed-reason">{state.reason}</span>
      )}
      {source && !source.unavailable && (
        <Trace attempts={source.attempts} running={running} />
      )}
    </>
  );
  if (!source) return <span className="office-league__feed">{inside}</span>;
  return (
    <button
      type="button"
      className="office-league__feed"
      aria-haspopup="dialog"
      aria-current={chosen || undefined}
      onClick={() => open(source.id)}
    >
      <span className="sr-only">{name}, </span>
      {inside}
    </button>
  );
}

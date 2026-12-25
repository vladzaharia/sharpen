import { type ReactNode, useState } from "react";
import { moment } from "../../../src/core/game-clock";
import type { SyncSource } from "../../../src/sync-history";
import { Crest, emojiCrest } from "../../brand";
import { clock } from "../../team/format";
import { AttemptsPane } from "./attempts";
import type { LeagueTeam } from "./league-changes";
import type { Upload } from "./league-place";
import type { LeagueRead, LeagueSync } from "./league-sync";
import { OfficePane } from "./parts/office-pane";
import { Trace } from "./parts/trace";
import {
  FEEDS,
  type FeedState,
  feedOf,
  feedState,
  inside,
  worst,
} from "./sync-words";

/** Every team and what its league last sent, one column for each kind. */
export function FeedTable({
  data,
  sources,
  sync,
  action,
  upload,
}: {
  data: LeagueRead;
  sources?: readonly SyncSource[];
  sync: LeagueSync;
  action: (team: LeagueTeam, failed: boolean) => ReactNode;
  upload: Upload;
}) {
  const [open, setOpen] = useState<{ team: string; source?: string }>();
  const zone = data.timeZone;
  const time = (seconds: number) => moment(seconds, sync.now, zone);
  // The league page itself only tells of the schedule: the rest is history.
  const feeds = FEEDS.filter(
    ({ kind }) =>
      kind === "schedule-check" ||
      data.teams.some((team) => feedOf(sources, team.id, kind)),
  );
  const rows = data.teams.map((team) => {
    const cells = feeds.map((feed) => {
      const source = feedOf(sources, team.id, feed.kind);
      return {
        ...feed,
        source,
        state: feedState(team, feed.kind, source, time),
      };
    });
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
        .join(" · "),
      next:
        sync.cooling(team) && team.syncOpensAt !== null
          ? `Next update ${clock(team.syncOpensAt, zone)}`
          : "",
    };
  });
  const chosen = rows.find((row) => row.team.id === open?.team);
  const source = chosen?.cells.find(
    (cell) => cell.source?.id === open?.source,
  )?.source;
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
                {feed.word}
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
                        onClick={() => setOpen({ team: team.id })}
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
                      cell.source && open?.source === cell.source.id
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
                        open?.source === cell.source.id
                      }
                      time={time}
                      open={(id) => setOpen({ team: team.id, source: id })}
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
      {chosen && source ? (
        <AttemptsPane
          key={source.id}
          source={source}
          zone={zone}
          now={sync.now}
          team={chosen.team}
          sync={sync}
          upload={
            data.uploadTeams.some((item) => item.id === chosen.team.id)
              ? upload
              : undefined
          }
          onClose={() => setOpen(undefined)}
        />
      ) : (
        chosen && (
          <OfficePane
            title={chosen.team.name}
            fact={chosen.team.season}
            onClose={() => setOpen(undefined)}
          >
            <ul className="office-league__feeds-list">
              {chosen.cells.map((cell) => (
                <li key={cell.kind}>
                  <b>{cell.word}</b>
                  <Feed
                    name={`${chosen.team.name}, ${cell.word}`}
                    source={cell.source}
                    state={cell.state}
                    running={chosen.running}
                    time={time}
                    open={(id) => setOpen({ team: chosen.team.id, source: id })}
                  />
                </li>
              ))}
            </ul>
          </OfficePane>
        )
      )}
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

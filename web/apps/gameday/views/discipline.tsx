import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  APPEAL_RECORD,
  APPEAL_RECORD_CONFIRM,
  appealSent,
  counted,
  GAME_LEAGUE_DECIDES,
  GAME_NOT_SERVED,
  GAME_SERVED,
  gamesLeft,
  MARK_GAMES,
  NO_GAMES_TO_MARK,
  NO_SUSPENSIONS,
  servedCount,
} from "../../../../src/copy";
import { AppealDeadline } from "../../../appeal-deadline";
import { useRinkDay } from "../../../session-clock";
import { dateLabel } from "../../../team/format";
import { Segmented } from "../../../team/segmented";
import { Button, ConfirmDialog, Empty, Pending } from "../../../ui";
import { usePageDetail } from "../../../use-page-search";
import { PageSheet } from "../../page-actions";
import { disciplineQuery, readFailure, type TeamDiscipline } from "../data";
import { type DisciplinePayload, isDiscipline } from "../discipline-ops";
import { useOnline, type ViewProps } from "../gameday";
import { ListFailure } from "../home";
import { useRallyQueues } from "../queues";

export const title = "Suspensions";

type Suspension = TeamDiscipline["open"][number];
type Match = Suspension["matches"][number];
type Mark = "served" | "not-served";

const MARKS: [Mark, string][] = [
  ["served", GAME_SERVED],
  ["not-served", GAME_NOT_SERVED],
];

/** What is left of a suspension, then the facts under the name: when, how long, how many served. */
function facts(row: Suspension) {
  return [
    dateLabel(row.onDate),
    row.openEnded ? null : counted(row.games ?? 0, "game"),
    servedCount(row.served),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** A team's open suspensions: one panel, a row each, and what the reader may do about it. */
export default function Discipline({ team, guild }: ViewProps) {
  const online = useOnline();
  const query = disciplineQuery(guild, team.id);
  const read = useQuery({ ...query, refetchOnMount: "always" });
  const {
    game: { offline },
  } = useRallyQueues();
  const today = useRinkDay(read.data?.timeZone, read.data?.serverClock);
  const marking = usePageDetail("suspension");
  const [recording, setRecording] = useState<string | null>(null);

  // What waits to be sent, so a tap shows at once and cannot be tapped twice.
  const waiting = useMemo(() => {
    const marks = new Map<string, Mark>();
    const appeals = new Set<string>();
    for (const op of offline.ops) {
      const { payload } = op;
      if (
        !isDiscipline(payload) ||
        (payload.teamId && payload.teamId !== team.id)
      )
        continue;
      if (payload.action === "susp-game-mark")
        marks.set(`${payload.personId}:${payload.gameId}`, payload.state);
      else if (payload.action === "susp-appeal") appeals.add(payload.id);
    }
    return { marks, appeals };
  }, [offline.ops, team.id]);

  if (read.error || (!read.data && read.isPaused))
    return (
      <ListFailure
        error={readFailure(read.error, online)}
        online={online}
        retry={() => void read.refetch()}
      />
    );
  if (!read.data) return <Pending />;
  const { open } = read.data;
  if (!open.length) return <Empty>{NO_SUSPENSIONS}</Empty>;
  const sheet = open.find((row) => row.canMark && row.id === marking.value);
  const recorded = open.find((row) => row.id === recording);
  const send = (payload: DisciplinePayload) => {
    void offline.queue.enqueue(payload).then(() => offline.queue.replay());
  };
  return (
    <>
      <section className="player-panel gd-panel gd-discipline">
        <header className="gd-panel-head">
          <h2>
            {team.name}
            <span className="gd-count">{open.length}</span>
          </h2>
        </header>
        <ul className="gd-discipline-rows">
          {open.map((row) => {
            const appealing = waiting.appeals.has(row.id);
            return (
              <li key={row.id} className="gd-susp">
                <div className="gd-susp-head">
                  <strong>{row.name}</strong>
                  <span className="gd-susp-left">
                    {gamesLeft(row.remaining)}
                  </span>
                </div>
                <p className="gd-susp-facts">{facts(row)}</p>
                {row.appealSentOn ? (
                  <p className="gd-susp-facts">
                    {appealSent(dateLabel(row.appealSentOn))}
                  </p>
                ) : row.canAppeal && row.appealDeadline ? (
                  <p className="gd-susp-facts">
                    <AppealDeadline
                      deadline={row.appealDeadline}
                      today={today}
                    />
                  </p>
                ) : null}
                {(row.canMark || (row.canAppeal && !row.appealSentOn)) && (
                  <div className="gd-susp-actions">
                    {row.canMark && (
                      <Button onClick={() => marking.open(row.id)}>
                        {MARK_GAMES}
                      </Button>
                    )}
                    {row.canAppeal && !row.appealSentOn && (
                      <Button
                        disabled={appealing}
                        onClick={() => setRecording(row.id)}
                      >
                        {APPEAL_RECORD}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      {recorded && (
        <ConfirmDialog
          title={APPEAL_RECORD}
          confirm={APPEAL_RECORD_CONFIRM}
          onClose={() => setRecording(null)}
          onConfirm={() => {
            setRecording(null);
            send({
              action: "susp-appeal",
              teamId: read.data.teamId,
              id: recorded.id,
              expectedVersion: recorded.version,
            });
          }}
        >
          <p>{recorded.name}</p>
        </ConfirmDialog>
      )}
      {sheet && (
        <PageSheet title={sheet.name} onClose={marking.close}>
          {sheet.matches.length ? (
            <ul className="gd-susp-games">
              {sheet.matches.map((match) => (
                <Game
                  key={match.gameId}
                  match={match}
                  waiting={waiting.marks.get(
                    `${sheet.personId}:${match.gameId}`,
                  )}
                  onMark={(state) =>
                    send({
                      action: "susp-game-mark",
                      teamId: team.id,
                      gameId: match.gameId,
                      personId: sheet.personId,
                      state,
                      expectedVersion: match.version,
                    })
                  }
                />
              ))}
            </ul>
          ) : (
            <Empty>{NO_GAMES_TO_MARK}</Empty>
          )}
        </PageSheet>
      )}
    </>
  );
}

function Game({
  match,
  waiting,
  onMark,
}: {
  match: Match;
  waiting: Mark | undefined;
  onMark: (state: Mark) => void;
}) {
  const shown = waiting ?? match.state;
  return (
    <li className="gd-susp-game" data-queued={waiting ? "" : undefined}>
      <span className="gd-susp-game-name">
        <strong>{dateLabel(match.date)}</strong>
        <small>vs {match.opponent || "TBD"}</small>
      </span>
      {shown === "league-decides" && (
        <span className="gd-susp-facts">{GAME_LEAGUE_DECIDES}</span>
      )}
      <Segmented
        label={`${dateLabel(match.date)} vs ${match.opponent}`}
        hideLabel
      >
        {MARKS.map(([state, label]) => (
          <Button
            key={state}
            variant="secondary"
            aria-pressed={shown === state}
            disabled={Boolean(waiting)}
            onClick={() => {
              if (shown !== state) onMark(state);
            }}
          >
            {label}
          </Button>
        ))}
      </Segmented>
    </li>
  );
}

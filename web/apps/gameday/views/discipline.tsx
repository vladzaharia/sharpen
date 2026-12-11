import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  APPEAL_RECORD,
  APPEAL_RECORD_CONFIRM,
  appealBy,
  appealDeadlinePassed,
  appealSent,
  CHANGED_SHOWING_LATEST,
  counted,
  GAME_LEAGUE_DECIDES,
  GAME_NOT_SERVED,
  GAME_SERVED,
  gamesLeft,
  MARK_GAMES,
  NO_GAMES_TO_MARK,
  NO_SUSPENSIONS,
  NO_SUSPENSIONS_CHIRP,
  servedCount,
} from "../../../../src/copy";
import type { gamedayDiscipline } from "../../../../src/team/gameday-captain";
import { ApiError, get, post } from "../../../client";
import { dateLabel, isPast } from "../../../team/format";
import { Segmented } from "../../../team/segmented";
import {
  Button,
  ConfirmDialog,
  Empty,
  Pending,
  Sheet,
  toast,
} from "../../../ui";
import { useOfflineQueue } from "../../queue";
import { todayKey } from "../game-actions";
import { useOnline, type ViewProps } from "../gameday";
import { ListFailure } from "../home";
import { classifyGameday, sendFresh } from "../ops";

export const title = "Suspensions";

type Read = ReturnType<typeof gamedayDiscipline> & {
  csrf: string;
  viewer?: { discordId?: string | null };
};
type Suspension = Read["open"][number];
type Match = Suspension["matches"][number];
type Mark = "served" | "not-served";

const MARKS: [Mark, string][] = [
  ["served", GAME_SERVED],
  ["not-served", GAME_NOT_SERVED],
];

type MarkOp = {
  action: "susp-game-mark";
  gameId: string;
  personId: string;
  state: Mark;
  expectedVersion: number;
};
type AppealOp = {
  action: "susp-appeal";
  teamId: string;
  id: string;
  expectedVersion: number;
};

export const keyOf = (guild: string, team: string) => [
  ...todayKey(guild),
  "discipline",
  team,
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
  const client = useQueryClient();
  const key = keyOf(guild, team.id);
  const read = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      get<Read>("/api/gameday/discipline", {
        guild,
        values: { team: team.id },
        signal,
      }),
    refetchOnMount: "always",
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
  const csrf = useRef("");
  if (read.data?.csrf) csrf.current = read.data.csrf;
  const viewer = read.data?.viewer?.discordId ?? "";
  const [marking, setMarking] = useState<string | null>(null);
  const [recording, setRecording] = useState<string | null>(null);

  const postOp = useCallback(
    (payload: object, opId: string, signal?: AbortSignal) =>
      sendFresh(
        () =>
          post(
            "/api/gameday/action",
            guild,
            csrf.current,
            { ...payload, opId },
            signal,
          ),
        async () => {
          const fresh = await read.refetch();
          if (fresh.data?.csrf) csrf.current = fresh.data.csrf;
        },
      ),
    [guild, read],
  );
  const offline = useOfflineQueue<unknown>(
    "gameday",
    `${guild}:${viewer}`,
    postOp,
    {
      classify: classifyGameday,
      onResult(op, result) {
        const payload = op.payload as MarkOp | AppealOp;
        const current = (result as { current?: Record<string, unknown> })
          .current;
        // Show the saved answer now; the read after it brings the counts.
        if (current)
          client.setQueryData<Read>(key, (before) =>
            before ? saved(before, payload, current) : before,
          );
        void client.invalidateQueries({ queryKey: key });
      },
      onDrop(_op, error) {
        const changed = /changed/i.test((error as Error).message);
        toast(
          changed ? CHANGED_SHOWING_LATEST : (error as Error).message,
          "error",
        );
        void client.invalidateQueries({ queryKey: key });
      },
      onHold(op, error) {
        toast((error as Error).message, "error");
        void offline.queue.remove([op.opId]);
      },
    },
    Boolean(csrf.current && viewer),
  );

  // What waits to be sent, so a tap shows at once and cannot be tapped twice.
  const waiting = useMemo(() => {
    const marks = new Map<string, Mark>();
    const appeals = new Set<string>();
    for (const op of offline.ops) {
      const payload = op.payload as MarkOp | AppealOp;
      if (payload.action === "susp-game-mark")
        marks.set(`${payload.personId}:${payload.gameId}`, payload.state);
      else if (payload.action === "susp-appeal") appeals.add(payload.id);
    }
    return { marks, appeals };
  }, [offline.ops]);

  if (read.error)
    return (
      <ListFailure
        error={
          !online ||
          !(read.error instanceof ApiError) ||
          read.error.status === 0
            ? new Error("You are offline.")
            : read.error
        }
        online={online}
        retry={() => void read.refetch()}
      />
    );
  if (!read.data) return <Pending />;
  const { open } = read.data;
  if (!open.length)
    return (
      <Empty>
        {NO_SUSPENSIONS} {NO_SUSPENSIONS_CHIRP}
      </Empty>
    );
  const sheet = open.find((row) => row.id === marking);
  const recorded = open.find((row) => row.id === recording);
  const send = (payload: MarkOp | AppealOp) => {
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
          {open.map((row, at) => {
            const appealing = waiting.appeals.has(row.id);
            return (
              <li
                key={row.id}
                className="gd-susp"
                style={{ "--at": Math.min(at, 8) } as React.CSSProperties}
              >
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
                    {(isPast(row.appealDeadline, Date.now() / 1000)
                      ? appealDeadlinePassed
                      : appealBy)(dateLabel(row.appealDeadline))}
                  </p>
                ) : null}
                {(row.canMark || (row.canAppeal && !row.appealSentOn)) && (
                  <div className="gd-susp-actions">
                    {row.canMark && (
                      <Button onClick={() => setMarking(row.id)}>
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
        <Sheet title={sheet.name} onClose={() => setMarking(null)}>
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
        </Sheet>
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

/** The cached read with one saved answer folded in. */
function saved(
  before: Read,
  payload: MarkOp | AppealOp,
  current: Record<string, unknown>,
): Read {
  return {
    ...before,
    open: before.open.map((row) => {
      if (payload.action === "susp-appeal")
        return row.id === payload.id
          ? {
              ...row,
              version: Number(current.version),
              appealSentOn: (current.appealSentOn as string | null) ?? null,
            }
          : row;
      if (row.personId !== payload.personId) return row;
      return {
        ...row,
        matches: row.matches.map((match) =>
          match.gameId === payload.gameId
            ? {
                ...match,
                state: current.state as Match["state"],
                version: Number(current.version),
              }
            : match,
        ),
      };
    }),
  };
}

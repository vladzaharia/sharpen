import { useSearch } from "@tanstack/react-router";
import { useState } from "react";
import {
  ASK_ALL,
  ASK_ALL_GETS,
  ASK_CLASH,
  ASK_CLOSED,
  ASK_MODE_LABEL,
  ASK_NOBODY,
  ASK_ORDER,
  ASK_REQUESTS_OFF,
  ASK_START,
  ASK_STOP,
  ASKING_EVERYONE,
  askedOf,
  askingWho,
  askOrderGets,
  askStepWords,
  findWho,
  NO_SUB_GAME,
  ordinal,
  SUB_ASK_ENDED,
  SUB_NOT_SAVED,
  SUB_SERVER_LIST,
  SUB_TEAM_LIST,
  SUB_WAITLIST,
} from "../../../../src/copy";
import { ASK_STOP_BEFORE, askStep } from "../../../../src/team/timing";
import { ApiError } from "../../../client";
import { stamp } from "../../../team/format";
import { Segmented } from "../../../team/segmented";
import { Badge, Button, Empty, Failure, Pending } from "../../../ui";
import { useOnline, type ViewProps } from "../gameday";
import {
  type AskLine,
  type Candidate,
  useSubGame,
  useSubQueue,
  useSubsRead,
} from "../sub-queue";

export const title = "Find sub";

type Mode = "all" | "order";
const SOURCES = [
  { source: "waitlist", name: SUB_WAITLIST },
  { source: "team", name: SUB_TEAM_LIST },
  { source: "server", name: SUB_SERVER_LIST },
] as const;

/** Ask for a sub for one seat of a game: everyone at once, or one at a time. Shows who was asked and how each ask stands. */
export default function FindSub({ team, guild, today }: ViewProps) {
  const online = useOnline();
  const search = useSearch({ strict: false }) as {
    game?: string;
    kind?: string;
    position?: string;
  };
  const near = useSubGame(guild, team.id);
  const gameId = search.game ?? near.game?.id ?? null;
  const startsAt = [
    near.home.data?.today,
    ...(near.home.data?.upcoming ?? []),
    ...(near.home.data?.calledOff ?? []),
    ...(near.home.data?.played ?? []),
  ].find((game) => game?.id === gameId)?.startsAt;
  const kind = search.kind === "goalie" ? "goalie" : "skater";
  const position =
    kind === "skater" && search.position && search.position !== "S"
      ? search.position
      : null;
  const read = useSubsRead(guild, team.id, gameId);
  const queue = useSubQueue(
    guild,
    team.id,
    gameId ?? "",
    read.data?.csrf ?? today.csrf,
    today.viewer?.personId ?? null,
  );
  const [mode, setMode] = useState<Mode>("all");
  const failure = near.home.error ?? read.error;
  if (failure)
    return (
      <Failure
        error={
          !online || !(failure instanceof ApiError) || failure.status === 0
            ? new Error("You are offline.")
            : failure
        }
        retry={() => {
          void near.home.refetch();
          void read.refetch();
        }}
      />
    );
  if (near.game === null && !search.game) return <Empty>{NO_SUB_GAME}</Empty>;
  if (!read.data || startsAt === undefined) return <Pending />;

  const zone = read.data.timeZone;
  const now = Math.floor(Date.now() / 1000);
  const stops = startsAt - ASK_STOP_BEFORE;
  const closed = now >= stops;
  const pool = read.data.candidates[kind].filter(
    (who) => !position || !who.position || who.position === position,
  );
  const askable = pool.filter((who) => !who.off);
  const seat = (ask: AskLine) =>
    ask.kind === kind &&
    (kind === "goalie" || (ask.position ?? null) === position);
  const asks = read.data.asks.filter(seat);
  const live = asks.find((ask) => ask.state === "asking");
  const mine = queue.ops.map((op) => op.payload as Record<string, unknown>);
  const starting = mine.some(
    (payload) =>
      payload.action === "ask-start" &&
      payload.game === gameId &&
      payload.kind === kind &&
      (payload.position ?? null) === position,
  );
  const stopping = (ask: AskLine) =>
    mine.some(
      (payload) => payload.action === "ask-stop" && payload.askId === ask.askId,
    );

  const start = () =>
    void queue.run({
      action: "ask-start",
      game: gameId as string,
      kind,
      ...(position ? { position } : {}),
      mode,
      personIds: askable.map((who) => who.personId),
    });

  return (
    <section className="player-panel gd-panel gd-find">
      <header className="gd-panel-head">
        <h2>{findWho(kind, position)}</h2>
      </header>
      {(asks.length > 0 || starting) && (
        <>
          <ul className="player-rows gd-asks">
            {starting && (
              <li className="player-row gd-ask" data-pending>
                <span className="player-row-label gd-ask-line">
                  <strong>{mode === "order" ? ASK_ORDER : ASK_ALL}</strong>
                  <small>{SUB_NOT_SAVED}</small>
                </span>
              </li>
            )}
            {[...asks].reverse().map((ask) => (
              <li
                key={ask.askId}
                className="player-row gd-ask"
                data-state={ask.state}
              >
                <span className="player-row-label gd-ask-line">
                  <strong>
                    {ask.state !== "asking"
                      ? askedOf(ask.asked, ask.of)
                      : ask.current
                        ? askingWho(
                            ask.current.name,
                            stamp(ask.current.until, zone),
                          )
                        : ASKING_EVERYONE}
                  </strong>
                  {ask.state === "asking" && (
                    <small>{askedOf(ask.asked, ask.of)}</small>
                  )}
                </span>
                {ask.state === "asking" ? (
                  stopping(ask) ? (
                    <span className="gd-ask-end">{SUB_NOT_SAVED}</span>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        void queue.run({ action: "ask-stop", askId: ask.askId })
                      }
                    >
                      {ASK_STOP}
                    </Button>
                  )
                ) : (
                  <span className="gd-ask-end">
                    <Badge
                      tone={ask.state === "filled" ? "success" : "neutral"}
                    >
                      {SUB_ASK_ENDED[ask.state]}
                    </Badge>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {!live && !starting && (
        <>
          <div className="gd-find-mode">
            <Segmented label={ASK_MODE_LABEL} hideLabel fill>
              <Button
                variant={mode === "all" ? "primary" : "secondary"}
                aria-pressed={mode === "all"}
                onClick={() => setMode("all")}
              >
                {ASK_ALL}
              </Button>
              <Button
                variant={mode === "order" ? "primary" : "secondary"}
                aria-pressed={mode === "order"}
                onClick={() => setMode("order")}
              >
                {ASK_ORDER}
              </Button>
            </Segmented>
            <p className="gd-find-gets">
              {mode === "all"
                ? ASK_ALL_GETS
                : askOrderGets(
                    askStepWords(askStep(startsAt, now)),
                    stamp(stops, zone),
                  )}
            </p>
          </div>
          {pool.length === 0 ? (
            <Empty>{ASK_NOBODY}</Empty>
          ) : (
            SOURCES.map(({ source, name }) => {
              const group = pool.filter((who) => who.source === source);
              if (!group.length) return null;
              return (
                <div key={source} className="gd-section">
                  <h3 className="player-group gd-group">
                    {name}
                    <span className="gd-count">{group.length}</span>
                  </h3>
                  <ul className="player-rows">
                    {group.map((who) => (
                      <Who
                        key={who.personId}
                        who={who}
                        place={
                          mode === "order" && !who.off
                            ? askable.indexOf(who) + 1
                            : 0
                        }
                        numbered={mode === "order"}
                      />
                    ))}
                  </ul>
                </div>
              );
            })
          )}
          <footer className="gd-find-foot">
            <Button
              variant="primary"
              disabled={closed || askable.length === 0}
              onClick={start}
            >
              {ASK_START}
            </Button>
            {closed && <span className="gd-find-closed">{ASK_CLOSED}</span>}
          </footer>
        </>
      )}
    </section>
  );
}

function Who({
  who,
  place,
  numbered,
}: {
  who: Candidate;
  place: number;
  numbered: boolean;
}) {
  return (
    <li className="player-row gd-who" data-off={who.off || undefined}>
      {numbered && (
        <span className="gd-who-place" aria-hidden={!place}>
          {place ? ordinal(place) : ""}
        </span>
      )}
      <span className="player-row-label">
        <strong>{who.name}</strong>
      </span>
      {(who.off || who.clash) && (
        <span className="gd-marks">
          {who.off && <Badge tone="neutral">{ASK_REQUESTS_OFF}</Badge>}
          {who.clash && <Badge tone="warning">{ASK_CLASH}</Badge>}
        </span>
      )}
    </li>
  );
}

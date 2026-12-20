import { ChevronLeft } from "lucide-react";
import { useState } from "react";
import { Empty, Field, IconButton, Options } from "../../../../packages/ui/src";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { dayLabel } from "../../../team/format";
import type { HubData, ReplayReturn } from "../data";
import { replayLessons } from "./film-practice";
import { moments } from "./moments";
import styles from "./replay.css?url";
import { Viewer } from "./viewer";

type Props = {
  data: HubData;
  staff: boolean;
  scrimmage: boolean;
  initialGame?: string;
  number?: string;
  playerView?: boolean;
  at: number;
  onBack: () => void;
  bookmark?: ReplayReturn;
  practice: (drill: number, setup: string, bookmark: ReplayReturn) => void;
  learn?: (detail: string, bookmark: ReplayReturn) => void;
};

export function Replays({
  data,
  staff,
  scrimmage,
  initialGame,
  playerView,
  number,
  at,
  onBack,
  practice,
  learn,
  bookmark,
}: Props) {
  const [choice, select] = useState(initialGame);
  const allowed = data.hone && data.plus;
  const session =
    allowed && scrimmage
      ? data.scrimmages?.sessions.find((s) => s.date === initialGame)
      : undefined;
  const games = allowed ? (data.replays ?? []) : [];
  const game = scrimmage
    ? undefined
    : choice
      ? games.find((g) => g.id === choice)
      : games[0];
  const reviews =
    game && !staff
      ? data.reviews?.filter(
          (r) =>
            r.gameId === game.game &&
            !!r.personId &&
            r.personId === data.practice.self?.id,
        )
      : undefined;
  const recap = reviews?.length === 1 ? reviews[0] : undefined;
  const id = session ? scrimmageKey(session.date) : game?.id;
  const label = session
    ? `${dayLabel(session.startsAt)} · ${session.opponent}`
    : game
      ? `${dayLabel(game.startsAt)} · ${game.kind === "scrimmage" ? "Scrimmage" : game.opponent}`
      : "";
  return (
    <div className="app-content replay-room">
      {styles && (
        <link rel="stylesheet" href={styles} precedence="replay-room" />
      )}
      <header className="replay-header">
        <IconButton variant="quiet" onClick={onBack} label="Back">
          <ChevronLeft size={22} aria-hidden />
        </IconButton>
        <h1>{scrimmage ? "Scrimmage replay" : "Game replays"}</h1>
        {!scrimmage && games.length > 1 ? (
          <Field label="Game">
            <Options
              value={game?.id ?? ""}
              empty={game ? undefined : "Choose game"}
              onChange={(e) => select(e.currentTarget.value)}
              options={games.map((g) => ({
                id: g.id,
                name: `${dayLabel(g.startsAt)} · ${g.kind === "scrimmage" ? "Scrimmage" : g.opponent}`,
              }))}
            />
          </Field>
        ) : (
          label && <span className="replay-meta">{label}</span>
        )}
      </header>
      {id ? (
        <Viewer
          key={id}
          id={id}
          at={choice === initialGame ? at : 0}
          session={session}
          number={number}
          recap={recap}
          playerView={playerView && choice === initialGame}
          jumps={game ? moments(data, game, staff) : []}
          bookmark={bookmark?.game === choice ? bookmark : undefined}
          lessons={replayLessons(
            data,
            staff,
            id,
            game,
            recap,
            bookmark?.game === choice ? bookmark?.study : undefined,
          )}
          learn={
            learn &&
            ((detail, position) =>
              learn(detail, { game: session?.date ?? id, ...position }))
          }
          practice={(i, detail, position) =>
            practice(i, detail, { game: session?.date ?? id, ...position })
          }
        />
      ) : (
        <Empty>Replay unavailable.</Empty>
      )}
    </div>
  );
}

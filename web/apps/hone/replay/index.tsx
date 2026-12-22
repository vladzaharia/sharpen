import { ChevronLeft } from "lucide-react";
import { Empty, Field, IconButton, Options } from "../../../../packages/ui/src";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import {
  printKey,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { PageBack } from "../../../shell/back";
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
  select?: (game: string) => void;
  number?: string;
  playerView?: boolean;
  at: number;
  onBack: () => void;
  bookmark?: ReplayReturn;
  practice: (drill: number, setup: string, bookmark: ReplayReturn) => void;
  learn?: (detail: string, bookmark: ReplayReturn) => void;
};

function title(game: ReplayListing) {
  return `${dayLabel(game.startsAt)} · ${!game.sessionId && game.kind === "scrimmage" ? "Scrimmage" : game.opponent}`;
}

// A bookmark can point to any visible sweater. Only the signed-in catalog
// identifies the viewer, including a confirmed zero jersey.
export function iceSelection(game: ReplayListing | undefined, detail?: string) {
  if (!game?.sessionId) return;
  const { myNumber, myColor } = game;
  const wearer =
    myNumber !== undefined &&
    Number.isInteger(myNumber) &&
    myNumber >= 0 &&
    myNumber < 100 &&
    validColor(myColor)
      ? { number: myNumber, color: myColor }
      : undefined;
  const pair = detail && /^(0|[1-9]\d?)\.([1-9]\d?)$/.exec(detail);
  const selected =
    pair && validColor(Number(pair[2]))
      ? printKey(Number(pair[1]), Number(pair[2]))
      : undefined;
  return { wearer, selected };
}

export function Replays({
  data,
  staff,
  scrimmage,
  initialGame: choice,
  select,
  playerView,
  number,
  at,
  onBack,
  practice,
  learn,
  bookmark,
}: Props) {
  const allowed = data.hone && data.plus;
  const session =
    allowed && scrimmage
      ? data.scrimmages?.sessions.find((s) => s.date === choice)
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
      ? title(game)
      : "";
  return (
    <div className="app-content replay-room">
      {styles && (
        <link rel="stylesheet" href={styles} precedence="replay-room" />
      )}
      <header className="replay-header">
        <PageBack onBack={onBack}>
          <IconButton variant="quiet" onClick={onBack} label="Back">
            <ChevronLeft size={22} aria-hidden />
          </IconButton>
        </PageBack>
        <h1>{scrimmage ? "Scrimmage replay" : "Game replays"}</h1>
        {!scrimmage && games.length > 1 ? (
          <Field label="Game">
            <Options
              value={game?.id ?? ""}
              empty={game ? undefined : "Choose game"}
              onChange={(e) => select?.(e.currentTarget.value)}
              options={games.map((g) => ({
                id: g.id,
                name: title(g),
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
          at={at}
          session={session}
          openIce={iceSelection(game, number)}
          number={number}
          recap={recap}
          playerView={playerView}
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

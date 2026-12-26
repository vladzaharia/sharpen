import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import {
  printKey,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { clubDay } from "../club-zone";

import type { HubData, ReplayReturn } from "../data";
import { replayLessons } from "./film-practice";
import { moments } from "./moments";
import { type Heading, NoFilm } from "./room";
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
  /** Where a Captain or Alternate adds film. */
  addFilm?: () => void;
};

function title(game: ReplayListing) {
  return `${clubDay(game.startsAt)} · ${!game.sessionId && game.kind === "scrimmage" ? "Scrimmage" : game.opponent}`;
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
  addFilm,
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
    ? `${clubDay(session.startsAt)} · ${session.opponent}`
    : game
      ? title(game)
      : "";
  const heading: Heading = {
    name: label || "Game film",
    back: onBack,
    game: session?.date ?? game?.id,
    games: scrimmage
      ? []
      : games.map((other) => ({ id: other.id, name: title(other) })),
    select,
  };
  if (!id) {
    // A scrimmage's way on is its list, a game's the latest one with film.
    const latest = games[0];
    const [on, go] = addFilm
      ? ["Add film", addFilm]
      : scrimmage
        ? ["Scrimmages", () => select?.("")]
        : latest && select
          ? ["Team replays", () => select(latest.id)]
          : ["Back to Hone+", onBack];
    return (
      <NoFilm view="empty" heading={heading}>
        <p role="status">No film of this game</p>
        <button type="button" className="button" onClick={go}>
          {on}
        </button>
      </NoFilm>
    );
  }
  const saved = bookmark?.game === choice ? bookmark : undefined;
  return (
    <Viewer
      key={id}
      heading={heading}
      id={id}
      at={at}
      session={session}
      openIce={iceSelection(game, number)}
      number={number}
      recap={recap}
      playerView={playerView}
      jumps={game ? moments(data, game, staff) : []}
      bookmark={saved}
      lessons={replayLessons(data, staff, id, game, recap, saved?.study)}
      learn={
        learn &&
        ((detail, position) =>
          learn(detail, { game: session?.date ?? id, ...position }))
      }
      practice={(i, detail, position) =>
        practice(i, detail, { game: session?.date ?? id, ...position })
      }
    />
  );
}

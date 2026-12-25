import { useQuery } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import { CalendarDays, Globe, Shield, Trophy } from "lucide-react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import {
  Actions,
  Block,
  type BlockProps,
  Climb,
  Facts,
  Failure,
  Foot,
  outcome as finish,
  Plate,
  Poster,
  Stack,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { paintProps } from "../../../packages/ui/src/paint";
import { media } from "../../../packages/ui/src/tokens";
import { rinkPositionForSlot } from "../../brand";
import { rinkPositionName } from "../../brand/rink";
import { ApiError } from "../../client";
import { playerPaths } from "../../routes";
import { useStage, useTop } from "../../shell/stage";
import { useMedia } from "../../shell/standing";
import { Styles } from "../../shell/styles";
import { Pending } from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { useWorkspace } from "../../workspace";
import { HoneMark } from "../hone/mark";
import { homeQuery, type PlayerAsk, type PlayerGameRow } from "./api";
import { endedFor } from "./calendar-look";
import { CenterIce } from "./game/center-ice";
import { GameFace, ON_ICE, SeamClock } from "./game/face";
import { forfeitWords } from "./game/final";
import { LineBody } from "./game/line";
import { ThemBody } from "./game/them";
import { DetailsAction, PlaceFacts, TonightBody } from "./game/tonight";
import { type GameView, useView } from "./game/view";
import {
  dayLine,
  GAME_FAILED,
  shifts,
  threat,
  unitName,
  untilLine,
} from "./game/words";
import styles from "./game-before.css?url";
import {
  ACTION,
  askedWho,
  crestOf,
  DirectionsAction,
  gameLine,
} from "./next/parts";
import { hereTimes, SUB_ENDED } from "./next/sub-words";
import {
  apart,
  dayWord,
  finalLine,
  finalWords,
  isPractice,
  opponentOf,
  teamPaint,
  timeParts,
} from "./next/words";
import {
  clubSearch,
  dateShort,
  opponentTeam,
  subSeat,
  useLeaveGame,
} from "./shared";
import { AskLede, SubAnswer } from "./sub-answer";

type Part = Omit<BlockProps, "pinned" | "heading">;

export function Before() {
  const view = useView();
  const { data } = view;
  const { guest } = data.game;
  const ask: PlayerAsk | null =
    data.ask ??
    (guest?.state === "asked" ? { ...guest, game: data.game } : null);
  // Somebody else took the spot while this page was open. It stays readable.
  const [ended, setEnded] = useState<{ ask: PlayerAsk; how: End }>();
  const poster = useRef<HTMLDivElement>(null);
  const left = useLeaveGame(data.game.id);
  const chosen: Chosen = useRef(undefined);
  if (view.state === "cancelled" || view.state === "postponed" || over(view))
    return <Blocks chosen={chosen} parts={afterwards(view)} />;
  const how = endedFor(
    ended && { askId: ended.ask.askId, how: ended.how },
    ask?.askId,
  );
  if (ended && how)
    return (
      <Blocks chosen={chosen} parts={[subPart(view, ended.ask, poster, how)]} />
    );
  if (ask)
    return (
      <Blocks
        chosen={chosen}
        parts={[
          subPart(
            view,
            ask,
            poster,
            undefined,
            (how) => setEnded(how ? { ask, how } : undefined),
            left,
          ),
        ]}
      />
    );
  if (guest?.state === "closed")
    return <Blocks chosen={chosen} parts={[closedPart(view)]} />;
  return <Evening chosen={chosen} />;
}
type End = "taken" | "closed";
/** The published lineup stays readable once a game was played. */
function afterwards(view: GameView): Part[] {
  const { data, team, state } = view;
  const { lineup } = data;
  const parts = [calledOff(view)];
  const played = state !== "cancelled" && state !== "postponed";
  if (
    played &&
    team &&
    lineup &&
    (lineup.lines.length || lineup.goalies.length)
  )
    parts.push(linePart(view, lineup));
  return parts;
}
/** It was played, or should have been, and nobody wrote down how it went. */
const over = ({ state }: GameView) =>
  state === "ended" || state === "final" || state === "forfeit";

function Evening({ chosen }: { chosen: Chosen }) {
  const view = useView();
  const { data, team } = view;
  const { game, lineup, opponent } = data;
  const { guild } = useWorkspace();
  const last = useQuery(homeQuery(guild)).data?.lastGame;
  const parts: Part[] = [tonightPart(view)];
  if (team && lineup && (lineup.lines.length || lineup.goalies.length))
    parts.push(linePart(view, lineup));
  if (team && opponent?.skaters.length)
    parts.push(themPart(view, opponent.skaters));
  if (last && last.id !== game.id) parts.push(lastPart(last, guild, view.now));
  for (const [at, part] of parts.entries())
    part.paint = apart(part.paint, parts[at - 1]?.paint);
  return <Blocks chosen={chosen} parts={parts} />;
}

/** Before the first answer: what Next already knows of the game stands, the rest waits. */
export function Unread({
  gameId,
  error,
  retry,
}: {
  gameId: string;
  error: Error | null;
  retry(): void;
}) {
  const { guild } = useWorkspace();
  const home = useQuery(homeQuery(guild)).data;
  const chosen: Chosen = useRef(undefined);
  const game = [
    home?.hero?.game,
    home?.lastGame,
    ...(home?.stream ?? []).map((item) => ("game" in item ? item.game : null)),
  ].find((row) => row?.id === gameId);
  // The server says why it refuses; when it breaks, there is only the fact.
  const said =
    error instanceof ApiError && error.status < 500
      ? error.message
      : GAME_FAILED;
  if (!game || !home)
    return (
      <div
        className="stride-game-before__unread"
        data-failed={error ? "" : undefined}
        {...paintProps(error ? "steel" : "black")}
      >
        <Styles href={styles} />
        {error ? <Unreadable said={said} retry={retry} /> : <Pending page />}
      </div>
    );
  const rest = error ? (
    <Failure error={said} retry={retry} />
  ) : (
    <Pending page />
  );
  return (
    <Blocks
      chosen={chosen}
      parts={[
        {
          id: "tonight",
          paint: "steel",
          cover: (
            <GameFace game={game}>
              <SeamClock game={game} />
            </GameFace>
          ),
          shut: gameLine(game),
          opened: { name: dayLine(game, home.now) },
          children: rest,
        },
      ]}
    />
  );
}

/** Nothing of the game is known, not even who plays: the ice waits without them. */
function Unreadable({ said, retry }: { said: string; retry(): void }) {
  // On a phone the bar keeps its own field, so the red line never runs through the team's name.
  useTop(useMedia(media.side) ? "snow" : "steel");
  return (
    <>
      <CenterIce />
      <Failure poster error={said} retry={retry} />
    </>
  );
}

/**
 * What the reader last opened. It stays open when the evening turns into what
 * came after it, though the blocks are then drawn anew.
 */
type Chosen = RefObject<string | null | undefined>;

/** The blocks of the evening. One is open, its neighbours are never of its color. */
function Blocks({ parts, chosen }: { parts: Part[]; chosen: Chosen }) {
  const { line } = useSearch({ strict: false });
  const detail = usePageDetail("detail");
  const [first] = parts;
  const [wish, setWish] = useState<string | null>(() =>
    chosen.current !== undefined
      ? chosen.current
      : line || detail.value === "lineup"
        ? "line"
        : (first?.id ?? null),
  );
  const open = parts.some(({ id }) => id === wish)
    ? wish
    : wish === null
      ? null
      : (first?.id ?? null);
  const shown = parts.find(({ id }) => id === open);
  useTop(shown?.paint ?? "black");
  const { setLit } = useStage();
  const trouble = shown?.paint === "trouble";
  useLayoutEffect(() => {
    if (!trouble) return;
    setLit({ paint: "trouble" });
    return () => setLit(null);
  }, [trouble, setLit]);
  return (
    <div className="stride-game-before" style={ON_ICE}>
      <Styles href={styles} />
      <Stack
        label="This game"
        open={open}
        onOpen={(id) => {
          chosen.current = id;
          setWish(id);
        }}
      >
        {parts.map((part) => (
          <Block key={part.id} {...part} />
        ))}
      </Stack>
    </div>
  );
}

function tonightPart(view: GameView): Part {
  const { data, now, state } = view;
  const { game } = data;
  return {
    id: "tonight",
    paint: "accent",
    cover: (
      <GameFace game={game}>
        <SeamClock game={game} />
      </GameFace>
    ),
    shut: gameLine(game, startOf(game, now)),
    opened: {
      name: dayLine(game, now),
      fact: state === "started" ? "On now" : untilLine(game.startsAt, now),
    },
    children: <TonightBody />,
  };
}
const startOf = ({ startsAt, timeZone }: PlayerGameRow, now: number) => {
  const { time, suffix } = timeParts(startsAt, timeZone);
  return `${dayWord(startsAt, now, timeZone)} ${time}${suffix ? ` ${suffix}` : ""}`;
};

function linePart(
  { data }: GameView,
  lineup: NonNullable<GameView["data"]["lineup"]>,
): Part {
  const mine = [
    ...lineup.lines.flatMap(({ label, slots }) =>
      slots.map((seat) => ({ seat, unit: unitName(label) })),
    ),
    ...lineup.goalies.map((seat) => ({
      seat,
      unit: seat.slot === "G2" ? "Spare goalie" : "In goal",
    })),
  ].find(({ seat }) => seat.mine);
  const position = mine?.seat.slot && rinkPositionForSlot(mine.seat.slot);
  const side =
    position && position !== "G" && rinkPositionName(position).toLowerCase();
  const me = data.whoIsIn.groups
    .flatMap(({ rows }) => rows)
    .find(({ personId }) => personId === mine?.seat.personId);
  const first = shifts(lineup)[0];
  return {
    id: "line",
    paint: "snow",
    shut: {
      sign: mine ? (
        <Plate
          number={mine.seat.numeral || null}
          state={me?.late ? "late" : undefined}
          me
        />
      ) : undefined,
      name: mine
        ? [mine.unit, side].filter(Boolean).join(", ")
        : first
          ? `Line ${first.place} starts`
          : "Lineup",
      fact: mine ? "Lineup" : undefined,
    },
    opened: { name: "Lineup" },
    children: <LineBody lineup={lineup} />,
  };
}

function themPart(
  { data, plus }: GameView,
  skaters: NonNullable<GameView["data"]["opponent"]>["skaters"],
): Part {
  const { game } = data;
  const star = threat(skaters);
  return {
    id: "them",
    paint: teamPaint(opponentTeam(game).colour),
    shut: {
      sign: crestOf(game),
      name: opponentOf(game),
      fact: plus ? (
        <span className="stride-game-before__plus">
          <HoneMark plus size={20} /> Game prep
        </span>
      ) : (
        star && `Their top scorer, ${star.name}`
      ),
    },
    opened: { sign: crestOf(game), name: opponentOf(game) },
    children: <ThemBody skaters={skaters} />,
  };
}

/** The game before this one, so the evening does not start from nothing. */
function lastPart(last: PlayerGameRow, guild: string, now: number): Part {
  const { lines, lede } = finalWords(last, now);
  return {
    id: "last",
    paint: "steel",
    shut: {
      sign: crestOf(last),
      name: finalLine(last),
      fact: dateShort(last.startsAt, last.timeZone),
    },
    children: (
      <>
        <Poster lede={lede} lines={lines} />
        <Foot className="stride-game-before__foot">
          <Link
            className={buttonClass({ variant: "primary", size: "big" })}
            to={playerPaths.game}
            params={{ gameId: last.id }}
            search={clubSearch(guild)}
          >
            Recap
          </Link>
        </Foot>
      </>
    ),
  };
}

function calledOff(view: GameView): Part {
  const { data, now, state } = view;
  const { game } = data;
  const off = state === "cancelled" || state === "postponed";
  const practice = isPractice(game);
  const forfeit = !off && game.result?.forfeit;
  const word = off
    ? undefined
    : forfeit
      ? "Forfeit"
      : state === "ended"
        ? "Played"
        : "Final";
  return {
    id: "tonight",
    paint: "steel",
    cover: (
      <GameFace game={game}>
        {word ? (
          <b className="stride-game-before__clock stride-game-before__clock--word">
            {word}
          </b>
        ) : (
          <SeamClock game={game} off />
        )}
      </GameFace>
    ),
    shut: gameLine(game, startOf(game, now)),
    opened: { name: dayLine(game, now) },
    children: (
      <div className="stride-game-before__tonight">
        {view.wrong}
        <Climb>
          {off
            ? `${state === "postponed" ? "Postponed" : "Cancelled"}. No ice that night.`
            : forfeit
              ? forfeitWords(game.result)
              : practice
                ? "Practice is over"
                : state === "ended"
                  ? "No score yet"
                  : "No score reported"}
        </Climb>
        <PlaceFacts who={false} />
        <Foot className="stride-game-before__foot">
          {forfeit ? <ToResults /> : <ToCalendar main />}
          <Actions>
            <DirectionsAction rink={data.rink} />
            <DetailsAction />
          </Actions>
        </Foot>
      </div>
    ),
  };
}

export function ToResults() {
  const { guild } = useWorkspace();
  return (
    <Link
      className={buttonClass({ variant: "primary", size: "big" })}
      to={playerPaths.schedule}
      search={clubSearch(guild, { view: "results" })}
    >
      <Trophy aria-hidden /> Results
    </Link>
  );
}

function subPart(
  view: GameView,
  ask: PlayerAsk,
  poster: RefObject<HTMLDivElement | null>,
  ended?: End,
  onEnd: (how: End) => void = () => undefined,
  left?: () => Promise<boolean>,
): Part {
  const { now } = view;
  const { game } = ask;
  const { startsAt, timeZone } = ask.game;
  const here = hereTimes(ask, startsAt, timeZone, !!ended);
  return {
    id: "sub",
    paint: "snow",
    cover: (
      <GameFace game={game}>
        <SeamClock game={game} />
      </GameFace>
    ),
    shut: gameLine(game, startOf(game, now)),
    opened: { name: dayLine(game, now), fact: untilLine(game.startsAt, now) },
    children: (
      <div className="stride-game-before__tonight stride-game-before__sub">
        {view.wrong}
        <div ref={poster}>
          <Poster
            lede={!ended && <AskLede ask={ask} now={now} timed />}
            lines={ended ? SUB_ENDED[ended] : ["Can you sub?"]}
          />
        </div>
        {!ended && ask.turnEnded && (
          <Climb>Your turn ended. The spot is still open.</Climb>
        )}
        <div
          className="stride-game-before__tonight-in"
          data-tour="player-position"
        >
          <Facts
            items={[
              { icon: Shield, text: subSeat(ask) },
              ...askedWho(ask),
              ...[here.deadline, here.puck].flatMap((text) =>
                text ? [{ icon: Globe, text }] : [],
              ),
            ]}
          />
          <PlaceFacts who={false} />
        </div>
        <Foot className="stride-game-before__foot">
          {ended ? (
            <ToCalendar main />
          ) : (
            <SubAnswer
              ask={ask}
              game={ask.game}
              now={now}
              onEnd={onEnd}
              left={left}
              joined={() =>
                poster.current && finish(poster.current, { kind: "sub" })
              }
            />
          )}
          <Actions>
            <DirectionsAction rink={view.data.rink} />
            {!ended && <DetailsAction />}
          </Actions>
        </Foot>
      </div>
    ),
  };
}
const closedPart = (view: GameView): Part => ({
  id: "sub",
  paint: "snow",
  shut: gameLine(view.data.game, startOf(view.data.game, view.now)),
  children: (
    <div className="stride-game-before__sub">
      <Poster lines={SUB_ENDED.closed} />
      <PlaceFacts who={false} />
      <Foot className="stride-game-before__foot">
        <ToCalendar main />
      </Foot>
    </div>
  ),
});

export function ToCalendar({ main = false }: { main?: boolean }) {
  const { guild } = useWorkspace();
  return (
    <Link
      className={
        main ? buttonClass({ variant: "primary", size: "big" }) : ACTION
      }
      to={playerPaths.schedule}
      search={clubSearch(guild)}
    >
      {main && <CalendarDays aria-hidden />} Calendar
    </Link>
  );
}

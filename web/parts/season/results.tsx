import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from "react";
import {
  Group,
  ListRow,
  move,
  Poster,
  RowList,
  useMotion,
} from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { UNOFFICIAL } from "../../../src/copy";
import { calendarDay } from "../../apps/calendar/dates";
import {
  marginsOf,
  READ_AT_ONCE,
  recordOf,
  runWords,
} from "../../apps/calendar/record";
import { waitsOf } from "../../apps/calendar/waits";
import { AheadList, AheadRow } from "../../apps/player/ahead-row";
import type { PlayerGameRow } from "../../apps/player/api";
import {
  calledOff,
  endedWords,
  gameLook,
  isAhead,
} from "../../apps/player/calendar-look";
import { crestOf } from "../../apps/player/next/parts";
import {
  isPractice,
  nameOf,
  opponentOf,
  teamPaint,
} from "../../apps/player/next/words";
import {
  dateShort,
  finalScore,
  myLineWords,
  NoShowBadge,
  opponentTeam,
} from "../../apps/player/shared";
import { useSeasonLinks } from "./links";

/** The season in one number, and every game of it as a bar on the red line. */
export function SeasonRecord({
  games,
  team,
}: {
  games: PlayerGameRow[];
  team: string;
}) {
  const record = recordOf(games);
  if (!record)
    return <Poster lede={team} lines={["No score", "yet"]} cap={0.2} />;
  const aside =
    games.length < READ_AT_ONCE
      ? runWords(games)
      : `Last ${READ_AT_ONCE} games`;
  return (
    <>
      <Poster
        lede={
          <>
            {team} {aside && <small>{aside}</small>}
          </>
        }
        lines={[record.digits.replaceAll("–", "\u200a–\u200a")]}
      />
      <Margins games={games} words={record.words} />
    </>
  );
}

function Margins({ games, words }: { games: PlayerGameRow[]; words: string }) {
  const { bars, above, below } = marginsOf(games);
  const { still } = useMotion();
  const root = useRef<HTMLDivElement>(null);
  const first = bars[0]?.game.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: other games grow again.
  useLayoutEffect(() => {
    if (still) return;
    root.current?.querySelectorAll<HTMLElement>("i").forEach((bar, index) => {
      move(
        bar,
        { scale: "1 1" },
        { from: { scale: "1 0" }, ms: 360, delay: 160 + index * 40 },
      );
    });
  }, [first, bars.length, still]);
  if (!bars.length) return null;
  return (
    <div
      ref={root}
      className="calendar-results__margins"
      role="img"
      aria-label={words}
      style={{ "--above": above, "--below": below } as CSSProperties}
    >
      {bars.map(({ game, margin }) => (
        <span
          key={game.id}
          data-lost={margin < 0 || undefined}
          style={{ "--goals": Math.abs(margin) } as CSSProperties}
        >
          <i
            {...paintProps(margin < 0 ? "black" : teamPaint(game.teamColor))}
          />
          {crestOf(game)}
        </span>
      ))}
    </div>
  );
}

export function ResultList({
  games,
  teams,
}: {
  games: PlayerGameRow[];
  /** Games of several teams stand here together. */
  teams: boolean;
}) {
  return (
    <RowList label="Results" cells={{ lead: true, fact: true }}>
      {games.map((game) => (
        <ResultRow key={game.id} game={game} teams={teams} />
      ))}
    </RowList>
  );
}

function ResultRow({ game, teams }: { game: PlayerGameRow; teams: boolean }) {
  const { Game } = useSeasonLinks();
  const off = calledOff(game);
  const { text, digits } = endedWords(game);
  const line = myLineWords(game.myLine);
  return (
    <ListRow
      className="calendar-results__row"
      data-off={off || undefined}
      data-lost={text === "Lost" || undefined}
      lead={
        <span
          className="calendar-results__tile"
          {...paintProps(
            off
              ? "steel"
              : teamPaint(
                  isPractice(game) ? game.teamColor : game.opponentColor,
                ),
          )}
        >
          {crestOf(game)}
        </span>
      }
      name={nameOf(game)}
      meta={
        <>
          <span>
            {dateShort(game.startsAt, game.timeZone)}
            {teams && !isPractice(game) && `, ${game.teamName}`}
          </span>
          {!off && game.mark && (
            <span>
              You <NoShowBadge />
            </span>
          )}
          {!off && !game.mark && line && (
            <span>You: {line[0]?.toLowerCase() + line.slice(1)}</span>
          )}
        </>
      }
      fact={
        off ? (
          <small>
            {game.state === "postponed" ? "Postponed" : "Cancelled"}
          </small>
        ) : (
          <>
            {digits ? finalScore(game) : <small>{text}</small>}
            {game.result?.unofficial && <small>{UNOFFICIAL}</small>}
          </>
        )
      }
      open={<Game origin="games" gameId={game.id} />}
    />
  );
}

/** Beside the results: the games that come next, each one press from its day. */
export function ComingGames({
  games,
  now,
  action,
  children,
}: {
  games: PlayerGameRow[];
  now: number;
  action: ReactNode;
  children?: ReactNode;
}) {
  const { Day } = useSeasonLinks();
  const coming = games
    .filter((game) => isAhead(game, now) && !isPractice(game))
    .slice(0, 5);
  return (
    <div className="calendar-results__pane">
      <Group
        name="Next"
        action={action}
        none={coming.length ? undefined : "No games"}
      >
        {coming.length > 0 && (
          <AheadList label="Next games">
            {coming.map((game) => {
              const look = gameLook(game, now);
              return (
                <AheadRow
                  key={game.id}
                  item={game.id}
                  now={now}
                  bar={waitsOf(look)}
                  startsAt={game.startsAt}
                  timeZone={game.timeZone}
                  title={`vs ${opponentOf(game)}`}
                  marker={opponentTeam(game)}
                  place={look.place}
                  line={look.off ?? look.states?.[0]?.text}
                  open={
                    <Day
                      game={game}
                      day={calendarDay(game.startsAt, game.timeZone)}
                    />
                  }
                />
              );
            })}
          </AheadList>
        )}
      </Group>
      {children}
    </div>
  );
}

/** The dark companion of a team's color. Several teams share none. */
export const teamField = (color?: string): Paint => {
  const paint = teamPaint(color);
  return typeof paint === "object" ? { ...paint, deep: true } : paint;
};

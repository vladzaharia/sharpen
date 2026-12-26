import { Temporal } from "@js-temporal/polyfill";

import { Facts, Poster } from "../../../packages/ui/src";
import type { Fact } from "../../../packages/ui/src/facts-row";
import { paintProps } from "../../../packages/ui/src/paint";
import { waitlistLine } from "../../../src/copy";
import { awayZone } from "../../../src/core/game-clock";
import { Crest } from "../../brand";
import { dutySign } from "../../duty-sign";
import { placeWords } from "../../rinks/short";
import { CalendarTime } from "../calendar/row";
import { Cone } from "../calendar/signs";
import { isUnderway, underway } from "../calendar/waits";
import type { PlayerGameRow } from "./api";
import { calledOff, inviteOver, isOver } from "./calendar-look";
import { GameAnswer } from "./game-answer";
import { GameDetailsLink, gamePlaceLink } from "./game-link";
import { dayWord, isPractice, nameOf, teamPaint } from "./next/words";
import {
  clock,
  dutyWords,
  GuestGame,
  knownDuty,
  opponentTeam,
  previousTime,
  useAnswerer,
} from "./shared";

/** The next game that is still on: it leads the games to come. */
export const leadOf = (games: PlayerGameRow[], now: number) =>
  games.find(
    (game) =>
      !calledOff(game) &&
      !isOver(game, now) &&
      !(game.guest && inviteOver(game.guest, now)),
  );

/** The matchup, as every list of games says it. */
export const versusOf = (game: PlayerGameRow) =>
  isPractice(game) ? nameOf(game) : `vs ${opponentTeam(game).name}`;

/** Where a game is, in its short form. It opens the rink where there is a guide. */
export function PlaceLine({ game }: { game: PlayerGameRow }) {
  const place = game.place || game.rink;
  if (!place) return null;
  const words = placeWords(place);
  return gamePlaceLink(game, words) ?? words;
}

/** The next game at poster size on the field of its team, the opponent's crest on their color
 * beside it. */
export function LeadGame({
  game,
  now,
  teams,
}: {
  game: PlayerGameRow;
  now: number;
  /** Whose game it is, where the reader has several teams. */
  teams: boolean;
}) {
  const answerer = useAnswerer(game);
  const on = isUnderway(game, now);
  const day = dayWord(game.startsAt, now, game.timeZone);
  const time = clock(game.startsAt, game.timeZone);
  const place = game.place || game.rink;
  const facts: Fact[] = [
    ...(on ? [{ sign: underway().sign, text: `Since ${time}` }] : []),
    ...(awayZone(game.startsAt, game.timeZone, Temporal.Now.timeZoneId())
      ? [
          {
            text: (
              <CalendarTime startsAt={game.startsAt} timeZone={game.timeZone} />
            ),
          },
        ]
      : []),
    ...(place ? [{ text: <PlaceLine game={game} /> }] : []),
    ...(teams ? [{ text: game.teamName }] : []),
    ...(game.previousStartsAt
      ? [{ text: `New time, was ${previousTime(game)}` }]
      : []),
    ...(game.waitlist && answerer.value !== "out"
      ? [{ text: waitlistLine(game.waitlist.place) }]
      : []),
    ...game.duties.map((duty) => ({
      sign: knownDuty(duty) ? dutySign(duty) : undefined,
      text: dutyWords(duty),
    })),
  ];
  return (
    <section
      className="player-lead"
      data-game={game.id}
      aria-label={`${versusOf(game)}, ${day}`}
    >
      <div className="player-lead__says">
        <Poster
          as="h2"
          lede={versusOf(game)}
          lines={on ? ["In", "progress"] : [day, time]}
        />
        <GameDetailsLink
          className="player-lead__open"
          origin="games"
          gameId={game.id}
        >
          <span className="sr-only">{versusOf(game)}</span>
        </GameDetailsLink>
      </div>
      <span
        className="player-lead__plate"
        aria-hidden
        {...paintProps(
          teamPaint(isPractice(game) ? game.teamColor : game.opponentColor),
        )}
      >
        {isPractice(game) ? (
          <Cone />
        ) : (
          <Crest team={opponentTeam(game)} size={220} decorative />
        )}
      </span>
      <div className="player-lead__on">
        <Facts items={facts} />
        {game.guest ? (
          <GuestGame row={game} />
        ) : (
          !on && (
            <GameAnswer
              row={game}
              now={now}
              answerer={answerer}
              label={`Your answer for ${versusOf(game)}, ${day}`}
            />
          )
        )}
      </div>
    </section>
  );
}

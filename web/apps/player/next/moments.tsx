import { Link } from "@tanstack/react-router";
import {
  CalendarDays,
  CalendarX,
  Map as MapIcon,
  Share2,
  Trophy,
} from "lucide-react";
import {
  Action,
  Actions,
  Button,
  Climb,
  Crest,
  Facts,
  Foot,
  Poster,
  ScoreEntry,
  Sweater,
} from "../../../../packages/ui/src";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { type Paint, paintProps } from "../../../../packages/ui/src/paint";
import { APP_NAMES } from "../../../../src/core/app-names";
import { sideOfRink } from "../../../rinks/browse";
import { placeWords } from "../../../rinks/short";
import { playerPaths } from "../../../routes";
import { SideLink } from "../../../shell/area";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import { untilWords } from "../../calendar/dates";
import { useSharePage } from "../../page-actions";
import type { PlayerGameRow } from "../api";
import { useDropOut } from "../drop-out";
import { finalMark, wonWords } from "../game/final";
import { GameDetailsLink } from "../game-link";
import type { GameJob } from "../jobs";
import {
  clock,
  clothOf,
  clubSearch,
  NoShowBadge,
  opponentTeam,
  ownTeam,
} from "../shared";
import { type Home, type JobOf, type Look, useHome } from "./context";
import { IceNear } from "./ice-near";
import { ComingUp, LastGame, MyLine, NightPane } from "./night";
import {
  ACTION,
  crestOf,
  Face,
  gameLine,
  inAction,
  LaterAction,
  myPaint,
  numberOf,
  placeFacts,
  spotFact,
} from "./parts";
import {
  dayInWords,
  dayWord,
  finalLine,
  finalWords,
  isPractice,
  opponentOf,
  rinkClock,
  scoreOf,
  teamPaint,
  timeParts,
} from "./words";

/* The puck has dropped. */

export const liveLook = ({ game }: GameJob, { data }: Home): Look => ({
  paint: "accent",
  shut: {
    sign: crestOf(game),
    name: "On the ice",
    fact: isPractice(game) ? "Practice" : `vs ${opponentOf(game)}`,
  },
  opened: gameLine(
    game,
    <Face at={game.startsAt} zone={game.timeZone} word="Started" />,
    data.teams,
  ),
});

export function LiveBody({ job }: { job: GameJob }) {
  const { me } = useHome();
  const { guild } = useWorkspace();
  const { game } = job;
  const leads = !!me?.teams.find(({ id }) => id === game.teamId)?.role;
  const big = buttonClass({ variant: "primary", size: "big", wide: true });
  return (
    <>
      <Poster lines={["On the", "ice"]} cap={0.22} />
      <Facts
        items={[
          ...placeFacts(job, {
            until: untilWords(game.startsAt, game.endsAt, game.timeZone),
          }),
          ...spotFact(game),
        ]}
      />
      <Foot className="stride-next__foot">
        {leads ? (
          <Link className={big} to="/apps/gameday" search={clubSearch(guild)}>
            {APP_NAMES.gameday}
          </Link>
        ) : (
          <GameDetailsLink className={big} origin="home" gameId={game.id}>
            {isPractice(game) ? "Practice" : "Game"}
          </GameDetailsLink>
        )}
        <Actions>
          {leads && (
            <GameDetailsLink className={ACTION} origin="home" gameId={game.id}>
              {inAction(
                <CalendarDays aria-hidden />,
                isPractice(game) ? "Practice" : "Game",
              )}
            </GameDetailsLink>
          )}
          <RinkAction game={game} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <NightPane job={job} />
    </>
  );
}
const RinkAction = ({ game }: { game: PlayerGameRow }) => {
  const side = sideOfRink(game.rink);
  return side ? (
    <SideLink className={ACTION} side={side}>
      {inAction(<MapIcon aria-hidden />, "Rink guide")}
    </SideLink>
  ) : null;
};

/* After the horn. */

/** The halves are the dark cloth of each team, so that they stand off the block under them. */
const deepOf = (paint: Paint): Paint =>
  typeof paint === "object" ? { ...paint, deep: true } : paint;

export const finalLook = ({ game }: GameJob, { now, me }: Home): Look => {
  const day = dayWord(game.startsAt, now, game.timeZone);
  return {
    paint: scoreOf(game) || game.result?.forfeit ? myPaint(game, me) : "steel",
    shut: { sign: crestOf(game), name: finalLine(game), fact: day },
    opened: gameLine(
      game,
      game.result?.unofficial ? (
        <span className="stride-next__stamp">{finalMark(game.result)}</span>
      ) : isPractice(game) ? (
        `Ended ${rinkClock(game.endsAt, game.timeZone)}`
      ) : scoreOf(game) ? (
        finalMark(game.result ?? {})
      ) : (
        day
      ),
    ),
  };
};

export function FinalBody({ job }: { job: GameJob }) {
  const { now, me } = useHome();
  const { guild } = useWorkspace();
  const { game } = job;
  const score = scoreOf(game);
  const { lede, lines, say } = finalWords(game, now);
  const mine = lines[0] === "Final" ? undefined : lines.join(", ");
  const mvp = game.guest ? null : game.result?.mvp;
  const best =
    !!mvp && !!me?.personId && game.result?.mvpPersonId === me.personId;
  const number = numberOf(game, me);
  const sharing = useSharePage(
    `${playerPaths.game.replace("$gameId", encodeURIComponent(game.id))}?${new URLSearchParams(Object.entries(clubSearch(guild)).filter(([, value]) => value) as [string, string][])}`,
  );
  return (
    <>
      {score && (
        <div className="stride-next__board">
          <ScoreEntry
            readOnly
            value={score}
            home={{ ...ownTeam(game), paint: deepOf(myPaint(game, me)) }}
            away={{
              ...opponentTeam(game),
              paint: deepOf(teamPaint(game.opponentColor)),
            }}
          />
        </div>
      )}
      <Poster
        lede={lede}
        lines={
          score
            ? [wonWords(ownTeam(game).name, opponentOf(game), score)]
            : lines
        }
        cap={score ? 0.105 : undefined}
        aside={
          score && number ? (
            <span className="stride-next__sweater">
              <Sweater
                side="back"
                number={number}
                name={me?.name}
                colors={clothOf(game.teamColor)}
              />
            </span>
          ) : undefined
        }
      />
      {(score ? best || mine : say) && (
        <div className="stride-next__say">
          <Climb>
            {score ? [best && "MVP", mine].filter(Boolean).join(", ") : say}
          </Climb>
        </div>
      )}
      {!score && !isPractice(game) && (
        <div
          className="stride-next__board stride-next__crests"
          aria-hidden="true"
        >
          <span {...paintProps(deepOf(myPaint(game, me)))} />
          <span {...paintProps(deepOf(teamPaint(game.opponentColor)))} />
          <Crest team={ownTeam(game)} size={104} decorative />
          <Crest team={opponentTeam(game)} size={104} decorative />
        </div>
      )}
      {game.mark && <NoShowBadge />}
      <Facts
        items={[
          ...(mvp && !best ? [{ icon: Trophy, text: `MVP ${mvp}` }] : []),
          ...(isPractice(game) ? placeFacts({ game }) : []),
        ]}
      />
      <Foot className="stride-next__foot">
        <GameDetailsLink
          guide
          className={buttonClass({
            variant: "primary",
            size: "big",
            wide: true,
          })}
          origin="home"
          gameId={game.id}
        >
          {inAction(
            crestOf(game),
            isPractice(game) ? "Open practice" : "Open recap",
          )}
        </GameDetailsLink>
        <Actions>
          {sharing && !isPractice(game) && (
            <Action sign={<Share2 aria-hidden />} onClick={sharing.share}>
              Share
            </Action>
          )}
          {!isPractice(game) && (
            <Link
              className={ACTION}
              to={playerPaths.games}
              search={clubSearch(guild, { segment: "results" })}
            >
              {inAction(<Trophy aria-hidden />, "Results")}
            </Link>
          )}
          <Link
            className={ACTION}
            to={playerPaths.schedule}
            search={clubSearch(guild)}
          >
            {inAction(<CalendarDays aria-hidden />, "Calendar")}
          </Link>
          <DetailsPlace />
        </Actions>
      </Foot>
      {sharing?.dialog}
      <NightPane job={job} />
    </>
  );
}

/* Two games too close to play both. */

export const clashLook = (
  { pair: [first, second] }: JobOf<"clash">,
  { now }: Home,
): Look => {
  const zone = first.timeZone;
  const day = dayWord(first.startsAt, now, zone);
  const other = second?.startsAt ?? first.clashWith?.startsAt;
  const sign = <CalendarX aria-hidden />;
  const times = [first.startsAt, ...(other ? [other] : [])]
    .sort((a, b) => a - b)
    .map((at) => timeParts(at, zone).time);
  return {
    paint: "accent",
    shut: {
      sign,
      name: `Two games ${dayInWords(first.startsAt, now, zone)}`,
      fact: times.join(" and "),
    },
    opened: { sign, name: "You’re in for both", fact: day },
  };
};

function PlainTime({ at, zone }: { at: number; zone: string }) {
  const { time, suffix } = timeParts(at, zone);
  return (
    <>
      {time} {suffix && <small>{suffix}</small>}
    </>
  );
}

export function ClashBody({ job, turn }: { job: JobOf<"clash">; turn: Turn }) {
  const {
    pair: [first, second],
  } = job;
  const {
    me,
    now,
    ahead,
    data: { hero },
  } = useHome();
  const { busy, noSignal, leave, dialog } = useDropOut();
  const zone = first.timeZone;
  const other = first.clashWith;
  // Each game carries the words for leaving the other one.
  const sides = [
    ...(other
      ? [{ id: other.id, name: other.name, at: other.startsAt, out: other.out }]
      : []),
    ...(second?.clashWith
      ? [
          {
            id: second.clashWith.id,
            name: second.clashWith.name,
            at: second.clashWith.startsAt,
            out: second.clashWith.out,
          },
        ]
      : []),
  ].sort((a, b) => a.at - b.at);
  const rows = [first, ...(second ? [second] : [])];
  const teams = !!second && second.teamId !== first.teamId;
  return (
    <>
      <Poster lines={["Two games"]} cap={0.115} />
      <ul className="stride-next__both">
        {rows.map((game, index) => (
          <li
            key={game.id}
            {...paintProps(
              // Two teams stand apart by their own colors.
              index && !teams ? deepOf(myPaint(game, me)) : myPaint(game, me),
            )}
          >
            <Crest team={ownTeam(game)} size={44} decorative />
            <GameDetailsLink origin="home" gameId={game.id}>
              <b>
                {isPractice(game)
                  ? `${game.teamName} practice`
                  : teams
                    ? game.teamName
                    : `vs ${opponentOf(game)}`}
              </b>
              {/* Two teams are told apart by name, so the other side stands below. */}
              {teams && !isPractice(game) && (
                <small>vs {opponentOf(game)}</small>
              )}
              {game.place && (
                <small>{placeWords(game.rink ?? game.place)}</small>
              )}
            </GameDetailsLink>
            <span>
              <PlainTime at={game.startsAt} zone={zone} />
            </span>
          </li>
        ))}
        {!second && other && (
          <li {...paintProps("steel")}>
            <CalendarX aria-hidden />
            <GameDetailsLink origin="home" gameId={other.id}>
              <b>{other.name}</b>
            </GameDetailsLink>
            <span>
              <PlainTime at={other.startsAt} zone={zone} />
            </span>
          </li>
        )}
      </ul>
      <Foot className="stride-next__foot">
        <div className="stride-next__leave">
          {sides.map((side, index) => (
            <Button
              key={side.id}
              variant={index ? undefined : "primary"}
              size="big"
              blocked={noSignal}
              disabled={busy}
              onClick={() =>
                void leave({
                  id: side.id,
                  name: side.name,
                  note: `Your spot opens up, ${clock(side.at, zone)}.`,
                })
              }
            >
              {side.out}
            </Button>
          ))}
        </div>
        <Actions>
          <LaterAction {...turn} />
          <DetailsPlace />
        </Actions>
      </Foot>
      <Touches
        of={job.id}
        title={dayWord(first.startsAt, now, zone)}
        paint="accent"
      >
        {hero && <MyLine hero={hero} />}
        <ComingUp rows={ahead} />
        <IceNear />
        <LastGame />
      </Touches>
      {dialog}
    </>
  );
}

import { Link } from "@tanstack/react-router";
import {
  CalendarDays,
  CalendarX,
  Clock3,
  Map as MapIcon,
  Trophy,
} from "lucide-react";
import { useState } from "react";
import {
  Actions,
  Button,
  Climb,
  ConfirmDialog,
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
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { playerPaths } from "../../../routes";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { useWorkspace } from "../../../workspace";
import type { PlayerGameRow } from "../api";
import { GameDetailsLink } from "../game-link";
import type { GameJob } from "../jobs";
import {
  clock,
  NoShowBadge,
  opponentTeam,
  ownTeam,
  playerSearch,
  useWrite,
} from "../shared";
import { type Home, type JobOf, type Look, useHome } from "./context";
import { ComingUp, LastGame, MyLine, NightPane } from "./night";
import {
  ACTION,
  crestOf,
  gameLine,
  inAction,
  kitOf,
  LaterAction,
  myPaint,
  numberOf,
  placeFacts,
  spotFact,
} from "./parts";
import { useNeedsSignal } from "./signal";
import {
  dayInWords,
  dayWord,
  finalLine,
  finalWords,
  isPractice,
  opponentOf,
  scoreOf,
  teamPaint,
  timeParts,
} from "./words";

/* The puck has dropped. */

export const liveLook = ({ game }: GameJob): Look => ({
  paint: "accent",
  shut: {
    sign: crestOf(game),
    name: "On the ice",
    fact: isPractice(game) ? "Practice" : `vs ${opponentOf(game)}`,
  },
  opened: gameLine(
    game,
    `Started ${timeParts(game.startsAt, game.timeZone).time}`,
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
          ...spotFact(game),
          ...placeFacts(job),
          { icon: Clock3, text: `Ends ${clock(game.endsAt, game.timeZone)}` },
        ]}
      />
      <Foot className="stride-next__foot">
        {leads ? (
          <Link className={big} to="/apps/gameday" search={playerSearch(guild)}>
            {APP_NAMES.gameday}
          </Link>
        ) : (
          <GameDetailsLink className={big} origin="home" gameId={game.id}>
            Open game
          </GameDetailsLink>
        )}
        <Actions>
          {leads && (
            <GameDetailsLink className={ACTION} origin="home" gameId={game.id}>
              {inAction(<CalendarDays aria-hidden />, "Open game")}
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
const RinkAction = ({ game }: { game: PlayerGameRow }) =>
  rinkGuideFor(game.rink) ? (
    <GameDetailsLink className={ACTION} origin="home" gameId={game.id} venue>
      {inAction(<MapIcon aria-hidden />, "Rink guide")}
    </GameDetailsLink>
  ) : null;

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
        <span className="stride-next__stamp">Unofficial</span>
      ) : isPractice(game) ? (
        `Ended ${timeParts(game.endsAt, game.timeZone).time}`
      ) : scoreOf(game) ? (
        "Final"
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
  const mvp = game.guest ? null : game.result?.mvp;
  const best = !!mvp && mvp === me?.name;
  const number = numberOf(game, me);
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
        lines={best ? ["MVP"] : lines}
        cap={score ? 0.105 : undefined}
        aside={
          score && number ? (
            <span className="stride-next__sweater">
              <Sweater
                side="back"
                number={number}
                name={me?.name}
                colors={kitOf(game, me)}
              />
            </span>
          ) : undefined
        }
      />
      {(best ? lines[0] !== "Final" : say) && (
        <div className="stride-next__say">
          <Climb>{best ? lines.join(", ") : say}</Climb>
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
          {isPractice(game) ? "Practice details" : "Game details"}
        </GameDetailsLink>
        <Actions>
          {!isPractice(game) && (
            <Link
              className={ACTION}
              to={playerPaths.games}
              search={(current) => ({
                ...playerSearch(guild)(current),
                segment: "results",
              })}
            >
              {inAction(<Trophy aria-hidden />, "Results")}
            </Link>
          )}
          <Link
            className={ACTION}
            to={playerPaths.schedule}
            search={playerSearch(guild)}
          >
            {inAction(<CalendarDays aria-hidden />, "Calendar")}
          </Link>
          <DetailsPlace />
        </Actions>
      </Foot>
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

type Side = { id: string; name: string; at: number; out: string };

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
  const { busy, write } = useWrite();
  const [leaving, setLeaving] = useState<Side | null>(null);
  const noSignal = useNeedsSignal("Your answer needs a signal");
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
              index ? deepOf(myPaint(game, me)) : myPaint(game, me),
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
              {game.place && <small>{game.place}</small>}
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
              disabled={busy !== null}
              onClick={() => setLeaving(side)}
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
        <LastGame />
      </Touches>
      {leaving && (
        <ConfirmDialog
          title={`Drop out of ${leaving.name}?`}
          confirm="I’m out"
          cancel="Stay in"
          onClose={() => setLeaving(null)}
          onConfirm={async () => {
            const { id, name } = leaving;
            setLeaving(null);
            const said = await write("out-other", "answer", {
              gameId: id,
              status: "out",
              confirmed: true,
            });
            if (said.ok) said.notify(`Out of ${name}.`);
          }}
        >
          <p>Your spot opens up, {clock(leaving.at, zone)}.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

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
  Badge,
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
import { paintProps } from "../../../../packages/ui/src/paint";
import { APP_NAMES } from "../../../../src/core/app-names";
import { rinkGuideFor } from "../../../../src/core/rink-guides";
import { playerPaths } from "../../../routes";
import type { Turn } from "../../../shell/next";
import { DetailsPlace } from "../../../shell/place";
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
import { NightPane } from "./night";
import {
  ACTION,
  crestOf,
  Face,
  gameLine,
  inAction,
  LaterAction,
  placeFacts,
  spotFact,
} from "./parts";
import { useNeedsSignal } from "./signal";
import {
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
      <Poster lines={["On the", "ice"]} />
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

export const finalLook = ({ game }: GameJob, { now }: Home): Look => {
  const day = dayWord(game.startsAt, now, game.timeZone);
  return {
    paint:
      scoreOf(game) || isPractice(game) ? teamPaint(game.teamColor) : "steel",
    shut: { sign: crestOf(game), name: finalLine(game), fact: day },
    opened: gameLine(
      game,
      game.result?.unofficial ? <Badge tone="warning">Unofficial</Badge> : day,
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
  const number =
    me?.teams.find(({ id }) => id === game.teamId)?.numeral || me?.numeral;
  return (
    <>
      {score && (
        <div className="stride-next__board">
          <ScoreEntry
            readOnly
            value={score}
            home={{ ...ownTeam(game), paint: teamPaint(game.teamColor) }}
            away={{
              ...opponentTeam(game),
              paint: teamPaint(game.opponentColor),
            }}
          />
        </div>
      )}
      <Poster
        lede={lede}
        lines={lines}
        cap={score ? 0.12 : undefined}
        aside={
          score && number ? (
            <span className="stride-next__sweater">
              <Sweater side="back" number={number} name={me?.name} />
            </span>
          ) : undefined
        }
      />
      {say && <Climb>{say}</Climb>}
      {game.mark && <NoShowBadge />}
      <Facts
        items={[
          ...(mvp ? [{ icon: Trophy, text: `MVP ${mvp}` }] : []),
          ...placeFacts({ game }),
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
    paint: "snow",
    shut: { sign, name: "Two games too close", fact: times.join(" and ") },
    opened: { sign, name: "You're in for both", fact: day },
  };
};

type Side = { id: string; name: string; at: number; out: string };

export function ClashBody({ job, turn }: { job: JobOf<"clash">; turn: Turn }) {
  const {
    pair: [first, second],
  } = job;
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
  return (
    <>
      <Poster lines={["Two games"]} cap={0.14} />
      <ul className="stride-next__both">
        {rows.map((game) => (
          <li key={game.id} {...paintProps(teamPaint(game.teamColor))}>
            <Crest team={ownTeam(game)} size={44} decorative />
            <GameDetailsLink origin="home" gameId={game.id}>
              <b>
                {isPractice(game)
                  ? `${game.teamName} practice`
                  : `vs ${opponentOf(game)}`}
              </b>
              {game.place && <small>{game.place}</small>}
            </GameDetailsLink>
            <span>
              <Face at={game.startsAt} zone={zone} />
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
              <Face at={other.startsAt} zone={zone} />
            </span>
          </li>
        )}
      </ul>
      <Foot className="stride-next__foot">
        <div className="stride-next__leave">
          {sides.map((side) => (
            <Button
              key={side.id}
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
        </Actions>
      </Foot>
      {leaving && (
        <ConfirmDialog
          title={`Drop out of ${leaving.name}?`}
          confirm="I'm out"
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
            if (said.ok) said.notify(`Out of ${name}`);
          }}
        >
          <p>Your spot opens up, {clock(leaving.at, zone)}.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

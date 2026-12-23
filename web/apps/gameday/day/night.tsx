import { lazy, type ReactNode, Suspense, useMemo, useState } from "react";
import { findWho } from "../../../../src/copy";
import { useLayer } from "../../../shell/layers";
import { Task } from "../../../shell/side";
import { Pending } from "../../../ui";
import { useReturn, useWaited } from "../../player/next/opening";
import { useGameAlerts } from "../alerts";
import { type AnnouncementChange, waitingForGame } from "../announcement-queue";
import { useRollRows } from "../attendance";
import { paintOf } from "../bench";
import { FillSlot } from "../board/slot";
import type { Home } from "../data";
import { DockStatus } from "../dock";
import { useDuties } from "../duties";
import type { ScreenProps } from "../frame";
import { useGameActions } from "../game-actions";
import { Composer } from "../game-announcements";
import { GameNoticeFor } from "../game-extras";
import { type DayGame, rallyJobs } from "../jobs";
import { effectiveAnswers, effectiveLineup, moveOp } from "../lineup-model";
import { PlayerSheet } from "../player-sheet";
import { useRallyQueues } from "../queues";
import { ConflictReview } from "../review";
import type { GameStep } from "../steps";
import { useGamePlace } from "../tactics";
import { useToldJobs } from "../tells";
import { useGoalieAsk } from "./ask";
import { useCues } from "./brief-look";
import { type Day, DayProvider, type Night } from "./context";
import { DutyTask } from "./duty-task";
import { useRollTour } from "./roll";
import { RallyNext } from "./stage";

const FindSubPanel = lazy(() =>
  import("../views/find-sub").then((module) => ({
    default: module.FindSubPanel,
  })),
);

/** The day of a game: what is known of it, what comes first, and each layer once. */
export function GameNight({
  home,
  game,
  props,
  step,
}: {
  home: Home;
  game: DayGame;
  props: ScreenProps;
  step: GameStep;
}) {
  const { guild, online, ops, time } = props;
  const now = Math.floor(time.nowMs / 1000);
  const finding = useLayer("find-goalie");
  useRollTour(props);
  const [message, setMessage] = useState<AnnouncementChange>();
  const {
    announcements: { drafts, offline },
  } = useRallyQueues();
  /** A change that waited for a signal and met a newer one. */
  const review = drafts.records.find(({ payload }) =>
    waitingForGame(payload, game.teamId, game.id),
  );
  const change = message ?? review?.payload;
  const [duty, setDuty] = useState<string>();
  const [reviewing, setReviewing] = useState(false);
  const acts = useGameActions(props);
  // The page shows no lineup to answer on, so the bell counts what waits there too.
  const alerts = useGameAlerts({
    ...props,
    step: "roll",
    findGoalie: finding.show,
  });
  const ask = useGoalieAsk(game, time.beforeStart);
  const duties = useDuties({
    guild,
    team: game.teamId,
    gameId: game.id,
    people: game.people,
  });
  const rows = useRollRows(props);
  const here = rows.ids.filter((id) => rows.statusOf(id) === "here").length;
  const roll = {
    here,
    total: rows.ids.length,
    missing: rows.missing.length,
  };
  const answers = useMemo(() => effectiveAnswers(game, ops), [game, ops]);
  const replied = useMemo(
    () =>
      new Set(
        [...answers].flatMap(([id, { status }]) =>
          status === "in" || status === "out" ? [id] : [],
        ),
      ),
    [answers],
  );
  const plus = home.team.hone === "plus";
  const cues = useCues(game, plus);
  // Duties and cues are waited for, and what was drawn without them stays without them until
  // the person comes back.
  const late = useWaited(true);
  const dutiesDue =
    duties.duties === undefined &&
    !duties.read.isError &&
    duties.read.fetchStatus !== "paused";
  const [drawn, setDrawn] = useState<{ duties: boolean; cues: boolean }>();
  if (!drawn && (late || (!dutiesDue && cues !== undefined)))
    setDrawn({
      duties: duties.duties !== undefined,
      cues: cues !== undefined,
    });
  useReturn(setDrawn);
  const jobs =
    drawn &&
    rallyJobs({
      now,
      step,
      today: game,
      upcoming: home.upcoming,
      played: home.played,
      minDressed: home.team.minDressed,
      duties: drawn.duties ? duties.duties : undefined,
      cues: drawn.cues ? cues : undefined,
      roll,
      replied,
    });
  useToldJobs(game.teamId, jobs, { game: game.id, ...roll });
  const night: Night = {
    props,
    game,
    roll,
    duties,
    ask,
    acts,
    findGoalie: finding.show,
    announce: setMessage,
    give: setDuty,
    mark: (person, status) =>
      void props.send({
        action: "availability-for",
        gameId: game.id,
        personId: person,
        status,
        expectedVersion: answers.get(person)?.version ?? null,
      }),
  };
  const day: Day = {
    home,
    guild,
    online,
    now,
    zone: home.timeZone,
    plus,
    night,
  };
  return (
    <DayProvider value={day}>
      {/* The shell says there is no signal; this says what of the game is not saved. */}
      <div className="rally-day__save">
        {(props.ops.length > 0 || props.conflicts.length > 0) && (
          <DockStatus
            home
            sync={{ ...props, onReview: () => setReviewing(true) }}
          />
        )}
        <GameNoticeFor props={props} />
      </div>
      <RallyNext jobs={jobs} />
      {reviewing && props.conflicts.length > 0 && (
        <ConflictReview
          game={props.game}
          conflicts={props.conflicts}
          resolve={props.resolve}
          onClose={() => setReviewing(false)}
        />
      )}
      {finding.open && (
        <Suspense
          fallback={
            <Task
              title={findWho("goalie", null)}
              paint="trouble"
              onClose={finding.close}
            >
              <Pending />
            </Task>
          }
        >
          <FindSubPanel
            onClose={finding.close}
            guild={guild}
            team={game.teamId}
            gameId={game.id}
            lineupEnabled={game.lineupEnabled}
            startsAt={game.startsAt}
            serverClock={game.serverClock}
            kind="goalie"
            position={null}
          />
        </Suspense>
      )}
      {change && (
        <Composer
          key={message ? "editing" : review?.opId}
          game={game}
          now={now}
          change={change}
          onRemove={() => {
            if (change.action !== "announcement-edit") return;
            if (!message && review)
              void drafts.remove(offline.store, review.opId);
            const { gameId, team, audience, announcementId, expectedVersion } =
              change;
            setMessage({
              gameId,
              team,
              audience,
              announcementId,
              expectedVersion,
              action: "announcement-remove",
            });
          }}
          onClose={() => {
            if (!message && review)
              void drafts.remove(offline.store, review.opId);
            setMessage(undefined);
          }}
        />
      )}
      <DutyTask duty={duty} onClose={() => setDuty(undefined)} />
      {alerts.sheet}
      <PlaceLayer props={props} />
      {acts.layers}
    </DayProvider>
  );
}

/** A player of the lineup, or a place that nobody has, by the address. */
function PlaceLayer({ props }: { props: ScreenProps }): ReactNode {
  const { game, ops, send, online, time } = props;
  const { player, fill, close } = useGamePlace();
  if (!player && !fill) return null;
  const lineup = effectiveLineup(game, ops).groups;
  const row = lineup
    .flatMap((group) => group.rows)
    .find((one) =>
      player ? one.personId === player : one.slot === fill && !one.personId,
    );
  if (!row) return null;
  const answers = effectiveAnswers(game, ops);
  const people = new Map(game.people.map((person) => [person.id, person]));
  const person = row.personId ? people.get(row.personId) : undefined;
  const move = (from: string, to: string) => {
    if (time.lineupOpen) void send(moveOp(game, from, to));
    close();
  };
  if (person)
    return (
      <PlayerSheet
        game={game}
        ops={ops}
        lineup={lineup}
        people={people}
        answers={answers}
        person={person}
        paint={paintOf(props)}
        slot={row.slot}
        frozen={!time.lineupOpen}
        send={send}
        online={online}
        onAnswer={(status) =>
          void send({
            action: "availability-for",
            gameId: game.id,
            personId: person.id,
            status,
            expectedVersion: answers.get(person.id)?.version ?? null,
          })
        }
        onMove={move}
        onClose={close}
      />
    );
  return time.beforeStart ? (
    <FillSlot
      game={game}
      people={people}
      lineup={lineup}
      fill={row.slot}
      move={time.lineupOpen ? move : undefined}
      onClose={close}
    />
  ) : null;
}

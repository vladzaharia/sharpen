import {
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useState,
} from "react";
import { Button, Foot } from "../../../../packages/ui/src";
import { DUTY_UNSKIP, findWho } from "../../../../src/copy";
import { useLayer } from "../../../shell/layers";
import { Task } from "../../../shell/side";
import { clock } from "../../../team/format";
import { Pending } from "../../../ui";
import { TRAINING_WAIT_BUSY_MS } from "../../player/next/opening";
import { useGameAlerts } from "../alerts";
import { type AnnouncementChange, waitingForGame } from "../announcement-queue";
import { useRollRows } from "../attendance";
import type { Home } from "../data";
import { DockStatus } from "../dock";
import { dutyName, useDuties } from "../duties";
import type { ScreenProps } from "../frame";
import { useGameActions } from "../game-actions";
import { Composer } from "../game-announcements";
import { GameNoticeFor } from "../game-extras";
import { type DayGame, rallyJobs } from "../jobs";
import { FillSlot, PlayerSheet } from "../lineup";
import { effectiveAnswers, effectiveLineup, moveOp } from "../lineup-model";
import { useRallyQueues } from "../queues";
import { ConflictReview } from "../review";
import type { GameStep } from "../steps";
import { useGamePlace } from "../tactics";
import { useToldJobs } from "../tells";
import { useGoalieAsk } from "./ask";
import { useCues } from "./brief-look";
import { DutyBoard } from "./chase";
import { type Day, DayProvider, type Night } from "./context";
import { ourPaint } from "./parts";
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
  const alerts = useGameAlerts({ ...props, step: "roll" });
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
  // Duties and cues are waited for, and what was drawn without them stays without them.
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(setLate, TRAINING_WAIT_BUSY_MS, true);
    return () => clearTimeout(timer);
  }, []);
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
  const held = duties.duties?.find((one) => one.duty === duty);
  return (
    <DayProvider value={day}>
      {/* The shell says there is no signal; this says what of the game is not saved. */}
      {(props.ops.length > 0 || props.conflicts.length > 0) && (
        <div className="rally-day__save">
          <DockStatus
            home
            sync={{ ...props, onReview: () => setReviewing(true) }}
          />
        </div>
      )}
      <GameNoticeFor props={props} />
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
      {held && (
        <Task
          title={dutyName(held.duty)}
          paint={ourPaint(home)}
          fact={clock(game.startsAt, home.timeZone)}
          onClose={() => setDuty(undefined)}
          footer={
            <Foot>
              {held.skipped ? (
                <Button
                  disabled={
                    held.pending || !held.mayEdit || now >= game.startsAt
                  }
                  onClick={() => void duties.skip(held, false)}
                >
                  {DUTY_UNSKIP}
                </Button>
              ) : (
                <Button
                  disabled={
                    !held.holder || !held.mayEdit || now >= game.startsAt
                  }
                  onClick={() => void duties.send(held, null)}
                >
                  Clear
                </Button>
              )}
            </Foot>
          }
        >
          <DutyBoard duty={held.duty} big />
        </Task>
      )}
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

import { Link, useSearch } from "@tanstack/react-router";
import {
  ArrowRight,
  Calendar,
  ClipboardList,
  Dumbbell,
  Eye,
  History,
  LayoutGrid,
  ListChecks,
  Pencil,
  Play,
  Share2,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import type { BlockProps, PlanPart } from "../../../../packages/ui/src";
import {
  Action,
  Actions,
  Button,
  ConfirmDialog,
  Facts,
  Foot,
  ListRow,
  PlanBar,
  Poster,
  RowList,
  ToScale,
} from "../../../../packages/ui/src";
import { START_SESSION } from "../../../../src/copy";
import { dayLabel } from "../../../../src/core/game-clock";
import { reviewHistory } from "../../../../src/team/coaching/review-summary";
import {
  scrimmageKey,
  sessionJersey,
} from "../../../../src/team/coaching/scrimmage-types";
import { draftSummary } from "../../../../src/team/smartmatch/reasons";
import { plannedMinutes } from "../../../../src/training/away/generate";
import { activeSheet, routine } from "../../../../src/training/away/session";
import {
  type ActiveWorkout,
  type Movement,
  measure,
  movementFor,
  nextSet,
  type Workout,
} from "../../../../src/training/away/workout";
import { groupLabel } from "../../../../src/training/practice";
import { quickSessions } from "../../../../src/training/sessions";
import { summaries } from "../../../../src/training/summary";
import { playerPaths } from "../../../routes";
import { plural } from "../../../team/format";
import { scopedSearch } from "../../../workspace";
import { clock, gameHead, when } from "../data";
import { DraftSheet } from "../draft";
import type { HomeProps } from "../hub";
import { canSave, draftOf } from "../practice/session";
import { ReviewMatch } from "../scrimmages/match";
import { scoring } from "../scrimmages/score";
import { type choices, suggestedSessions } from "../training-choice";

type Selection = ReturnType<typeof choices>;
type Built = Omit<BlockProps, "id">;

const Row = ({
  name,
  meta,
  lead,
  onOpen,
}: {
  name: ReactNode;
  meta?: ReactNode;
  lead?: ReactNode;
  onOpen(): void;
}) => (
  <ListRow
    name={name}
    meta={meta}
    lead={lead}
    open={<button type="button" onClick={onOpen} />}
  />
);

export function prepBlock({ data, staff, go }: HomeProps): Built | undefined {
  const { next } = data;
  if (!next) return;
  const line = {
    sign: <ClipboardList />,
    name: `${dayLabel(next.startsAt, data.now)}, ${next.title}`,
    fact: staff ? "Opponent brief" : "Game prep",
  };
  return {
    paint: "snow",
    shut: line,
    opened: line,
    children: (
      <>
        <div className="hone-home__say">
          <Poster lines={["Prepare for", next.title]} cap={0.115} as="p" />
        </div>
        <Facts
          items={[
            { text: when(next.startsAt, Date.now() / 1000), icon: Calendar },
            ...(!staff && next.spot ? [{ text: next.spot, icon: Users }] : []),
          ]}
        />
        <div className="hone-home__duo">
          <Button variant="primary" size="big" onClick={() => go("prep")}>
            {staff ? "Opponent brief" : "Game prep"} <ArrowRight aria-hidden />
          </Button>
        </div>
      </>
    ),
  };
}

export function planParts(drills: readonly number[]): PlanPart[] {
  return drills.flatMap((i) => {
    const drill = summaries[i];
    return drill ? [{ minutes: drill.minutes, name: drill.title }] : [];
  });
}

export function planBlock({
  data,
  staff,
  go,
  busy,
}: HomeProps): Built | undefined {
  const { plan } = data.practice;
  if (!plan?.drills.length) return;
  const parts = planParts(plan.drills);
  const line = {
    sign: <ListChecks />,
    name: staff ? "Group plan" : "My plan",
    fact: `${plan.minutes} min`,
  };
  const ready = canSave(draftOf(plan));
  return {
    paint: "steel",
    shut: line,
    opened: line,
    children: (
      <>
        <div className="hone-home__say">
          <Poster lines={[`${plan.minutes} min`]} cap={0.2} as="p" />
        </div>
        <PlanBar label="The time of each drill" parts={parts} />
        <ToScale label={staff ? "Group plan" : "My plan"} parts={parts} />
        <div className="hone-home__duo">
          <Button
            variant="primary"
            size="big"
            disabled={busy || !ready}
            onClick={() => go("skate")}
          >
            <Play aria-hidden /> {START_SESSION}
          </Button>
        </div>
        <Foot>
          <Actions>
            <Action sign={<Pencil />} onClick={() => go("plan")}>
              Edit plan
            </Action>
            <Action sign={<LayoutGrid />} onClick={() => go("sessions")}>
              Sessions
            </Action>
            {data.practice.shared.length > 0 && (
              <Action sign={<Share2 />} onClick={() => go("shared")}>
                Shared plans
              </Action>
            )}
            {!staff && (
              <Action sign={<History />} onClick={() => go("log")}>
                Log
              </Action>
            )}
          </Actions>
        </Foot>
      </>
    ),
  };
}

export function sessionsBlock(
  { data, staff, go }: HomeProps,
  selection: Selection,
): Built {
  const { shared, log } = data.practice;
  const line = {
    sign: <LayoutGrid />,
    name: "Sessions",
    fact: String(quickSessions.length),
  };
  return {
    paint: "steel",
    shut: line,
    opened: line,
    children: (
      <>
        <RowList label="Sessions" cells={{ last: true }}>
          {suggestedSessions(data, staff, selection).map(({ i, item }) => (
            <Row
              key={i}
              name={item.title}
              meta={`${item.setup.minutes} min, ${groupLabel(item.setup.people, item.setup.goalie)}, ${plural(item.drills.length, "drill")}`}
              onOpen={() => go("sessions", String(i))}
            />
          ))}
          {shared.length > 0 && (
            <Row
              name="Shared plans"
              meta={plural(shared.length, "plan")}
              onOpen={() => go("shared")}
            />
          )}
          {!staff && log[0] && (
            <Row
              name="Training log"
              meta={`${when(log[0].at, Date.now() / 1000)}, ${log[0].minutes} min`}
              onOpen={() => go("log")}
            />
          )}
        </RowList>
        <div className="hone-home__duo">
          <Button size="big" onClick={() => go("sessions")}>
            View all {quickSessions.length} <ArrowRight aria-hidden />
          </Button>
        </div>
      </>
    ),
  };
}

export function scrimmageBlock({
  data,
  staff,
  go,
}: HomeProps): Built | undefined {
  const sessions = data.scrimmages?.sessions;
  if (!sessions?.length) return;
  const mine = staff
    ? []
    : sessions.flatMap((session) => {
        const skater = session.skaters.find(
          (s) => s.number === session.myNumber,
        );
        return skater ? [{ session, skater }] : [];
      });
  const visible = mine.length ? mine.map(({ session }) => session) : sessions;
  const seconds = mine.reduce((n, { skater }) => n + skater.seconds, 0);
  const shifts = mine.reduce((n, { skater }) => n + skater.shifts, 0);
  const reviews = staff ? undefined : reviewHistory(data, false);
  const line = {
    sign: <Users />,
    name: "Scrimmages",
    fact: String(sessions.length),
  };
  return {
    paint: "black",
    shut: line,
    opened: line,
    children: (
      <>
        {shifts > 0 && (
          <>
            <div className="hone-home__say">
              <Poster lines={[`${clock(seconds)} on ice`]} cap={0.115} as="p" />
            </div>
            <Facts
              items={[
                { text: plural(mine.length, "scrimmage") },
                { text: plural(shifts, "shift") },
                { text: `${clock(Math.round(seconds / shifts))} a shift` },
              ]}
            />
          </>
        )}
        {!staff && data.scrimmages?.reviewRoster && (
          <ReviewMatch guild={data.guildId} />
        )}
        <RowList
          label={mine.length ? "My scrimmages" : "Recent scrimmages"}
          cells={{ lead: true, last: true }}
        >
          {visible.slice(0, 3).map((s) => {
            const me = !staff && s.skaters.find((p) => p.number === s.myNumber);
            const review =
              me && reviews?.find((r) => r.gameId === scrimmageKey(s.date));
            return (
              <Row
                key={s.date}
                lead={<strong>{scoring(s).score}</strong>}
                name={gameHead(when(s.startsAt, Date.now() / 1000), s.opponent)}
                meta={
                  me
                    ? `${sessionJersey(s, me.number)}, ${clock(me.seconds)} on ice, ${plural(me.shifts, "shift")}`
                    : `${clock(s.endsAt - s.startsAt)} of play, ${plural(s.skaters.length, "skater")}`
                }
                onOpen={() =>
                  review
                    ? go("review", review.gameId)
                    : go("scrimmages", s.date)
                }
              />
            );
          })}
        </RowList>
        <div className="hone-home__duo">
          <Button size="big" onClick={() => go("scrimmages")}>
            View all {sessions.length} <ArrowRight aria-hidden />
          </Button>
        </div>
      </>
    ),
  };
}

export function gamesBlock(props: HomeProps): Built | undefined {
  const { next, last } = props.data;
  const game = next ?? last;
  if (!game) return;
  const line = {
    sign: <Trophy />,
    name: "Games",
    fact: `${when(game.startsAt, Date.now() / 1000)}, ${game.title}`,
  };
  return {
    paint: "snow",
    shut: line,
    opened: line,
    children: <Games {...props} />,
  };
}

function Games({ data, staff }: HomeProps) {
  const { next, last, draft } = data;
  const [opened, setOpened] = useState<string>();
  const review =
    staff && data.hone && next && draft
      ? JSON.stringify([next.id, draft.revision, draft.evidenceVersion])
      : undefined;
  const scope = useSearch({ strict: false });
  const params = scopedSearch(scope, data.guildId, { team: data.team });
  const calendar = (
    <>
      <Calendar aria-hidden /> Calendar
    </>
  );
  return (
    <>
      <RowList label="Games" cells={{ last: true }}>
        {review && draft && (
          <ListRow
            name="Why these lines"
            meta={draftSummary(draft)}
            open={
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setOpened(review)}
              />
            }
          />
        )}
        {[next, last].map((g) =>
          g ? (
            <ListRow
              key={g.id}
              item={g.id}
              name={
                g === last
                  ? "Game report"
                  : (!staff && g.spot) || "Game details"
              }
              meta={`${when(g.startsAt, Date.now() / 1000)}, ${g.title}`}
              open={
                staff ? (
                  <Link
                    to="/apps/gameday/$gameId"
                    params={{ gameId: g.id }}
                    search={params}
                  />
                ) : (
                  <Link
                    to={playerPaths.game}
                    params={{ gameId: g.id }}
                    search={params}
                  />
                )
              }
            />
          ) : null,
        )}
      </RowList>
      <div className="hone-home__duo">
        {staff ? (
          <Link
            className="button button--secondary button--big"
            to="/apps/gameday/team/$view"
            params={{ view: "calendar" }}
            search={params}
          >
            {calendar}
          </Link>
        ) : (
          <Link
            className="button button--secondary button--big"
            to={playerPaths.schedule}
            search={params}
          >
            {calendar}
          </Link>
        )}
      </div>
      {review && opened === review && next && draft && (
        <DraftSheet
          draft={draft}
          team={data.plus ? data.team : undefined}
          opponent={next.title}
          next={next.id}
          roster={data.draftRoster}
          onClose={() => setOpened(undefined)}
        >
          <Link
            className="button button--primary"
            to="/apps/gameday/$gameId"
            params={{ gameId: next.id }}
            search={scopedSearch(scope, data.guildId, {
              team: data.team,
              tab: "lineup",
            })}
          >
            Open lineup
            <ArrowRight size={16} aria-hidden />
          </Link>
        </DraftSheet>
      )}
    </>
  );
}

/** "3 × 8", or "4 sets" where they differ. */
function dose(line: Movement) {
  const first = line.sets[0]?.value;
  return line.sets.every((set) => set.value === first)
    ? `${line.sets.length} × ${first}${measure(movementFor(line.id)).timed ? " s" : ""}`
    : plural(line.sets.length, "set");
}

/** A workout that was started and not finished lies in the team's dark color,
 * with what is in it. */
function startedBlock(
  props: HomeProps,
  active: ActiveWorkout,
  sheet: Workout,
): Built {
  const { color } = props;
  const minutes = routine(active.key)?.minutes ?? plannedMinutes(sheet);
  const moves = sheet.lines.map((line) => movementFor(line.id));
  const line = { sign: <Dumbbell />, name: sheet.name, fact: `${minutes} min` };
  return {
    paint: color ? { team: color, deep: true } : "steel",
    shut: line,
    opened: {
      ...line,
      fact: moves.some((x) => x.place === "Gym") ? "At the gym" : "At home",
    },
    children: (
      <Started {...props} active={active} sheet={sheet} minutes={minutes} />
    ),
  };
}

function Started({
  go,
  send,
  busy,
  active,
  sheet,
  minutes,
}: HomeProps & { active: ActiveWorkout; sheet: Workout; minutes: number }) {
  const [discard, setDiscard] = useState(false);
  const next = active.done > 0 ? nextSet(sheet) : undefined;
  return (
    <>
      <div className="hone-home__say">
        <Poster lines={[`${minutes} min`]} cap={0.27} as="p" />
        {(active.paused !== undefined || next) && (
          <p className="hone-home__cue">
            {[
              active.paused !== undefined && "Paused",
              next && `Set ${next.n} of ${next.line.sets.length}`,
            ]
              .filter(Boolean)
              .join(", ")}
          </p>
        )}
      </div>
      <div className="hone-home__doses">
        <RowList label="Exercises" cells={{ fact: true }}>
          {sheet.lines.map((line) => (
            <ListRow
              key={line.id}
              item={line.id}
              name={movementFor(line.id).title}
              fact={<b className="hone-home__min">{dose(line)}</b>}
            />
          ))}
        </RowList>
      </div>
      <Foot>
        <div className="hone-home__duo">
          <Button
            variant="primary"
            size="big"
            onClick={() => go("away", "active")}
          >
            Resume workout
          </Button>
        </div>
        <WorkActions go={go}>
          <Action sign={<X />} onClick={() => setDiscard(true)}>
            Discard
          </Action>
        </WorkActions>
      </Foot>
      {discard && (
        <ConfirmDialog
          title="Discard workout?"
          confirm="Discard workout"
          tone="danger"
          busy={busy}
          onClose={() => setDiscard(false)}
          onConfirm={async () => {
            if (await send({ op: "strength", move: "stop", key: active.key }))
              setDiscard(false);
          }}
        >
          <p>
            {sheet.name}, {plural(active.done, "completed set")}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

const WorkActions = ({
  go,
  children,
}: Pick<HomeProps, "go"> & { children?: ReactNode }) => (
  <Actions>
    <Action sign={<Dumbbell />} onClick={() => go("away")}>
      Workouts
    </Action>
    <Action sign={<ListChecks />} onClick={() => go("away", "plan")}>
      Plan
    </Action>
    <Action sign={<Eye />} onClick={() => go("away", "exercises")}>
      Exercises
    </Action>
    <Action sign={<History />} onClick={() => go("away", "log")}>
      Log
    </Action>
    {children}
  </Actions>
);

export function workBlock(props: HomeProps): Built | undefined {
  const { data, go } = props;
  const { strength } = data.practice;
  if (!strength) return;
  const { active, plan, log } = strength;
  const sheet = active && activeSheet(active);
  if (active && sheet) return startedBlock(props, active, sheet);
  const latest = log[0];
  const line = {
    sign: <Dumbbell />,
    name: "Workout",
    fact: active
      ? "Started"
      : plan?.length
        ? plural(plan.length, "exercise")
        : latest && when(latest.at, Date.now() / 1000),
  };
  return {
    paint: "steel",
    shut: line,
    opened: line,
    children: (
      <>
        <div className="hone-home__say">
          <Poster
            lines={
              plan?.length
                ? [plural(plan.length, "exercise")]
                : [plural(log.length, "workout"), "done"]
            }
            cap={0.115}
            as="p"
          />
        </div>
        <div className="hone-home__duo">
          <Button
            variant="primary"
            size="big"
            onClick={() =>
              active
                ? go("away", "active")
                : plan?.length
                  ? go("away", "plan")
                  : go("away")
            }
          >
            <Play aria-hidden />{" "}
            {active
              ? "Resume workout"
              : plan?.length
                ? "Workout plan"
                : "Workouts"}
          </Button>
        </div>
        <Foot>
          <WorkActions go={go} />
        </Foot>
      </>
    ),
  };
}

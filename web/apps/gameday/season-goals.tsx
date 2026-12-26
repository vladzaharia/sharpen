import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import {
  Ban,
  CircleAlert,
  type LucideIcon,
  Shield,
  Target,
  Timer,
  TrendingUp,
  Trophy,
  UserCheck,
  Zap,
} from "lucide-react";
import { type CSSProperties, useState } from "react";
import { ListRow, NumberField, RowList } from "../../../packages/ui/src";
import {
  SEASON_GOAL,
  SEASON_GOAL_NAMES,
  SEASON_GOAL_REMOVE,
  SEASON_GOAL_SAVED,
  SEASON_GOAL_WHO,
} from "../../../src/copy";
import { GOAL_KINDS, type GoalKind } from "../../../src/team/season-goals";
import { ApiError, post } from "../../client";
import { GoalsStrip, StripStyles, stripWords } from "../../parts/season/goals";
import {
  countsUp,
  type GoalCounts,
  nowWords,
  numberError,
  numberWords,
  type SeasonGoal,
  type SeasonGoals,
  stepOf,
  unitOf,
} from "../../parts/season/goals-words";
import { Task } from "../../shell/side";
import { Button, Form, toast } from "../../ui";
import { scopedSearch } from "../../workspace";
import { SHARED } from "../page-actions";
import { goalsQuery } from "../player/api";
import { useOnline } from "./gameday";

export const NEEDS_SIGNAL = "Saving needs a signal";

const SIGNS: Record<GoalKind, LucideIcon> = {
  wins: Trophy,
  points: TrendingUp,
  gf: Target,
  ga: Shield,
  pp: Zap,
  pk: Ban,
  pen: Timer,
  in: UserCheck,
};

/** What the number in the puck is held against: "of 12", "max 2.5". */
export const aimWords = ({
  kind,
  number,
}: Pick<SeasonGoal, "kind" | "number">) =>
  `${countsUp(kind) ? "of" : GOAL_KINDS[kind].atMost ? "max" : "goal"} ${numberWords(kind, number)}`;

/** The way from the players to the goals. Without one it leads a Captain to the first. */
export function TeamStrip({ guild, team }: { guild: string; team: string }) {
  const search = useSearch({ strict: false });
  const { data } = useQuery(goalsQuery(guild, { team }));
  const held = data?.goals;
  if (data && !held?.goals.length && !held?.canEdit) return null;
  const goals = held?.goals ?? [];
  return (
    <>
      <StripStyles />
      <Link
        className="parts-goals__strip"
        data-over="team"
        aria-label={stripWords(goals)}
        to="/apps/gameday/team/$view"
        params={{ view: "goals" }}
        search={scopedSearch(search, guild, { team })}
      >
        <GoalsStrip goals={[]} />
        {data && (
          <span
            className="rally-roster__goals"
            data-many={goals.length > 2 || undefined}
            style={{ "--n": goals.length || 1 } as CSSProperties}
          >
            {goals.map((goal, at) => (
              <span
                key={goal.kind}
                className="rally-roster__goal"
                style={{ "--i": at } as CSSProperties}
              >
                <span
                  className="parts-goals__strip-puck"
                  data-state={goal.state}
                >
                  {nowWords(goal.kind, goal.now)}
                </span>
                <span>
                  <b>{aimWords(goal)}</b> {unitOf(goal.kind)}
                </span>
              </span>
            ))}
            {!goals.length && (
              <span
                className="rally-roster__goal"
                style={{ "--i": 0 } as CSSProperties}
              >
                <b>None yet</b>
              </span>
            )}
          </span>
        )}
      </Link>
    </>
  );
}

type Saved = {
  saved?: true;
  current?: { number: number; version: number } | null;
  conflict?: {
    current: { number: number; version: number } | { removed: true };
    by: string | null;
  };
};

function useGoalWrite(
  guild: string,
  csrf: string,
  team: string,
  season: string,
) {
  const client = useQueryClient();
  // A second tap after a lost answer replays rather than saves twice.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const refresh = () =>
    client.invalidateQueries({
      queryKey: goalsQuery(guild, { team }).queryKey,
    });
  const write = async (
    action: "goal-set" | "goal-change" | "goal-remove",
    goal: { kind: GoalKind; number?: number; version?: number },
    id: string = requestId,
  ) => {
    try {
      const answer = await post<Saved>(
        "/api/gameday/bench/goals",
        guild,
        csrf,
        { requestId: id, team, season, action, ...goal },
      );
      setRequestId(crypto.randomUUID());
      await refresh();
      return answer;
    } catch (error) {
      if (error instanceof ApiError && error.status > 0)
        setRequestId(crypto.randomUUID());
      throw error;
    }
  };
  return { write, refresh };
}

const refusedWords = (error: unknown) =>
  error instanceof ApiError && error.status > 0 ? error.message : "No signal.";

/**
 * A season goal, first what is counted and then the number. The ice behind it shows the number that is
 * being chosen.
 */
export function GoalTask({
  guild,
  csrf,
  held,
  kind,
  goal,
  text,
  onText,
  onKind,
  onBack,
  onClose,
}: {
  guild: string;
  csrf: string;
  held: SeasonGoals;
  /** None yet: the list. */
  kind?: GoalKind;
  /** The goal that is changed; a new one has none. */
  goal?: SeasonGoal;
  text: string;
  onText: (text: string) => void;
  onKind: (kind: GoalKind) => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const online = useOnline();
  const { write } = useGoalWrite(guild, csrf, held.teamId, held.season);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{
    message: string;
    field?: string;
  } | null>(null);
  const count = held.counts?.find((row) => row.kind === kind);
  const wrong = kind ? numberError(kind, text, count?.now) : null;
  const blocked = online ? undefined : NEEDS_SIGNAL;

  async function send(act: () => Promise<Saved>, done: () => void) {
    setBusy(true);
    setFailure(null);
    try {
      const { conflict } = await act();
      if (conflict) {
        const { current, by } = conflict;
        setFailure({
          message:
            "removed" in current
              ? `${by ?? "Somebody"} removed this goal`
              : `${by ?? "Somebody"} set this goal to ${current.number}`,
        });
        setBusy(false);
        return;
      }
      done();
      onClose();
    } catch (error) {
      setFailure({
        message: refusedWords(error),
        field: error instanceof ApiError ? error.field : undefined,
      });
      setBusy(false);
    }
  }
  const save = () =>
    kind &&
    send(
      () =>
        write(goal ? "goal-change" : "goal-set", {
          kind,
          number: Number(text.replace(",", ".")),
          version: goal?.version,
        }),
      () => toast(SEASON_GOAL_SAVED),
    );
  const remove = () =>
    goal &&
    send(
      () => write("goal-remove", { kind: goal.kind, version: goal.version }),
      () =>
        toast(`${SEASON_GOAL_NAMES[goal.kind]} removed`, "success", {
          undo: () =>
            void write(
              "goal-set",
              { kind: goal.kind, number: goal.number },
              crypto.randomUUID(),
            ).then(
              ({ conflict }) =>
                conflict
                  ? toast("That goal was set again", "error")
                  : toast(SEASON_GOAL_SAVED),
              (error) => toast(refusedWords(error), "error"),
            ),
        }),
    );

  if (!kind) {
    const kinds = held.offered.filter(
      (one) => !held.goals.some((set) => set.kind === one),
    );
    return (
      <Task
        {...SHARED}
        key="choose"
        title={SEASON_GOAL}
        paint="accent"
        onClose={onClose}
      >
        <RowList label={SEASON_GOAL} cells={{ lead: true, fact: true }}>
          {kinds.map((one) => {
            const Sign = SIGNS[one];
            const stands = held.counts?.find((row) => row.kind === one);
            return (
              <ListRow
                key={one}
                lead={<Sign aria-hidden />}
                name={SEASON_GOAL_NAMES[one]}
                fact={stands && nowWords(one, stands.now)}
                open={<button type="button" onClick={() => onKind(one)} />}
              />
            );
          })}
        </RowList>
      </Task>
    );
  }
  const { average, atMost, max } = GOAL_KINDS[kind];
  const elsewhere = failure && failure.field !== "number";
  return (
    <Task
      {...SHARED}
      key="number"
      title={SEASON_GOAL_NAMES[kind]}
      paint="accent"
      back={goal ? undefined : { to: SEASON_GOAL, onClick: onBack }}
      busy={busy}
      unsaved={!!goal && text !== numberWords(kind, goal.number)}
      onClose={onClose}
      footer={
        <>
          {elsewhere && (
            <p className="rally-roster__add-refused" role="alert">
              <CircleAlert size={20} strokeWidth={2.6} aria-hidden />
              <span>{failure.message}</span>
            </p>
          )}
          <Button
            type="submit"
            form="gd-season-goal"
            variant="primary"
            size="big"
            wide
            disabled={busy || !!wrong}
            blocked={blocked}
          >
            Save
          </Button>
          {goal && (
            <Button
              variant="danger"
              wide
              disabled={busy}
              blocked={blocked}
              onClick={() => void remove()}
            >
              {SEASON_GOAL_REMOVE}
            </Button>
          )}
        </>
      }
    >
      <Form
        id="gd-season-goal"
        className="parts-goals__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!wrong && !busy && online) void save();
        }}
      >
        <NumberField
          label={
            atMost
              ? "At most"
              : average
                ? "At least"
                : "By the end of the season"
          }
          value={text}
          min={stepOf(kind)}
          max={max}
          step={stepOf(kind)}
          inputMode={GOAL_KINDS[kind].decimals ? "decimal" : "numeric"}
          error={
            wrong ?? (failure?.field === "number" ? failure.message : null)
          }
          onChange={(event) => {
            onText(event.target.value);
            setFailure(null);
          }}
        />
        <p className="parts-goals__who">{SEASON_GOAL_WHO}</p>
        {count && <Stands count={count} />}
      </Form>
    </Task>
  );
}

function Stands({ count: { kind, now, left, rate } }: { count: GoalCounts }) {
  return (
    <p className="stride-season__figures">
      <span>
        <small>Now</small>
        <b>{nowWords(kind, now)}</b>
      </span>
      {left !== null && (
        <span>
          <small>Games left</small>
          <b>{left}</b>
        </span>
      )}
      {countsUp(kind) && rate !== null && (
        <span>
          <small>At this rate</small>
          <b>{rate}</b>
        </span>
      )}
    </p>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { AddButton, ListRow, RowList } from "../../../../packages/ui/src";
import {
  SEASON_GOAL_ADD,
  SEASON_GOAL_NAMES,
  SEASON_GOALS,
} from "../../../../src/copy";
import { GOAL_KINDS, type GoalKind } from "../../../../src/team/season-goals";
import { GoalSheet, GoalsField, GoalTold } from "../../../parts/season/goals";
import {
  firstNumber,
  nowWords,
  numberError,
  numberWords,
  type SeasonGoal,
} from "../../../parts/season/goals-words";
import { SeasonLinksProvider } from "../../../parts/season/links";
import { lookOf } from "../../../parts/season/look";
import { Failed, useFailedPaint } from "../../../shell/failed";
import { useFrame } from "../../../shell/frame";
import { Button, Failure, Pending } from "../../../ui";
import { usePageDetail } from "../../../use-page-search";
import { goalsQuery } from "../../player/api";
import { readFailure, retryRead } from "../data";
import { useOnline, type ViewProps } from "../gameday";
import { RosterFrame } from "../roster";
import { aimWords, GoalTask, NEEDS_SIGNAL } from "../season-goals";
import { rallySeasonLinks } from "../season-tabs";

export const title = SEASON_GOALS;

const kindOf = (value: string | undefined, before: string) => {
  const kind = value?.startsWith(before) ? value.slice(before.length) : "";
  return kind in GOAL_KINDS ? (kind as GoalKind) : undefined;
};

/** What the team plays for this season. The Captain and the Alternates set it here. */
export default function Goals({ team, guild, today }: ViewProps) {
  const online = useOnline();
  const lost = useFailedPaint();
  const { pane } = useFrame();
  const read = useQuery({
    ...goalsQuery(guild, { team: team.id }),
    refetchOnMount: "always",
    retry: retryRead,
  });
  const detail = usePageDetail("detail");
  const [chosen, choose] = useState<GoalKind>();
  // What was typed, by the task it was typed in.
  const [typed, type] = useState<{ of: string; text: string }>();
  const { hero } = lookOf(team, true);
  const line = <p>{SEASON_GOALS}</p>;
  if (read.error || (!read.data && read.isPaused))
    return (
      <RosterFrame title={title} paint={lost} line={line}>
        <Failed
          under
          scene="broke"
          what="season goals"
          error={read.error}
          retry={() => void read.refetch()}
        />
      </RosterFrame>
    );
  const held = read.data?.goals;
  if (!read.data || !held)
    return (
      <RosterFrame title={title} paint={hero} line={line}>
        <div className="stride-season__none">
          <Pending />
        </div>
      </RosterFrame>
    );
  const data = { ...read.data, goals: held };
  const { goals, canEdit, most } = held;
  const adding = kindOf(detail.value, "add-");
  const editing = goals.find(
    ({ kind }) => kind === kindOf(detail.value, "edit-"),
  );
  const isNew = !!adding && !goals.some(({ kind }) => kind === adding);
  const kind = isNew ? adding : editing?.kind;
  const count = held.counts?.find((row) => row.kind === kind);
  const task =
    canEdit &&
    (isNew || !!editing || (detail.value === "add" && goals.length < most));
  const initial = !kind
    ? ""
    : numberWords(kind, editing?.number ?? firstNumber(kind, count?.now));
  const text = typed && typed.of === detail.value ? typed.text : initial;
  const number =
    kind && !numberError(kind, text, count?.now)
      ? Number(text)
      : Number(initial);
  const trying: SeasonGoal | undefined =
    task && kind
      ? editing
        ? { ...editing, number, state: "going" }
        : {
            kind,
            number,
            version: 0,
            now: count?.now ?? null,
            played: count?.played ?? 0,
            left: count?.left ?? null,
            rate: count?.rate ?? null,
            state: "going",
            reachedGame: null,
            games: [],
          }
      : undefined;
  const told =
    goals.find((goal) => goal.kind === chosen) ??
    goals.find(({ state }) => state === "reached" && !held.over) ??
    goals[0];
  const sheet = pane
    ? undefined
    : goals.find((goal) => goal.kind === kindOf(detail.value, "goal-"));
  const blocked = online ? undefined : NEEDS_SIGNAL;
  const add = () => detail.open("add");
  const close = () => {
    type(undefined);
    detail.close();
  };
  const edit = (goal: SeasonGoal) =>
    canEdit && (
      <Button
        wide
        aria-haspopup="dialog"
        blocked={blocked}
        onClick={() => detail.open(`edit-${goal.kind}`)}
      >
        <Pencil aria-hidden /> Edit
      </Button>
    );
  return (
    <SeasonLinksProvider value={rallySeasonLinks}>
      <RosterFrame
        title={title}
        paint={hero}
        of={told?.kind}
        // Without a goal the page itself says so.
        line={goals.length || trying ? line : undefined}
        action={
          canEdit &&
          goals.length > 0 &&
          goals.length < most && (
            <AddButton aria-haspopup="dialog" blocked={blocked} onClick={add}>
              {SEASON_GOAL_ADD}
            </AddButton>
          )
        }
        beside={
          pane && told ? (
            <GoalTold goal={told} data={data} guild={guild} name>
              {edit(told)}
            </GoalTold>
          ) : undefined
        }
      >
        <GoalsField
          data={data}
          guild={guild}
          whose="rally"
          trying={trying}
          pressed={told?.kind}
          sheet={!pane}
          onTell={(next) => (pane ? choose(next) : detail.open(`goal-${next}`))}
        >
          {!goals.length && !trying && canEdit && (
            <AddButton
              variant="primary"
              size="big"
              aria-haspopup="dialog"
              blocked={blocked}
              onClick={add}
            >
              {SEASON_GOAL_ADD}
            </AddButton>
          )}
        </GoalsField>
        {!pane && !task && goals.length > 0 && (
          <div className="rally-roster__aims">
            <RowList
              label={SEASON_GOALS}
              cells={{ fact: true, action: canEdit }}
            >
              {goals.map((goal) => (
                <ListRow
                  key={goal.kind}
                  item={goal.kind}
                  name={SEASON_GOAL_NAMES[goal.kind]}
                  // Where the line is too short, "max 2.5" stays together.
                  fact={`${nowWords(goal.kind, goal.now)} ${aimWords(goal).replace(" ", "\u00a0")}`}
                  action={
                    canEdit && (
                      <Button
                        aria-haspopup="dialog"
                        aria-label={`Edit ${SEASON_GOAL_NAMES[goal.kind].toLowerCase()}`}
                        blocked={blocked}
                        onClick={() => detail.open(`edit-${goal.kind}`)}
                      >
                        Edit
                      </Button>
                    )
                  }
                />
              ))}
            </RowList>
          </div>
        )}
      </RosterFrame>
      {sheet && (
        <GoalSheet
          addressed
          goal={sheet}
          data={data}
          guild={guild}
          onClose={detail.close}
        >
          {edit(sheet)}
        </GoalSheet>
      )}
      {task && (
        <GoalTask
          guild={guild}
          csrf={today.csrf}
          held={held}
          kind={kind}
          goal={editing}
          text={text}
          onText={(next) => type({ of: detail.value ?? "", text: next })}
          onKind={(next) => detail.open(`add-${next}`)}
          onBack={() => detail.back("add")}
          onClose={close}
        />
      )}
    </SeasonLinksProvider>
  );
}

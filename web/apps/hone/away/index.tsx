import { useLayoutEffect, useRef, useState } from "react";
import { Button, Empty } from "../../../../packages/ui/src";
import type { PracticeChange } from "../../../../src/team/coaching/practice-api";
import type { Exercise } from "../../../../src/training/away/catalog";
import {
  defaultRequest,
  type Request,
} from "../../../../src/training/away/generate";
import {
  currentSet,
  exercise,
  loggedSheet,
  planKey,
  routine,
  type StrengthChange,
  type StrengthState,
} from "../../../../src/training/away/session";
import { awaySkill } from "../../../../src/training/away/skills";
import type { Workout } from "../../../../src/training/away/workout";
import type { HubData } from "../data";
import { stopPlayback } from "../lesson";
import { useHonePages } from "../pages";
import {
  LibraryStyles,
  TrainingHeader,
  type TrainingPage,
} from "../practice/catalog";
import { DrillStyles, Heading } from "../practice/drill";
import practiceStyles from "../practice/practice.css?url";
import { type Origin, restoreOrigin, saveOrigin } from "../return";
import styles from "./away.css?url";
import { AwaySkills, Exercises, type Filters, Workouts } from "./browse";
import { Editor, type RoutineDraft } from "./editor";
import { WorkoutGuide } from "./guide";
import { LoggedWorkout } from "./history";
import { Log, SkillDetail } from "./library";
import logStyles from "./log.css?url";
import { Generator, QuickActions, RoutineDetail, Routines } from "./routines";
import { Preview, Save } from "./training";

type Tab = Exclude<TrainingPage, "log">;
type View = Origin & { key?: string; tab: TrainingPage };
export type AwayReturn = {
  view: View;
  history: View[];
  filters: Record<Tab, Filters>;
};
type Props = {
  data: HubData;
  receivedAt: number;
  busy: boolean;
  detail?: string;
  role?: "goalie" | "skater";
  send: (change: PracticeChange) => Promise<boolean>;
  onBack: () => void;
  resume?: AwayReturn;
  ice: (skill: string, resume: AwayReturn) => void;
};

function initial(detail?: string): View {
  const base = { top: 0 };
  if (detail === "log" || detail === "skills") return { ...base, tab: detail };
  if (detail === "exercises") return { ...base, tab: "library" };
  if (
    detail === "goalie" ||
    detail === "skater" ||
    !detail ||
    detail === "workouts"
  )
    return { ...base, tab: "sessions" };
  return {
    ...base,
    tab: detail.startsWith("skill-")
      ? "skills"
      : exercise(detail)
        ? "library"
        : "sessions",
    key: detail,
  };
}

export function TrainAway({
  data,
  detail,
  role = detail === "goalie" || detail === "skater" ? detail : undefined,
  busy,
  send,
  onBack,
  receivedAt,
  ice,
  resume,
}: Props) {
  const state: StrengthState = data.practice.strength ?? { saved: [], log: [] };
  const archive = data.practice.rallyHistory;
  const next = currentSet(state);
  const active = state.active;
  const [draft, editSheet] = useState<RoutineDraft>();
  const [filters, changeFilters] = useState<Record<Tab, Filters>>(() => {
    return (
      resume?.filters ?? {
        sessions: { role },
        skills: { role },
        library: { role },
      }
    );
  });
  const [build, configure] = useState<{ request: Request; variant: number }>({
    request: { ...defaultRequest, role: filters.sessions.role ?? "skater" },
    variant: 0,
  });
  const pages = useHonePages();
  const [start] = useState<View>(() => resume?.view ?? initial(detail));
  const view = pages?.current?.away ?? start;
  const root = useRef<HTMLDivElement>(null);
  const { key, tab } = view;
  const edit = key === "plan";
  const custom = planKey(state.plan ?? []);
  const plan = edit ? custom && routine(custom) : key && routine(key);
  const skill = key?.startsWith("skill-") ? awaySkill(key.slice(6)) : undefined;
  useLayoutEffect(() => restoreOrigin(root.current, view), [view]);

  function snapshot() {
    return { key, tab, ...saveOrigin(root.current) };
  }
  function show(next: View, mode: "push" | "tab" | "replace" = "push") {
    stopPlayback();
    const to =
      next.key === "editor"
        ? "routines"
        : (next.key ??
          (next.tab === "library"
            ? "exercises"
            : next.tab === "sessions"
              ? undefined
              : next.tab));
    pages?.open(
      { page: "away", detail: to, role },
      { away: next },
      { away: snapshot() },
      mode,
    );
  }
  function open(to: string) {
    if (to === key) return;
    if (pages?.previous?.away?.key === to) return back();
    show({ key: to, tab, top: 0 });
  }
  function browse(tab: TrainingPage) {
    show({ tab, top: 0 }, "tab");
  }
  function library() {
    changeFilters((all) => ({ ...all, library: { role } }));
    show({ tab: "library", top: 0 });
  }
  function back() {
    stopPlayback();
    onBack();
  }
  function change(move: StrengthChange["move"], key: string) {
    return send({ op: "strength", move, key });
  }
  const actions = { busy, open, change, back };
  function save(x: Exercise) {
    return <Save {...actions} x={x} saved={state.saved.includes(x.id)} />;
  }
  function options(key: Tab) {
    return {
      filters: filters[key],
      change: (next: Filters) =>
        changeFilters((current) => ({ ...current, [key]: next })),
      open,
    };
  }
  function screen() {
    const tools = {
      state,
      busy,
      open,
      back,
      send,
      editRoutine: (sheet: Workout, id?: string) => {
        editSheet({ sheet, id });
        open("editor");
      },
    };
    if ((key === "active" && active) || (key === "editor" && draft))
      return (
        <Editor
          {...tools}
          key={key}
          active={key === "active" ? active : undefined}
          draft={key === "editor" ? draft : undefined}
          receivedAt={receivedAt}
          now={data.now}
          done={(where) => {
            if (where === "routines") {
              show({ key: "routines", tab: "sessions", top: 0 }, "replace");
            } else show({ tab: where, top: 0 }, "replace");
          }}
        />
      );
    if (key === "guide") return <WorkoutGuide {...tools} />;
    if (key === "generate")
      return <Generator {...tools} {...build} configure={configure} />;
    if (key === "routines") return <Routines {...tools} />;
    const saved =
      key?.startsWith("routine-") &&
      state.routines?.find((r) => r.id === key.slice(8));
    if (saved) return <RoutineDetail {...tools} item={saved} />;
    const archived = key?.startsWith("rally-") ? key.slice(6) : undefined;
    const item = archived
      ? archive?.away?.find((l) => l.id === archived)
      : key?.startsWith("log-") && state.log.find((l) => l.id === key.slice(4));
    const logged = item && loggedSheet(item);
    if (item && logged)
      return (
        <LoggedWorkout
          {...tools}
          archived={!!archived}
          item={item}
          sheet={logged}
        />
      );
    if (skill)
      return (
        <>
          <Heading title={skill.title} back={back} busy={busy} />
          <SkillDetail
            skill={skill}
            state={state}
            open={open}
            ice={(id) =>
              ice(id, {
                view: snapshot(),
                history: [],
                filters,
              })
            }
          />
        </>
      );
    if (plan) {
      const x = exercise(plan.key);
      return (
        <>
          <Heading
            title={edit ? "My plan" : plan.title}
            back={back}
            busy={busy}
          >
            {x && save(x)}
          </Heading>
          <Preview
            {...actions}
            role={role}
            state={state}
            plan={plan}
            customize={tools.editRoutine}
            edit={edit}
            library={library}
          />
        </>
      );
    }
    if (edit)
      return (
        <>
          <Heading title="My plan" back={back} busy={busy} />
          <Empty
            action={
              <Button variant="primary" onClick={library}>
                Add exercises
              </Button>
            }
          >
            No exercises in your plan.
          </Empty>
        </>
      );
    if (key && key !== "active")
      return (
        <>
          <Heading title="Workout unavailable" back={back} busy={busy} />
          <Empty
            action={
              <Button onClick={() => browse("sessions")}>
                Browse workouts
              </Button>
            }
          >
            Choose another workout.
          </Empty>
        </>
      );
    return (
      <>
        <TrainingHeader
          surface="away"
          title={
            role === "goalie"
              ? "Goalie TrainAway"
              : role === "skater"
                ? "Skater TrainAway"
                : undefined
          }
          busy={busy}
          tab={tab}
          browse={browse}
          count={state.plan?.length ?? 0}
          plan="My plan"
          viewPlan={() => open("plan")}
          back={back}
        />
        {active && (
          <div className="hp-line ha-resume">
            <div>
              <strong>
                {active.sheet?.name ?? next?.plan.title ?? "My workout"}
              </strong>
              <span className="hp-meta">
                {active.paused !== undefined
                  ? "Paused"
                  : next
                    ? [
                        next.x.title !== next.plan.title && next.x.title,
                        `Set ${next.n} of ${next.line.sets.length}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : active.done
                      ? "All sets done"
                      : "No exercises"}
              </span>
            </div>
            <Button variant="primary" onClick={() => open("active")}>
              Resume workout
            </Button>
          </div>
        )}
        {tab === "sessions" ? (
          <>
            <QuickActions {...tools} />
            <Workouts {...options(tab)} />
          </>
        ) : tab === "skills" ? (
          <AwaySkills {...options(tab)} />
        ) : tab === "library" ? (
          <Exercises
            {...options(tab)}
            state={state}
            busy={busy}
            toggle={(x) =>
              void change(state.plan?.includes(x.id) ? "remove" : "add", x.id)
            }
          />
        ) : (
          <>
            {(!!state.log.length || !archive?.away?.length) && (
              <Log
                log={state.log}
                busy={busy}
                forget={(id) => change("forget", id)}
                open={open}
                browse={() => browse("sessions")}
              />
            )}
            {!!archive?.away?.length && (
              <Log
                archived
                log={archive.away}
                busy={busy}
                open={open}
                forget={(id) =>
                  send({
                    op: "forget-rally",
                    kind: "away",
                    revision: archive.revision,
                    id,
                  })
                }
              />
            )}
          </>
        )}
      </>
    );
  }
  return (
    <div
      className="app-content hone-practice hone-away"
      ref={root}
      tabIndex={-1}
    >
      <link rel="stylesheet" href={practiceStyles} precedence="hone-practice" />
      <DrillStyles />
      <LibraryStyles />
      <link rel="stylesheet" href={styles} precedence="hone-away" />
      <link rel="stylesheet" href={logStyles} precedence="hone-log" />
      {screen()}
    </div>
  );
}

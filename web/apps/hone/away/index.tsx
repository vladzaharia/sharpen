import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { PracticeChange } from "../../../../src/team/coaching/practice-api";
import {
  defaultRequest,
  type Request,
} from "../../../../src/training/away/generate";
import {
  exercise,
  loggedSheet,
  type StrengthChange,
  type StrengthState,
} from "../../../../src/training/away/session";
import { awaySkill } from "../../../../src/training/away/skills";
import type { Workout } from "../../../../src/training/away/workout";
import type { HubData } from "../data";
import { stopPlayback } from "../lesson";
import { useHonePages } from "../pages";
import { LibraryStyles, type TrainingPage } from "../practice/catalog";
import { DrillStyles } from "../practice/drill";
import practiceStyles from "../practice/practice.css?url";
import { type Origin, restoreOrigin, saveOrigin } from "../return";
import { Build } from "../workouts/build";
import { ExercisePage } from "../workouts/exercise";
import { Exercises } from "../workouts/exercises";
import { WorkoutGuide } from "../workouts/guide";
import { Log, LoggedPage } from "../workouts/log";
import { type Filters, ofKey, type Room } from "../workouts/model";
import { Running, Stale, Start } from "../workouts/parts";
import { Plan } from "../workouts/plan";
import { Skill, Skills } from "../workouts/skills";
import { WorkoutPage } from "../workouts/workout";
import { Gone, Stopped, Workouts } from "../workouts/workouts";
import styles from "./away.css?url";
import { Editor, type RoutineDraft } from "./editor";
import { type Ending, Finished } from "./finished";
import logStyles from "./log.css?url";
import { RoutineDetail, Routines } from "./routines";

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
  stale?: ReactNode;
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
  stale,
}: Props) {
  const state: StrengthState = data.practice.strength ?? { saved: [], log: [] };
  const archive = data.practice.rallyHistory;
  const active = state.active;
  const [draft, editSheet] = useState<RoutineDraft>();
  const [ending, ended] = useState<Ending>();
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
  const browsing = (key: Tab) => ({
    filters: filters[key],
    filter: (next: Filters) =>
      changeFilters((all) => ({ ...all, [key]: next })),
  });
  const onIce = (id: string) =>
    ice(id, { view: snapshot(), history: [], filters });
  function screen() {
    const tools: Room = {
      role,
      change,
      browse,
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
          ended={ended}
          done={(where) =>
            show(
              where === "routines"
                ? { key: "routines", tab: "sessions", top: 0 }
                : { tab: where, top: 0 },
              "replace",
            )
          }
        />
      );
    if (key === "active" && ending)
      return (
        <Finished
          {...tools}
          ending={ending}
          done={() => {
            ended(undefined);
            show({ tab: "log", top: 0 }, "replace");
          }}
        />
      );
    if (key === "guide") return <WorkoutGuide {...tools} />;
    if (key === "generate")
      return <Build {...tools} {...build} configure={configure} />;
    if (key === "routines") return old(stale, <Routines {...tools} />);
    const saved =
      key?.startsWith("routine-") &&
      state.routines?.find((r) => r.id === key.slice(8));
    if (saved) return old(stale, <RoutineDetail {...tools} item={saved} />);
    const archived = key?.startsWith("rally-") ? key.slice(6) : undefined;
    const item = archived
      ? archive?.away?.find((l) => l.id === archived)
      : key?.startsWith("log-") && state.log.find((l) => l.id === key.slice(4));
    const logged = item && loggedSheet(item);
    if (item && logged)
      return (
        <LoggedPage
          {...tools}
          key={item.id}
          archived={!!archived}
          item={item}
          sheet={logged}
          // Opened by its own link there is nothing behind it: go to the log.
          leave={() =>
            pages?.previous ? back() : show({ tab: "log", top: 0 }, "replace")
          }
          forget={() =>
            archived && archive
              ? send({
                  op: "forget-rally",
                  kind: "away",
                  revision: archive.revision,
                  id: item.id,
                })
              : change("forget", item.id)
          }
        />
      );
    if (skill) return <Skill {...tools} skill={skill} ice={onIce} />;
    if (key === "plan") return <Plan {...tools} library={library} />;
    const x = key ? exercise(key) : undefined;
    if (x) return <ExercisePage key={x.id} {...tools} x={x} />;
    const work = key && key !== "active" ? ofKey(key) : undefined;
    if (work) return <WorkoutPage key={work.id} {...tools} work={work} />;
    if (key && key !== "active") return <Gone {...tools} />;
    if (tab === "skills")
      return <Skills {...tools} {...browsing(tab)} ice={onIce} />;
    if (tab === "library") return <Exercises {...tools} {...browsing(tab)} />;
    if (tab === "log") return <Log {...tools} rally={archive?.away ?? []} />;
    return <Workouts {...tools} {...browsing("sessions")} />;
  }
  return (
    <div ref={root} className="hone-away-root" tabIndex={-1}>
      <Stale value={stale}>
        <Running
          value={
            active && (
              <>
                <Stopped active={active} />
                <Start {...{ state, busy, open }} begin={async () => true} />
              </>
            )
          }
        >
          {screen()}
        </Running>
      </Stale>
    </div>
  );
}

/** The routines stand in their own dress. */
function old(stale: ReactNode, screen: ReactNode) {
  return (
    <div className="app-content hone-practice hone-away">
      <link rel="stylesheet" href={practiceStyles} precedence="hone-practice" />
      <DrillStyles />
      <LibraryStyles />
      <link rel="stylesheet" href={styles} precedence="hone-away" />
      <link rel="stylesheet" href={logStyles} precedence="hone-log" />
      {stale}
      {screen}
    </div>
  );
}

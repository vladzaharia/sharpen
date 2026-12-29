import { Layers, Route, TrendingUp } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog, clearToasts, toast } from "../../../../packages/ui/src";
import { refusalWords } from "../../../../packages/ui/src/states";
import {
  DRILLS,
  GOALIE_TRAINING,
  SHARED_PLANS,
  TRAINING_TITLES,
} from "../../../../src/copy";
import type {
  Learning,
  LearningJump,
} from "../../../../src/team/coaching/learning-types";
import { guidedSession } from "../../../../src/team/coaching/lesson-links";
import type { PracticeChange } from "../../../../src/team/coaching/practice-api";
import { previewDrill } from "../../../../src/training/practice";
import { quickSessions } from "../../../../src/training/sessions";
import { Task, Touches } from "../../../shell/side";
import type { Visit } from "../data";
import { DrillLayout } from "../drill-band";
import { DrillPage, DrillPeek } from "../drill-page";
import { DrillWhys, type WhyFilm } from "../drill-why";
import { stopPlayback } from "../lesson";
import { DrillJerseys } from "../lesson/jersey";
import { TrainingLibrary } from "../library";
import type { NextIce } from "../library-next";
import { GonePage, SessionPage } from "../library-session";
import { Beside, PlanFoot, PlanSide, useSide } from "../library-side";
import type { SessionFilters } from "../library-words";
import { OnIce } from "../onice/place";
import { PlanPanel } from "../onice/plan";
import type { Player } from "../onice/skills";
import { type Nested, useHonePages } from "../pages";
import { PlanPage } from "../plan-page";
import { SharedPage, SharedSheet } from "../plan-shared";
import { type Origin, restoreOrigin, saveOrigin } from "../return";
import { Runner } from "../runner";
import { RunnerDone } from "../runner-done";
import { keptSession } from "../runner-keep";
import { readOptions } from "../runner-options";
import { wakeWhistle } from "../runner-whistle";
import { setupCode } from "../training-choice";
import { askedDrill } from "./asked";
import type { Selection, TrainingPage } from "./catalog";
import { allDrills } from "./library";
import styles from "./practice.css?url";
import {
  canSave,
  type Draft,
  type DrillChoice,
  draftOf,
  duration,
  type Editor,
  longer,
  type PracticeProps,
  preview,
  type Skate,
  samePlan,
  toggleDrill,
  WARM_UP,
} from "./session";

/** The place of what is said about a change to the plan. */
const PLAN_SAID = "hone-plan";

type Page =
  | TrainingPage
  | { preset: number | "focus" }
  | "plan"
  | "shared"
  | "missing"
  | DrillChoice
  /** A session, or once it is logged its minutes and which drills. */
  | (Skate & { finished?: number; done?: number[] });

export type PracticeView = {
  page: Page;
  top?: number;
  focus?: string;
  /** Whose training it showed, for the way back. */
  goalie?: boolean;
};

function destination(page: Page, goalie: boolean, detail?: string): Visit {
  if (typeof page === "object") {
    if ("i" in page) return { page: page.i, detail: setupCode(page.x) };
    if ("preset" in page)
      return {
        page: "sessions",
        detail: page.preset === "focus" ? detail : String(page.preset),
      };
    // Starting a timer belongs to the person who pressed Start.
    return { page: "plan" };
  }
  if (page === "sessions" || page === "skills")
    return {
      page: goalie ? "goalies" : "onice",
      detail: page === "skills" ? "skills" : undefined,
    };
  if (page === "library" || page === "missing")
    return { page: "library", detail: goalie ? "goalie" : undefined };
  return { page, role: goalie ? "goalie" : undefined };
}

type Props = PracticeProps & {
  /** Hone+ has OnIce Training as one place, with the plan beside it. */
  plus?: boolean;
  /** The clips behind a drill, with Hone+. */
  film?: WhyFilm;
  learning?: Learning;
  /** Whether the plan offers steps to a Captain. */
  steps?: boolean;
  detail?: string;
  origin?: Origin;
  goalie?: boolean;
  goalieReview?: () => void;
  offIce?: () => void;

  skills?: Selection;
  explore?: (filters: Selection, page: "path", detail: string) => void;
  nextIce?: NextIce;
  now?: number;
  watch?: (jump: LearningJump) => void;
  /** Whose skill plan it is. Hone+ only. */
  player?: Player;
  /** The drill asked for starts as the page opens. */
  run?: true;
};

function firstPage(props: Props): Page {
  const { start, state, detail, skills, staff, run } = props;
  if (staff && (start === "log" || (start === "onice" && detail === "log")))
    return "sessions";
  if (skills) return "skills";
  if (start === "onice")
    return detail === "skills" || detail === "library" || detail === "log"
      ? detail
      : "sessions";
  if (start === "skate") {
    const saved = draftOf(state.plan);
    if (!saved.drills.length || !canSave(saved)) return "plan";
    const { people, goalie } = saved.setup;
    return {
      people,
      goalie,
      drills: saved.drills,
      participants: saved.participants,
    };
  }
  if (start === "sessions" && detail !== undefined) {
    if (detail.startsWith("f")) return { preset: "focus" };
    const preset = Number(detail);
    // A session that is not there says so.
    return {
      preset: String(preset) === detail && quickSessions[preset] ? preset : -1,
    };
  }
  if (typeof start === "string") return start === "basics" ? "library" : start;
  const x =
    detail === undefined
      ? preview(start, state.plan ?? undefined)
      : /^[1-3][sg]$/.test(detail) &&
        previewDrill(start, {
          count: Number(detail[0]),
          net: detail[1] === "g",
        });
  if (!x) return "missing";
  if (!run) return { i: start, x };
  return {
    people: x.selectedCount,
    goalie: x.selectedGoalie,
    drills: [start],
    participants: [],
  };
}

export function Practice(props: Props) {
  return (
    <Workspace
      key={JSON.stringify([
        props.staff,
        props.state.self?.id,
        props.start,
        props.goalie,
        props.detail,
      ])}
      {...props}
    />
  );
}

function ProtectPlan({ block }: { block: Nested["protectPlan"] }) {
  const [answer, setAnswer] = useState<{ finish: (cancel: boolean) => void }>();
  useEffect(() => {
    let pending: ((cancel: boolean) => void) | undefined;
    const unblock = block(
      () =>
        new Promise<boolean>((resolve) => {
          if (pending) return resolve(true);
          pending = resolve;
          setAnswer({
            finish(cancel) {
              pending = undefined;
              setAnswer(undefined);
              resolve(cancel);
            },
          });
        }),
    );
    return () => {
      unblock();
      pending?.(true);
    };
  }, [block]);
  return (
    answer && (
      <ConfirmDialog
        title="Discard changes?"
        confirm="Discard"
        cancel="Keep editing"
        tone="danger"
        onConfirm={() => answer.finish(false)}
        onClose={() => answer.finish(true)}
      />
    )
  );
}

function Workspace(props: Props) {
  const { staff, state, onBack } = props;
  const pages = useHonePages();
  const [initial] = useState<PracticeView>(() => ({
    page: firstPage(props),
    top: 0,
    ...props.origin,
  }));
  const [kept, forget] = useState(() => keptSession(state.self?.id));
  const resumed = useMemo<PracticeView | undefined>(
    () => kept && { page: kept.skate, top: 0 },
    [kept],
  );
  const view = pages?.current?.practice ?? resumed ?? initial;
  const { page } = view;
  const [filters, changeFilters] = useState(() =>
    props.start === "basics" ? { ...allDrills, category: "Basics" } : allDrills,
  );
  const [filter, filterSessions] = useState<SessionFilters>({});
  const [skills, filterSkills] = useState<Selection>(props.skills ?? {});
  const [draft, stage] = useState<{ base: Draft; next: Draft }>();
  const [saving, save] = useState(false);
  const locked = useRef(false);
  const [long, ask] = useState<{ choice: DrillChoice; minutes: number }>();
  const root = useRef<HTMLDivElement>(null);
  const wide = useSide();

  const session =
    typeof page === "object" && "preset" in page
      ? page.preset === "focus"
        ? guidedSession(props.learning, props.detail)
        : quickSessions[page.preset]
      : undefined;
  // A direct lesson opens before the tabs. Keep its resolved setup through
  // completion, without changing the library when browsing from a tab.
  const [goalie, setGoalie] = useState(() => {
    if (view.goalie !== undefined) return view.goalie;
    if (props.skills?.role) return props.skills.role === "goalie";
    if (typeof page === "string") return !!props.goalie;
    if ("preset" in page) return session?.setup.goalie ?? !!props.goalie;
    if ("i" in page) return page.x.selectedGoalie;
    return page.goalie;
  });

  const saved = draftOf(state.plan, staff, goalie);
  const current =
    draft &&
    samePlan(draft.base, saved) &&
    draft.next.participants.every((id) =>
      state.roster.some((p) => p.id === id),
    );
  const plan = current ? draft.next : saved;
  const dirty = !samePlan(plan, saved);
  const busy = props.busy || saving;

  useLayoutEffect(() => {
    if (view.top === undefined) return;
    restoreOrigin(root.current, { top: view.top, focus: view.focus });
  }, [view]);

  function go(next: Page, mode: "push" | "tab" | "replace" = "push") {
    if (next === page) return;
    if (next === "library" && page === "plan" && plan.setup.goalie !== goalie) {
      setGoalie(plan.setup.goalie);
      changeFilters(allDrills);
      filterSkills({});
      filterSessions({});
    }
    stopPlayback();
    if (mode === "push" && pages?.previous?.practice?.page === next)
      return onBack();
    const session = typeof next === "object" && "drills" in next;
    if (session && readOptions().whistle) void wakeWhistle();
    const to = session ? page : next;
    const net =
      next === "library" && page === "plan" ? plan.setup.goalie : goalie;
    pages?.open(
      destination(to, net, props.detail),
      { practice: { page: next, top: 0, goalie: net } },
      { practice: { page, ...saveOrigin(root.current), goalie } },
      mode,
    );
  }
  function back() {
    stopPlayback();
    onBack();
  }
  const viewPlan = () => go("plan");
  function change(next: Draft) {
    stage(samePlan(saved, next) ? undefined : { base: saved, next });
  }
  async function send(
    action: PracticeChange,
    id?: string,
    says?: Parameters<PracticeProps["send"]>[2],
  ) {
    if (locked.current || props.busy) return false;
    locked.current = true;
    save(true);
    try {
      const ok = await props.send(action, id, says);
      if (
        ok &&
        (action.op === "edit" || action.op === "build" || action.op === "copy")
      )
        stage(undefined);
      return ok;
    } catch (error) {
      toast(refusalWords(error), "error");
      return false;
    } finally {
      save(false);
      locked.current = false;
    }
  }
  const editor: Editor = { staff, state, send, busy };
  /** What was not done, with the way to do it again. A refusal keeps the server's words. */
  const unsaved = (words: string, again: () => void) => ({
    failed: (message: string, trouble?: string) =>
      toast(
        !trouble
          ? message
          : trouble === "signal"
            ? `No signal. ${words}`
            : words,
        "error",
        {
          scope: PLAN_SAID,
          ...(trouble && {
            action: {
              label: "Try again",
              run: () => {
                clearToasts(PLAN_SAID);
                again();
              },
            },
          }),
        },
      ),
  });
  // What failed stays on its page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page has its own
  useEffect(() => () => clearToasts(PLAN_SAID), [page]);
  /** `minutes` is the plan's length where the person has already agreed to it. */
  function update(
    next: Draft,
    minutes = plan.setup.minutes,
    says = unsaved("Plan not saved", () => latest.current.update(next)),
  ) {
    if (busy) return;
    const same = { ...plan, drills: next.drills };
    if (
      dirty ||
      !canSave(next) ||
      (state.plan &&
        !samePlan({ ...same, setup: { ...same.setup, minutes } }, next))
    ) {
      change(next);
      viewPlan();
    } else {
      clearToasts(PLAN_SAID);
      void send(next, undefined, says);
    }
  }
  const added = (choice: DrillChoice) =>
    toggleDrill(plan, choice, !dirty && !state.plan);
  /** Adds a drill or takes it out. Asked again, it does the same once more, not the other. */
  function put(choice: DrillChoice, minutes?: number) {
    const had = plan.drills.includes(choice.i);
    update(
      added(choice),
      minutes,
      unsaved(had ? "Drill not removed" : "Drill not added", () => {
        const { plan, put } = latest.current;
        if (plan.drills.includes(choice.i) === had) put(choice, minutes);
      }),
    );
  }
  function toggle(choice: DrillChoice) {
    const minutes = longer(plan, choice.i);
    if (minutes) ask({ choice, minutes });
    else put(choice);
  }
  const latest = useRef({ plan, put, update });
  latest.current = { plan, put, update };
  const full = (i: number) => (longer(plan, i) ?? 0) > 120;
  // Another page's "Work on it": added as a drill page adds, never taken out.
  const taking = useRef(() => {});
  taking.current = () => {
    const choice = askedDrill();
    if (choice && !plan.drills.includes(choice.i) && !full(choice.i))
      toggle(choice);
  };
  useEffect(() => taking.current(), []);
  const actions = { plan, open: go, toggle, busy, full };
  const planName = staff ? "Group plan" : "My plan";
  const side = (
    <PlanSide
      name={planName}
      actions={actions}
      editor={editor}
      dirty={dirty}
      change={update}
      viewPlan={viewPlan}
      start={go}
      log={page === "log" ? undefined : () => go("log")}
    />
  );
  const tabs = {
    sessions: {
      name: "Sessions",
      sign: <Layers />,
      go: () => go("sessions"),
    },
    skills: { name: "Skills", sign: <TrendingUp />, go: () => go("skills") },
    drills: { name: "Drills", sign: <Route />, go: () => go("library") },
  };
  const beside = <Beside>{side}</Beside>;
  function screen() {
    if (typeof page !== "string") {
      if ("preset" in page) {
        if (!session)
          return (
            <GonePage
              name={TRAINING_TITLES.onice}
              title="Session not found"
              sign={tabs.sessions.sign}
              action="All sessions"
              go={() => go("sessions")}
              back={back}
              also={[tabs.skills, tabs.drills]}
              side={beside}
            />
          );
        return (
          <SessionPage
            side={beside}
            peek={(choice, plan) => (
              <DrillPeek
                key={choice.x.idKey}
                choice={choice}
                actions={actions}
                editor={editor}
                start={go}
                plan={plan}
              />
            )}
            session={session}
            open={go}
            busy={busy}
            start={go}
            back={back}
            library={() => go("sessions")}
            edit={(next) => {
              change(next);
              viewPlan();
            }}
          />
        );
      }
      if ("i" in page)
        return (
          <DrillPage
            plus={props.plus}
            choice={page}
            select={(choice) =>
              pages?.open(
                destination(choice, goalie),
                { practice: { page: choice } },
                { practice: view },
                "replace",
              )
            }
            actions={actions}
            editor={editor}
            back={back}
            viewPlan={viewPlan}
            start={go}
          />
        );
      if (page.finished !== undefined) {
        const { finished, done, ...skate } = page;
        return (
          <RunnerDone
            skate={skate}
            finished={finished}
            done={done}
            editor={editor}
            side={beside}
            back={back}
            again={() => go(skate, "replace")}
            log={() => go("log", "replace")}
          />
        );
      }
      return (
        <Runner
          skate={page}
          kept={page === kept?.skate ? kept : undefined}
          editor={editor}
          back={back}
          ended={() => forget(undefined)}
          logged={(finished, done) => {
            forget(undefined);
            go({ ...page, finished, done }, "replace");
          }}
          gone={
            <GonePage
              name={TRAINING_TITLES.onice}
              title="Session not found"
              sign={tabs.sessions.sign}
              action="My plan"
              go={() => go("plan")}
              back={back}
              also={[tabs.sessions, tabs.drills]}
              side={beside}
            />
          }
        />
      );
    }
    if (page === "missing")
      return (
        <GonePage
          title="Drill not found"
          sign={tabs.drills.sign}
          action={DRILLS}
          go={() => go("library")}
          back={back}
          also={[tabs.sessions, tabs.skills]}
          side={beside}
        />
      );
    const listing = {
      goalie,
      setGoalie: (on: boolean) => {
        setGoalie(on);
        changeFilters(allDrills);
        filterSessions({});
        filterSkills({});
        // The address keeps the choice, so the way back leads to it.
        if (props.plus)
          pages?.open(
            destination(page, on),
            { practice: { page, goalie: on } },
            { practice: view },
            "replace",
          );
      },
      editor,
      actions,
      browse: (next: TrainingPage) => go(next, "tab"),
      back,
      start: go,
      openSession: (preset: number) => go({ preset }),
      openSkill: (id: string) =>
        props.explore?.(
          { ...skills, role: goalie ? "goalie" : "skater" },
          "path",
          id,
        ),
      sessions: filter,
      setSessions: filterSessions,
      skills,
      setSkills: filterSkills,
      drills: filters,
      setDrills: changeFilters,
      goalieReview: props.goalieReview,
      offIce: props.offIce,
      nextIce: props.nextIce,
    };
    const planning = {
      name: planName,
      editor,
      actions,
      dirty,
      change,
      update,
      save: (next = plan) => send(next),
      reset: () => stage(undefined),
      build: () =>
        send({
          op: "build",
          setup: plan.setup,
          participants: plan.participants,
        }),
      start: go,
      library: () => go("library"),
      shared: () => go("shared"),
      steps: props.steps,
    };
    const sharing = {
      editor,
      open: go,
      start: go,
      replace: dirty || !!state.plan,
      copy: async (id: string) => {
        if (await send({ op: "copy", id })) viewPlan();
      },
    };
    if (!props.plus) {
      const title = goalie ? GOALIE_TRAINING : TRAINING_TITLES.onice;
      if (page === "plan")
        return <PlanPage {...planning} log={() => go("log")} back={back} />;
      if (page === "shared")
        return (
          <SharedPage
            {...sharing}
            title={title}
            side={beside}
            viewPlan={viewPlan}
            library={() => go("library")}
            log={() => go("log")}
            back={back}
          />
        );
      return (
        <TrainingLibrary
          {...listing}
          tab={page}
          side={beside}
          title={title}
          planName={planName}
          dirty={dirty}
          viewPlan={viewPlan}
        />
      );
    }
    const before = pages?.previous?.practice?.page;
    const tab =
      page !== "plan" && page !== "shared"
        ? page
        : typeof before === "string" &&
            before !== "plan" &&
            before !== "shared" &&
            before !== "missing"
          ? before
          : "sessions";
    const leave = () =>
      pages?.previous?.practice ? back() : go("sessions", "replace");
    const panel = (titled: boolean) => (
      <PlanPanel
        {...planning}
        titled={titled}
        log={tab === "log" ? undefined : () => go("log")}
      />
    );
    return (
      <>
        <OnIce
          tab={tab}
          side={
            wide ? (
              <Touches of="plan" title={planName}>
                <div className="hone-library__side hone-plan__side">
                  {panel(true)}
                </div>
              </Touches>
            ) : null
          }
          foot={
            wide ? null : (
              <PlanFoot
                name={planName}
                plan={plan}
                busy={busy}
                open={viewPlan}
                start={
                  dirty || !plan.drills.length || !canSave(plan)
                    ? undefined
                    : () =>
                        go({
                          people: plan.setup.people,
                          goalie: plan.setup.goalie,
                          drills: plan.drills,
                          participants: plan.participants,
                        })
                }
              />
            )
          }
          {...listing}
          title={TRAINING_TITLES.onice}
          learning={props.learning}
          now={props.now}
          watch={props.watch}
          player={props.player}
        />
        {page === "plan" && !wide && (
          <Task title={planName} paint="accent" onClose={leave}>
            {panel(false)}
          </Task>
        )}
        {page === "shared" && (
          <Task title={SHARED_PLANS} paint="accent" onClose={leave}>
            <SharedSheet {...sharing} />
          </Task>
        )}
      </>
    );
  }
  return (
    <div className="hone-practice--page" ref={root} tabIndex={-1}>
      <link rel="stylesheet" href={styles} precedence="hone-practice" />
      <DrillJerseys.Provider
        value={
          staff ? {} : { self: props.state.self?.number, you: true as const }
        }
      >
        <DrillWhys.Provider
          value={{
            film: props.film,
            staff,
            log: state.log,
            openLog: () => go("log"),
          }}
        >
          <DrillLayout>{screen()}</DrillLayout>
        </DrillWhys.Provider>
      </DrillJerseys.Provider>
      {dirty && pages && <ProtectPlan block={pages.protectPlan} />}
      {long && (
        <ConfirmDialog
          title={`${long.minutes - plan.setup.minutes} min too long`}
          confirm={`Make it ${long.minutes} min`}
          onConfirm={() => {
            ask(undefined);
            put(long.choice, long.minutes);
          }}
          onClose={() => ask(undefined)}
        >
          <p>
            {long.choice.x.title} takes {long.choice.x.minutes} min. Your plan
            is {plan.setup.minutes} min, with {duration(plan.drills)} planned
            and {WARM_UP} for warm-up and resets.
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

import { Layers, Route, TrendingUp } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button, ConfirmDialog, toast } from "../../../../packages/ui/src";
import { GOALIE_TRAINING, TRAINING_TITLES } from "../../../../src/copy";
import type { Learning } from "../../../../src/team/coaching/learning-types";
import { guidedSession } from "../../../../src/team/coaching/lesson-links";
import type { PracticeChange } from "../../../../src/team/coaching/practice-api";
import { previewDrill } from "../../../../src/training/practice";
import { quickSessions } from "../../../../src/training/sessions";
import type { Visit } from "../data";
import { DrillPage, DrillPeek } from "../drill-page";
import { stopPlayback } from "../lesson";
import { DrillJerseys } from "../lesson/jersey";
import { TrainingLibrary } from "../library";
import { GonePage, SessionPage } from "../library-session";
import { Beside, PlanSide } from "../library-side";
import type { SessionFilters } from "../library-words";
import { type Nested, useHonePages } from "../pages";
import { type Origin, restoreOrigin, saveOrigin } from "../return";
import { Runner } from "../runner";
import { RunnerDone } from "../runner-done";
import { keptSession } from "../runner-keep";
import { setupCode } from "../training-choice";
import type { Selection, TrainingPage } from "./catalog";
import { Heading } from "./drill";
import { Shared } from "./history";
import { allDrills } from "./library";
import { Planner } from "./planner";
import styles from "./practice.css?url";
import {
  canSave,
  type Draft,
  type DrillChoice,
  draftOf,
  type Editor,
  type PracticeProps,
  preview,
  type Skate,
  samePlan,
  toggleDrill,
} from "./session";

type Page =
  | TrainingPage
  | { preset: number | "focus" }
  | "plan"
  | "shared"
  | "missing"
  | DrillChoice
  | (Skate & { finished?: number });

export type PracticeView = { page: Page; top?: number; focus?: string };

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
  learning?: Learning;
  detail?: string;
  origin?: Origin;
  goalie?: boolean;
  goalieReview?: () => void;
  offIce?: () => void;

  skills?: Selection;
  explore?: (filters: Selection, page: "path", detail: string) => void;
};

function firstPage({ start, state, detail, skills, staff }: Props): Page {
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
    return String(preset) === detail && quickSessions[preset]
      ? { preset }
      : "sessions";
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
  return x ? { i: start, x } : "missing";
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
        title="Discard unsaved changes?"
        confirm="Discard"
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
  const root = useRef<HTMLDivElement>(null);

  const session =
    typeof page === "object" && "preset" in page
      ? page.preset === "focus"
        ? guidedSession(props.learning, props.detail)
        : quickSessions[page.preset]
      : undefined;
  // A direct lesson opens before the tabs. Keep its resolved setup through
  // completion, without changing the library when browsing from a tab.
  const [goalie, setGoalie] = useState(() => {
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
    const to = typeof next === "object" && "drills" in next ? page : next;
    const net =
      next === "library" && page === "plan" ? plan.setup.goalie : goalie;
    pages?.open(
      destination(to, net, props.detail),
      { practice: { page: next, top: 0 } },
      { practice: { page, ...saveOrigin(root.current) } },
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
  async function send(action: PracticeChange) {
    if (locked.current || props.busy) return false;
    locked.current = true;
    save(true);
    try {
      const ok = await props.send(action);
      if (
        ok &&
        (action.op === "edit" || action.op === "build" || action.op === "copy")
      )
        stage(undefined);
      return ok;
    } catch {
      toast("Couldn’t save changes.", "error");
      return false;
    } finally {
      save(false);
      locked.current = false;
    }
  }
  const editor: Editor = { staff, state, send, busy };
  function update(next: Draft) {
    if (busy) return;
    if (
      dirty ||
      !canSave(next) ||
      (state.plan && !samePlan({ ...plan, drills: next.drills }, next))
    ) {
      change(next);
      viewPlan();
    } else void send(next);
  }
  function toggle(choice: DrillChoice) {
    update(toggleDrill(plan, choice, !dirty && !state.plan));
  }
  const actions = { plan, open: go, toggle, busy };
  const title = staff ? "Group ice" : "My ice time";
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
              title="Session unavailable"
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
            staff={staff}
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
        const { finished, ...skate } = page;
        return (
          <RunnerDone
            skate={skate}
            finished={finished}
            entry={state.log[0]}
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
          logged={(finished) => {
            forget(undefined);
            go({ ...page, finished }, "replace");
          }}
          gone={
            <GonePage
              title="Session unavailable"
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
          title="Drill unavailable"
          sign={tabs.drills.sign}
          action="All drills"
          go={() => go("library")}
          back={back}
          also={[tabs.sessions, tabs.skills]}
          side={beside}
        />
      );
    if (page !== "plan" && page !== "shared")
      return (
        <TrainingLibrary
          tab={page}
          side={beside}
          title={
            goalie
              ? staff
                ? "Goalie practice"
                : GOALIE_TRAINING
              : staff
                ? "OnIce practice"
                : TRAINING_TITLES.onice
          }
          goalie={goalie}
          setGoalie={(on) => {
            setGoalie(on);
            changeFilters(allDrills);
            filterSessions({});
            filterSkills({});
          }}
          editor={editor}
          actions={actions}
          planName={planName}
          dirty={dirty}
          browse={(next) => go(next, "tab")}
          back={back}
          viewPlan={viewPlan}
          start={go}
          openSession={(preset) => go({ preset })}
          openSkill={(id) =>
            props.explore?.(
              { ...skills, role: goalie ? "goalie" : "skater" },
              "path",
              id,
            )
          }
          sessions={filter}
          setSessions={filterSessions}
          skills={skills}
          setSkills={filterSkills}
          drills={filters}
          setDrills={changeFilters}
          goalieReview={props.goalieReview}
          offIce={props.offIce}
        />
      );
    const titles = { plan: title, shared: "Shared practice" };
    return (
      <>
        <Heading title={titles[page]} back={back} busy={busy}>
          {page === "shared" && state.shared.length > 0 && (
            <Button variant="quiet" onClick={viewPlan}>
              {planName}
            </Button>
          )}
        </Heading>
        {page === "plan" && (
          <Planner
            editor={editor}
            actions={actions}
            dirty={dirty}
            change={change}
            update={update}
            save={() => send(plan)}
            reset={() => stage(undefined)}
            build={() =>
              send({
                op: "build",
                setup: plan.setup,
                participants: plan.participants,
              })
            }
            start={go}
            library={() => go("library")}
            shared={() => go("shared")}
            log={() => go("log")}
          />
        )}
        {page === "shared" && (
          <Shared
            editor={editor}
            open={go}
            viewPlan={viewPlan}
            start={go}
            replace={dirty || !!state.plan}
            copy={async (id) => {
              if (await send({ op: "copy", id })) viewPlan();
            }}
          />
        )}
      </>
    );
  }
  return (
    <div
      className={
        page === "plan" || page === "shared"
          ? "app-content hone-practice"
          : "hone-practice--page"
      }
      ref={root}
      tabIndex={-1}
    >
      <link rel="stylesheet" href={styles} precedence="hone-practice" />
      <DrillJerseys.Provider
        value={{ self: staff ? undefined : props.state.self?.number }}
      >
        {screen()}
      </DrillJerseys.Provider>
      {dirty && pages && <ProtectPlan block={pages.protectPlan} />}
    </div>
  );
}

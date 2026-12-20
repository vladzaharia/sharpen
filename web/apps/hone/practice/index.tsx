import { useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  ConfirmDialog,
  Empty,
  toast,
} from "../../../../packages/ui/src";
import type { Learning } from "../../../../src/team/coaching/learning-types";
import { guidedSession } from "../../../../src/team/coaching/lesson-links";
import type { PracticeChange } from "../../../../src/team/coaching/practice-api";
import { previewDrill } from "../../../../src/training/practice";
import { quickSessions } from "../../../../src/training/sessions";
import { IceSkills } from "../learn/ice";
import { stopPlayback } from "../lesson";
import { DrillJerseys } from "../lesson/jersey";
import { type Origin, restoreOrigin, saveOrigin } from "../return";
import { type Selection, TrainingHeader, type TrainingPage } from "./catalog";
import { Detail, Heading } from "./drill";
import { Log, Shared } from "./history";
import { allDrills, Library } from "./library";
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
import { SessionDetail, type SessionFilters, SessionLibrary } from "./sessions";
import { TimedSkate } from "./skate";

type Page =
  | TrainingPage
  | { preset: number | "focus" }
  | "plan"
  | "shared"
  | "missing"
  | DrillChoice
  | Skate;

type View = { page: Page; top?: number; focus?: string };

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

function Workspace(props: Props) {
  const { staff, state, onBack } = props;
  const [view, setView] = useState<View>(() => ({
    page: firstPage(props),
    top: 0,
    ...props.origin,
  }));
  const { page } = view;
  const [filters, changeFilters] = useState(() =>
    props.start === "basics" ? { ...allDrills, category: "Basics" } : allDrills,
  );
  const [filter, filterSessions] = useState<SessionFilters>({});
  const [skills, filterSkills] = useState<Selection>(props.skills ?? {});
  const [draft, stage] = useState<{ base: Draft; next: Draft }>();
  const [leaving, ask] = useState(false);
  const [saving, save] = useState(false);
  const locked = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const history = useRef<View[]>([]);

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

  function go(next: Page, replace = false) {
    if (next === page) return;
    if (next === "library" && page === "plan" && plan.setup.goalie !== goalie) {
      setGoalie(plan.setup.goalie);
      changeFilters(allDrills);
      filterSkills({});
      filterSessions({});
    }
    stopPlayback();
    const stack = history.current;
    const prior = stack.findIndex((entry) => entry.page === next);
    if (prior >= 0) stack.splice(prior);
    else if (!replace)
      stack.push({
        page,
        ...saveOrigin(root.current),
      });
    setView({ page: next, top: 0 });
  }
  function back() {
    stopPlayback();
    const previous = history.current.pop();
    if (previous) {
      setView(previous);
    } else if (dirty) ask(true);
    else onBack();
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
  function screen() {
    if (typeof page !== "string") {
      if ("preset" in page) {
        if (!session)
          return (
            <Empty action={<Button onClick={back}>Back</Button>}>
              Session unavailable.
            </Empty>
          );
        return (
          <>
            <Heading title={session.title} back={back} busy={busy} />
            <SessionDetail
              staff={staff}
              session={session}
              open={go}
              busy={busy}
              start={go}
              edit={(next) => {
                change(next);
                viewPlan();
              }}
            />
          </>
        );
      }
      if ("i" in page)
        return (
          <Detail
            choice={page}
            select={(choice) => setView({ page: choice })}
            actions={actions}
            editor={editor}
            back={back}
            viewPlan={viewPlan}
            start={go}
          />
        );
      return (
        <TimedSkate
          skate={page}
          editor={editor}
          back={back}
          logged={() => go("log", true)}
        />
      );
    }
    const titles = {
      plan: title,
      shared: "Shared practice",
      missing: "Drill unavailable",
    };
    return (
      <>
        {page === "missing" || page === "plan" || page === "shared" ? (
          <Heading title={titles[page]} back={back} busy={busy}>
            {page === "shared" && state.shared.length > 0 && (
              <Button variant="quiet" onClick={viewPlan}>
                {planName}
              </Button>
            )}
          </Heading>
        ) : (
          <TrainingHeader
            surface="onice"
            staff={staff}
            title={
              staff
                ? goalie
                  ? "Goalie practice"
                  : "OnIce practice"
                : goalie
                  ? "Goalie training"
                  : undefined
            }
            tab={page}
            back={back}
            busy={busy}
            plan={planName}
            count={plan.drills.length}
            viewPlan={viewPlan}
            browse={(next) => go(next, true)}
          />
        )}
        {page === "skills" && (
          <IceSkills
            goalie={goalie}
            filters={skills}
            change={filterSkills}
            go={(next, detail) =>
              props.explore?.(
                { ...skills, role: goalie ? "goalie" : "skater" },
                next,
                detail,
              )
            }
          />
        )}
        {page === "sessions" && (
          <SessionLibrary
            goalie={goalie}
            actions={
              goalie &&
              (props.goalieReview || props.offIce) && (
                <div className="hp-actions">
                  {props.goalieReview && (
                    <Button disabled={busy} onClick={props.goalieReview}>
                      Goalie review
                    </Button>
                  )}
                  {props.offIce && (
                    <Button disabled={busy} onClick={props.offIce}>
                      TrainAway
                    </Button>
                  )}
                </div>
              )
            }
            filters={filter}
            change={filterSessions}
            choose={(preset) => go({ preset })}
          />
        )}
        {page === "library" && (
          <Library
            goalie={goalie}
            filters={filters}
            change={changeFilters}
            actions={actions}
            favorites={state.favorites}
          />
        )}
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
        {!staff && page === "log" && (
          <Log editor={editor} open={go} viewPlan={viewPlan} />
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
        {page === "missing" && (
          <Empty
            action={
              <Button onClick={() => go("library")}>Browse drills</Button>
            }
          >
            Choose another drill.
          </Empty>
        )}
      </>
    );
  }
  return (
    <div className="app-content hone-practice" ref={root} tabIndex={-1}>
      <link rel="stylesheet" href={styles} precedence="hone-practice" />
      <DrillJerseys.Provider
        value={{ self: staff ? undefined : props.state.self?.number }}
      >
        {screen()}
      </DrillJerseys.Provider>
      {leaving && (
        <ConfirmDialog
          title="Discard unsaved changes?"
          confirm="Discard"
          tone="danger"
          onConfirm={onBack}
          onClose={() => ask(false)}
        />
      )}
    </div>
  );
}

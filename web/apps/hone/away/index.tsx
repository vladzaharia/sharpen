import { useLayoutEffect, useRef, useState } from "react";
import { Button, Empty, toast } from "../../../../packages/ui/src";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import type { Exercise } from "../../../../src/training/away/catalog";
import {
  currentSet,
  exercise,
  routine,
  type StrengthChange,
} from "../../../../src/training/away/session";
import type { HubData } from "../data";
import { stopPlayback, ToggleGroup } from "../lesson";
import { DrillStyles, Heading } from "../practice/drill";
import practiceStyles from "../practice/practice.css?url";
import styles from "./away.css?url";
import { Exercises, type Filters, Log, Workouts } from "./library";
import { Preview, Save, Workout } from "./training";

type Props = {
  data: HubData;
  receivedAt: number;
  staff: boolean;
  busy: boolean;
  detail?: string;
  send: (change: StrengthChange) => Promise<boolean>;
  onBack: () => void;
};
type View = { key?: string; top: number; focus?: string };
type Role = Exercise["role"];

function position({ detail: key, data, staff }: Props): Role {
  if (key === "goalie" || key === "skater") return key;
  const plan =
    key === "active"
      ? currentSet(data.practice.strength)?.plan
      : key && routine(key);
  return plan ? plan.role : trainingPosition(data, staff);
}
export function TrainAway(props: Props) {
  const { data, detail, busy, send, onBack } = props;
  const state = data.practice.strength ?? { saved: [], log: [] };
  const active = currentSet(state);
  const [role, chooseRole] = useState(() => position(props));
  const [tab, show] = useState(
    detail === "log"
      ? 2
      : detail === "exercises" || exercise(detail ?? "")
        ? 1
        : 0,
  );
  const [filters, changeFilters] = useState<Filters>({});
  const [view, set] = useState<View>(() => ({
    key:
      detail && !["skater", "goalie", "log", "exercises"].includes(detail)
        ? detail
        : undefined,
    top: 0,
  }));
  const history = useRef<View[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const { key } = view;
  const plan = key && key !== "active" ? routine(key) : undefined;
  useLayoutEffect(() => {
    const content = root.current;
    content?.closest(".app-page")?.scrollTo(0, view.top);
    const target =
      view.focus &&
      Array.from(content?.querySelectorAll("button") ?? []).find(
        (b) => b.textContent === view.focus,
      );
    (target || content)?.focus({ preventScroll: true });
  }, [view]);
  function open(to: string) {
    stopPlayback();
    history.current.push({
      key,
      top: root.current?.closest(".app-page")?.scrollTop ?? 0,
      focus: document.activeElement?.textContent ?? undefined,
    });
    set({ key: to, top: 0 });
  }
  function browse(section: number) {
    stopPlayback();
    history.current = [];
    show(section);
    set({ top: 0 });
  }
  function back() {
    stopPlayback();
    const prior = history.current.pop();
    if (prior) set(prior);
    else onBack();
  }
  function change(move: StrengthChange["move"], key: string) {
    return send({ op: "strength", move, key });
  }
  const actions = { busy, open, change, back };
  function save(x: Exercise) {
    return <Save {...actions} x={x} saved={state.saved.includes(x.id)} />;
  }
  function screen() {
    if (key === "active" && active)
      return (
        <Workout
          {...actions}
          step={active}
          receivedAt={props.receivedAt}
          now={data.now}
          save={save(active.x)}
          done={(logged) => {
            if (logged) toast("Workout logged", "success");
            chooseRole(active.plan.role);
            browse(logged ? 2 : 0);
          }}
        />
      );
    if (plan)
      return (
        <>
          <Heading title={plan.title} back={back} busy={busy}>
            {plan.moves.length === 1 && plan.moves[0] && save(plan.moves[0])}
          </Heading>
          <Preview {...actions} plan={plan} active={active} />
        </>
      );
    if (key && key !== "active")
      return (
        <>
          <Heading title="Workout unavailable" back={back} busy={busy} />
          <Empty
            action={<Button onClick={() => browse(0)}>Browse workouts</Button>}
          >
            Choose another workout.
          </Empty>
        </>
      );
    return (
      <>
        <Heading title="Off-ice training" back={back} busy={busy} />
        {active && (
          <div className="hp-line ha-resume">
            <div>
              <strong>{active.plan.title}</strong>
              <span className="hp-meta">
                {active.x.title !== active.plan.title && `${active.x.title} · `}
                Set {active.n} of {active.x.sets}
              </span>
            </div>
            <Button variant="primary" onClick={() => open("active")}>
              Resume workout
            </Button>
          </div>
        )}
        <div className="ha-tabs">
          <ToggleGroup
            label="Off-ice training"
            labels={["Workouts", "Exercises", "Log"]}
            active={tab}
            set={show}
          />
          {tab !== 2 && (
            <ToggleGroup
              label="Position"
              labels={["Skater", "Goalie"]}
              active={Number(role === "goalie")}
              set={(i) => {
                const next = i ? "goalie" : "skater";
                if (role !== next) {
                  chooseRole(next);
                  changeFilters({
                    saved: filters.saved,
                    expanded: filters.expanded,
                  });
                }
              }}
            />
          )}
        </div>
        {tab === 0 ? (
          <Workouts role={role} open={open} />
        ) : tab === 1 ? (
          <Exercises
            role={role}
            state={state}
            open={open}
            filters={filters}
            change={changeFilters}
          />
        ) : (
          <Log
            state={state}
            busy={busy}
            forget={(id) => change("forget", id)}
            open={open}
            browse={() => show(0)}
          />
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
      <link rel="stylesheet" href={styles} precedence="hone-away" />
      {screen()}
    </div>
  );
}

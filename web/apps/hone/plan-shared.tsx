import { Copy, History, Layers, Play, Route, Users } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Action,
  Actions,
  Band,
  Button,
  ConfirmDialog,
  Plate,
  Poster,
} from "../../../packages/ui/src";
import {
  DRILLS,
  NO_SHARED_PLANS,
  SHARED_PLANS,
  START_SESSION,
} from "../../../src/copy";
import type { SharedSkate } from "../../../src/team/coaching/practice-api";
import { PageBack } from "../../shell/back";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { stamp } from "../../team/format";
import css from "./library.css?url";
import { GonePage } from "./library-session";
import { useSide } from "./library-side";
import { Strip } from "./library-strip";
import { drillsOf, groupWord } from "./library-words";
import { HeavyName } from "./on-ice";
import planCss from "./plan.css?url";
import {
  duration,
  type Editor,
  label,
  type OpenDrill,
  planned,
  type Skate,
  WARM_UP,
} from "./practice/session";

/** The sessions that name you, and the ones you share yourself. */
export function SharedPage({
  title,
  editor,
  side,
  open,
  viewPlan,
  library,
  log,
  start,
  replace,
  copy,
  back,
}: Listed & {
  /** The menu's own word for the ice drills. */
  title: string;
  side: ReactNode;
  viewPlan: () => void;
  library: () => void;
  log: () => void;
  back: () => void;
}) {
  const { state, staff, busy } = editor;
  const wide = useSide();
  useTop(state.shared.length ? "accent" : "steel");
  if (!state.shared.length)
    return (
      <GonePage
        name={SHARED_PLANS}
        title={NO_SHARED_PLANS}
        sign={<Users />}
        art="plan"
        action="View plan"
        go={viewPlan}
        back={back}
        side={side}
        also={[
          { name: DRILLS, sign: <Route />, go: library },
          ...(staff
            ? []
            : [{ name: "Training log", sign: <History />, go: log }]),
        ]}
      />
    );
  return (
    <article className="hone-library">
      <Styles href={css} />
      <Styles href={planCss} />
      <PageBack onBack={back} disabled={busy} />
      {side}
      <Band
        paint="accent"
        className="hone-library__top"
        sign={<Users />}
        name={<HeavyName name={title} />}
      >
        <Poster as="h1" lines={[SHARED_PLANS]} cap={0.2} />
        {!wide && (
          <Actions>
            <Action sign={<Layers />} disabled={busy} onClick={viewPlan}>
              View plan
            </Action>
          </Actions>
        )}
      </Band>
      <SharedList {...{ editor, open, start, replace, copy }} />
    </article>
  );
}

type Listed = {
  editor: Editor;
  open: OpenDrill;
  start: (skate: Skate) => void;
  /** A plan already stands: copying takes its place. */
  replace: boolean;
  copy: (id: string) => void;
};

function SharedList({ editor, open, start, replace, copy }: Listed) {
  const { state, busy, send } = editor;
  const [asked, ask] = useState<SharedSkate>();
  const names = (plan: SharedSkate) =>
    plan.participants
      .map((p, index) => label(p) + (plan.goalie && !index ? " (G)" : ""))
      .join(", ");
  return (
    <>
      <div className="hone-library__list">
        <ul className="hone-library__rows">
          {state.shared.map((plan) => {
            const { id, owner, mine, at, people, goalie, minutes } = plan;
            const drills = drillsOf(plan.drills, plan);
            const free = minutes - planned(plan.drills);
            return (
              <li key={id} className="hone-plan__shared">
                <h2>{mine ? "Shared by you" : `Shared by ${owner}`}</h2>
                <em>
                  {minutes} <small>min</small>
                </em>
                <Strip drills={drills} open={open} />
                {plan.participants.length > 0 && (
                  <ul className="hone-plan__people">
                    {plan.participants.map((p, index) => (
                      <li key={p.id}>
                        <Plate
                          number={p.number}
                          letter={goalie && !index ? "G" : undefined}
                          size={34}
                        />
                        <b>{p.name}</b>
                      </li>
                    ))}
                  </ul>
                )}
                <p>
                  {!plan.participants.length && (
                    <b>{groupWord(people, goalie)}</b>
                  )}
                  <span>{drills.map(({ x }) => x.title).join(", ")}</span>
                  <small>
                    {duration(plan.drills)} min of drills, {WARM_UP} min for
                    warm-up and resets{free > 0 && `, ${free} min free`}
                  </small>
                  <small>{stamp(at, Date.now() / 1000)}</small>
                </p>
                <div className="hone-plan__do">
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() =>
                      start({
                        shareId: id,
                        drills: plan.drills,
                        people,
                        goalie,
                        participants: plan.participants.map((p) => p.id),
                      })
                    }
                  >
                    <Play aria-hidden />
                    {START_SESSION}
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => (replace ? ask(plan) : copy(id))}
                  >
                    <Copy aria-hidden />
                    Copy to plan
                  </Button>
                  {mine && (
                    <Button
                      disabled={busy}
                      onClick={() => send({ op: "unshare", id })}
                    >
                      Stop sharing
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {asked && state.shared.some((s) => s.id === asked.id) && (
        <ConfirmDialog
          title="Replace your plan?"
          confirm="Copy to plan"
          busy={busy}
          onClose={() => ask(undefined)}
          onConfirm={() => {
            ask(undefined);
            copy(asked.id);
          }}
        >
          <p>
            {names(asked)}, {asked.minutes} min
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** The same sessions in a sheet over OnIce Training. */
export function SharedSheet(props: Listed) {
  if (!props.editor.state.shared.length)
    return <p className="hone-plan__none">{NO_SHARED_PLANS}</p>;
  return (
    <div className="hone-library hone-plan" data-plan="">
      <Styles href={css} />
      <Styles href={planCss} />
      <SharedList {...props} />
    </div>
  );
}

import { Copy, Play } from "lucide-react";
import { useState } from "react";
import { Button, ConfirmDialog, Plate } from "../../../packages/ui/src";
import { NO_SHARED_PLANS, START_SESSION } from "../../../src/copy";
import type { SharedSkate } from "../../../src/team/coaching/practice-api";
import { Styles } from "../../shell/styles";
import { stamp } from "../../team/format";
import css from "./library.css?url";
import { Strip } from "./library-strip";
import { drillsOf, groupWord } from "./library-words";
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
export function SharedList({
  editor,
  open,
  start,
  replace,
  copy,
}: {
  editor: Editor;
  open: OpenDrill;
  start: (skate: Skate) => void;
  /** A plan already stands: copying takes its place. */
  replace: boolean;
  copy: (id: string) => void;
}) {
  const { state, busy, send } = editor;
  const [asked, ask] = useState<SharedSkate>();
  if (!state.shared.length)
    return <p className="hone-plan__none">{NO_SHARED_PLANS}</p>;
  const names = (plan: SharedSkate) =>
    plan.participants
      .map((p, index) => label(p) + (plan.goalie && !index ? " (G)" : ""))
      .join(", ");
  return (
    <div className="hone-library hone-plan">
      <Styles href={css} />
      <Styles href={planCss} />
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
    </div>
  );
}

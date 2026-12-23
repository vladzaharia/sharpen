import { Layers, Pencil, Play, TrafficCone } from "lucide-react";
import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  useState,
} from "react";
import {
  Action,
  Actions,
  Band,
  Button,
  Climb,
  Poster,
} from "../../../packages/ui/src";
import { START_SESSION } from "../../../src/copy";
import { effortLabels, levels } from "../../../src/training/platform";
import type { quickSessions } from "../../../src/training/sessions";
import { goalieSessionPace } from "../../../src/training/summary";
import { PageBack } from "../../shell/back";
import { Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { DrillStill } from "./film";
import css from "./library.css?url";
import { DimRink, useSide } from "./library-side";
import { drillsOf, groupWord, posterLines } from "./library-words";
import type { Draft, DrillChoice, OpenDrill, Skate } from "./practice/session";
import { ToWatch } from "./watch";
import { iceOffer, iceSession } from "./watch-plan";

/** One session: every drill as deep as it is long, and Start under the thumb. */
export function SessionPage({
  staff,
  session,
  open,
  edit,
  start,
  back,
  library,
  busy,
  side,
  peek,
}: {
  side: ReactNode;
  /** The pane with one drill playing; `plan` leads back to the plan. */
  peek: (drill: DrillChoice, plan: () => void) => ReactNode;
  staff: boolean;
  session: (typeof quickSessions)[number];
  open: OpenDrill;
  edit: (draft: Draft) => void;
  start: (skate: Skate) => void;
  back: () => void;
  library: () => void;
  busy: boolean;
}) {
  useTop("accent");
  const { drills, setup, work, rating, title } = session;
  const { people, minutes, goalie } = setup;
  const skated = drillsOf(drills, setup);
  const wide = useSide();
  // Where there is a pane, the first drill plays in it until the plan is asked for.
  const [chosen, choose] = useState<number | null>(0);
  const playing = wide && chosen !== null ? skated[chosen] : undefined;
  return (
    <article className="hone-library">
      <Styles href={css} />
      <PageBack onBack={back} disabled={busy} />
      {playing ? (
        <Touches of={`drill-${chosen}`} title={playing.x.title}>
          {peek(playing, () => choose(null))}
        </Touches>
      ) : (
        side
      )}
      <Band
        paint="accent"
        className="hone-library__top"
        sign={<TrafficCone />}
        name={groupWord(people, goalie)}
        action={
          <Climb as="span">
            <b className="hone-library__min">{minutes} min</b>
          </Climb>
        }
      >
        <Poster as="h1" lines={posterLines(title)} cap={0.24} />
        <ul className="hone-library__facts">
          <li>{levels[rating.difficulty]}</li>
          <li>{effortLabels[rating.intensity]} intensity</li>
          {goalie && <li>{goalieSessionPace(drills)}</li>}
        </ul>
        <ol className="hone-library__down" aria-label="Drills">
          {skated.map(({ i, x }, at) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: a drill may stand twice in one session, and the order never changes.
              key={`${i} ${at}`}
              className="hone-library__deep"
              style={{ "--m": x.minutes, "--at": at } as CSSProperties}
            >
              <DrillStill drill={x} />
              <button
                type="button"
                aria-label={`${x.title}, ${x.minutes} min`}
                aria-current={playing && at === chosen ? "true" : undefined}
                onClick={() => (wide ? choose(at) : open({ i, x }))}
              />
              <span className="hone-library__tag" aria-hidden>
                <span>
                  {x.title}
                  <small>{x.skill}</small>
                </span>
                <b>
                  {x.minutes} <small>min</small>
                </b>
              </span>
            </li>
          ))}
        </ol>
        {minutes > work && (
          <p className="hone-library__rest">
            {minutes - work} min for warm-up and resets
          </p>
        )}
        <div className="hone-library__foot">
          <Button
            variant="primary"
            size="big"
            disabled={busy}
            onClick={() => start({ people, goalie, drills, participants: [] })}
          >
            <Play aria-hidden />
            {START_SESSION}
          </Button>
        </div>
        <Actions>
          <Action
            sign={<Pencil />}
            disabled={busy}
            onClick={() =>
              edit({ op: "edit", setup, drills, participants: [] })
            }
          >
            Edit plan
          </Action>
          <Action sign={<Layers />} disabled={busy} onClick={library}>
            Library
          </Action>
        </Actions>
        <ToWatch
          create={(self) =>
            iceOffer(iceSession(title, drills, people, goalie), self)
          }
        />
      </Band>
    </article>
  );
}

/** A session or a drill that is no longer there. */
export function GonePage({
  name = "Drill library",
  sign,
  title,
  action,
  go,
  back,
  also,
  side,
}: {
  name?: string;
  sign: ReactElement;
  title: string;
  action: string;
  go: () => void;
  back: () => void;
  also: { name: string; sign: ReactElement; go: () => void }[];
  side: ReactNode;
}) {
  useTop("steel");
  return (
    <article className="hone-library">
      <Styles href={css} />
      <PageBack onBack={back} />
      {side}
      <Band paint="steel" className="hone-library__top" sign={sign} name={name}>
        <DimRink />
        <Poster as="h1" lines={posterLines(title)} cap={0.24} />
        <div className="hone-library__gone">
          <Button variant="primary" size="big" onClick={go}>
            {action}
          </Button>
          <Actions>
            {also.map(({ name, sign, go }) => (
              <Action key={name} sign={sign} onClick={go}>
                {name}
              </Action>
            ))}
          </Actions>
        </div>
      </Band>
    </article>
  );
}

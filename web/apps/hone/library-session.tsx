import { Layers, Pencil, Play, TrafficCone } from "lucide-react";
import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  useRef,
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
import { DRILLS, START_SESSION } from "../../../src/copy";
import { effortLabels, levels } from "../../../src/training/platform";
import type { quickSessions } from "../../../src/training/sessions";
import { goalieSessionPace } from "../../../src/training/summary";
import { PageBack } from "../../shell/back";
import { Gone } from "../../shell/gone";
import { Touches } from "../../shell/side";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { Bare, type Kind } from "./empty/art";
import { DrillStill } from "./film";
import css from "./library.css?url";
import { DimRink, useSide } from "./library-side";
import { drillsOf, groupWord, posterLines } from "./library-words";
import type { Draft, DrillChoice, OpenDrill, Skate } from "./practice/session";
import { ToWatch } from "./watch";
import { iceOffer, iceSession } from "./watch-plan";

/** One session: every drill as deep as it is long, and Start under the thumb. */
export function SessionPage({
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
  // The first drill is a suggestion in the side pane. Only keep a drill
  // below the session after a turn if someone actually chose or used it.
  const [picked, choose] = useState<number | null>();
  const chosen = picked === undefined ? (wide ? 0 : null) : picked;
  const playing = chosen === null ? undefined : skated[chosen];
  const list = useRef<HTMLOListElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  function close() {
    if (!wide)
      list.current?.querySelector<HTMLButtonElement>("[aria-current]")?.focus();
    choose(null);
  }
  return (
    <article className="hone-library">
      <Styles href={css} />
      <PageBack onBack={back} disabled={busy} />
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
        <ol ref={list} className="hone-library__down" aria-label="Drills">
          {skated.map(({ i, x }, at) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: a drill may stand twice in one session, and the order never changes.
              key={`${i} ${at}`}
              className="hone-library__deep"
              data-current={(playing && at === chosen) || undefined}
              style={{ "--m": x.minutes, "--at": at } as CSSProperties}
            >
              <DrillStill drill={x} />
              <button
                type="button"
                aria-label={`${x.title}, ${x.minutes} min`}
                aria-current={playing && at === chosen ? "true" : undefined}
                onClick={() => {
                  if (wide) choose(at);
                  else if (at === chosen) {
                    preview.current
                      ?.querySelector("button")
                      ?.focus({ preventScroll: true });
                    preview.current?.scrollIntoView({ block: "start" });
                  } else open({ i, x });
                }}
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
            {DRILLS}
          </Action>
        </Actions>
        <ToWatch
          create={(self) =>
            iceOffer(iceSession(title, drills, people, goalie), self)
          }
        />
      </Band>
      {playing ? (
        <Touches below of={`drill-${chosen}`} title={playing.x.title}>
          <div
            ref={preview}
            onFocusCapture={() => choose(chosen)}
            onPointerDownCapture={() => choose(chosen)}
          >
            {peek(playing, close)}
          </div>
        </Touches>
      ) : (
        side
      )}
    </article>
  );
}

/** A session or a drill that is no longer there. */
export function GonePage({
  name = DRILLS,
  sign,
  title,
  action,
  go,
  back,
  also,
  side,
  art,
}: {
  /** The place's own picture where nothing has gone, only nothing is there yet. */
  art?: Kind;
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
        {art ? <Bare of={art} /> : <DimRink />}
        <Gone as="h1" lines={posterLines(title)} action={action} go={go}>
          <Actions>
            {also.map(({ name, sign, go }) => (
              <Action key={name} sign={sign} onClick={go}>
                {name}
              </Action>
            ))}
          </Actions>
        </Gone>
      </Band>
    </article>
  );
}

import { Check, ClipboardList, Repeat } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import {
  Action,
  Actions,
  Band,
  Button,
  Climb,
  Poster,
} from "../../../packages/ui/src";
import { celly } from "../../../packages/ui/src/celly";
import { quickSessions } from "../../../src/training/sessions";
import { PageBack } from "../../shell/back";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { DrillStill } from "./film";
import { SaveWorkout } from "./health";
import css from "./library.css?url";
import { drillsOf } from "./library-words";
import type { Skate } from "./practice/session";

/** The session that was just put in the log. */
export function RunnerDone({
  skate,
  finished,
  done = skate.drills.length,
  entry,
  side,
  back,
  again,
  log,
}: {
  skate: Skate;
  finished: number;
  /** How many of its drills, from the first. */
  done?: number;
  entry?: ComponentProps<typeof SaveWorkout>["entry"];
  side: ReactNode;
  back: () => void;
  again: () => void;
  log: () => void;
}) {
  useTop("snow");
  const drills = drillsOf(skate.drills.slice(0, done), skate);
  const session = quickSessions.find(
    (s) => String(s.drills) === String(skate.drills),
  );
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    const drills = page.current?.querySelector("ol");
    if (drills) celly(drills, { kind: "target" });
  }, []);
  return (
    <article className="hone-library" ref={page}>
      <Styles href={css} />
      <PageBack onBack={back} />
      {side}
      <Band
        paint="snow"
        className="hone-library__top"
        sign={<Check />}
        name={session?.title ?? drills[0]?.x.title}
        action={
          <Climb as="span">
            <b className="hone-library__min">In the log</b>
          </Climb>
        }
      >
        <Poster as="h1" lines={[`${finished} min`]} cap={0.3} />
        <ol className="hone-library__down" aria-label="Drills">
          {drills.map(({ i, x }, at) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: a drill may stand twice, and what was done never changes.
              key={`${i} ${at}`}
              className="hone-library__deep"
              style={{ "--m": x.minutes, "--at": at } as CSSProperties}
            >
              <DrillStill drill={x} />
              <span className="hone-library__tag">
                <Check className="hone-library__done" aria-hidden />
                <span>{x.title}</span>
                <b>
                  {x.minutes}
                  <span className="sr-only"> min</span>
                </b>
              </span>
            </li>
          ))}
        </ol>
        <div className="hone-library__foot">
          <Button size="big" variant="primary" onClick={back}>
            Done
          </Button>
          {entry && <SaveWorkout kind="hockey" entry={entry} />}
        </div>
        <Actions>
          <Action sign={<Repeat />} onClick={again}>
            Again
          </Action>
          <Action sign={<ClipboardList />} onClick={log}>
            Log
          </Action>
        </Actions>
      </Band>
    </article>
  );
}

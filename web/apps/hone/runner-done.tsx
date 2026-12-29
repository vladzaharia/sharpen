import { Check, ClipboardList, Repeat } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Action,
  Actions,
  Band,
  Button,
  Poster,
} from "../../../packages/ui/src";
import { celly } from "../../../packages/ui/src/celly";
import { TRAINING_TITLES } from "../../../src/copy";
import { quickSessions } from "../../../src/training/sessions";
import { PageBack } from "../../shell/back";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { plural } from "../../team/format";
import { DrillStill } from "./film";
import { SaveWorkout } from "./health";
import { HowFailed, HowFields, useRemark } from "./how";
import css from "./library.css?url";
import { drillsOf, posterLines } from "./library-words";
import { PlanNoteField, usePlanNote } from "./plan-note";
import type { Editor, Skate } from "./practice/session";
import runnerCss from "./runner.css?url";

/** The session that was just put in the log. */
export function RunnerDone({
  skate,
  finished,
  done = skate.drills.map((_, at) => at),
  editor,
  side,
  back,
  again,
  log,
}: {
  skate: Skate;
  finished: number;
  /** Which of its drills, by place. */
  done?: number[];
  editor: Editor;
  side: ReactNode;
  back: () => void;
  again: () => void;
  log: () => void;
}) {
  useTop("snow");
  // The one just logged, held: another may be logged elsewhere meanwhile.
  const [id] = useState(() => editor.state.log[0]?.id);
  const entry = editor.state.log.find((session) => session.id === id);
  const how = useRemark(editor, entry);
  // A refused write stays here, with the words still in the fields.
  const note = usePlanNote(editor);
  // A Captain keeps the note here; a player has the log's note above.
  const noting = editor.staff && !!editor.state.plan;
  const leave = async (next: () => void) => {
    if ((await how.save()) && (!noting || (await note.save()))) next();
  };
  const drills = drillsOf(
    done.flatMap((at) => skate.drills[at] ?? []),
    skate,
  );
  const session = quickSessions.find(
    (s) => String(s.drills) === String(drills.map(({ i }) => i)),
  );
  const only = drills.length === 1 ? drills[0]?.x.title : undefined;
  const name =
    session?.title ??
    only ??
    (drills.length ? plural(drills.length, "drill") : TRAINING_TITLES.onice);
  const page = useRef<HTMLElement>(null);
  useEffect(() => {
    const drills = page.current?.querySelector("ol");
    if (drills) celly(drills, { kind: "target" });
  }, []);
  return (
    <article className="hone-library" ref={page}>
      <Styles href={css} />
      <Styles href={runnerCss} />
      <PageBack onBack={back} />
      {side}
      <Band
        paint="snow"
        className="hone-library__top"
        sign={<Check />}
        name="In the log"
      >
        <p className="hone-library__spent">{finished} min</p>
        <Poster as="h1" lines={posterLines(name)} cap={0.14} />
        {drills.length > 0 && (
          <div className="hone-drills hone-library__did">
            <ol
              className="hone-drills__row"
              aria-label="Drills"
              data-whole
              style={
                { "--across": Math.min(drills.length, 3) } as CSSProperties
              }
            >
              {drills.map(({ i, x }, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: what was done never changes.
                <li key={`${i} ${at}`}>
                  <div>
                    <DrillStill drill={x} />
                    <Check aria-hidden />
                  </div>
                  {x.title !== name && (
                    <>
                      <p className="hone-drills__name">{x.title}</p>
                      <small>{x.minutes} min</small>
                    </>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
        {entry && <HowFields how={how} />}
        {noting && <PlanNoteField of={note} />}
        <div className="hone-library__foot hone-runner__foot">
          <HowFailed how={how} />
          <Button
            size="big"
            variant="primary"
            wide
            disabled={editor.busy}
            onClick={() => void leave(back)}
          >
            <Check aria-hidden />
            Done
          </Button>
          {entry && <SaveWorkout kind="hockey" entry={entry} />}
        </div>
        <Actions>
          <Action sign={<Repeat />} onClick={() => void leave(again)}>
            Again
          </Action>
          <Action sign={<ClipboardList />} onClick={() => void leave(log)}>
            Log
          </Action>
        </Actions>
      </Band>
    </article>
  );
}

import { Rotate3D } from "lucide-react";
import { useState } from "react";
import { Button, IconButton } from "../../../../packages/ui/src";
import type { Exercise } from "../../../../src/training/away/catalog";
import { ReplayControls } from "../lesson/lesson";
import { usePlayback } from "../lesson/playback";
import { LessonStyles } from "../lesson/styles";
import { Figure } from "./figure";

const frames = ["Start", "Move", "Finish"] as const;
const model = { decision: 50, duration: 4 };

export function Demo({ exercise: x }: { exercise: Exercise }) {
  const [slow, speed] = useState(false);
  const [other, angle] = useState(false);
  const playback = usePlayback(model, slow);
  const { stage, time, seek } = playback;
  const step = time < 25 ? 0 : time < 75 ? 1 : 2;
  return (
    <div className="hone-lesson">
      <LessonStyles />
      <fieldset aria-label="Movement demo" ref={stage} className="hone-board">
        <Figure
          id={x.id}
          time={time}
          other={other}
          label={`${x.title} · ${frames[step]}`}
        />
        <ReplayControls
          playback={playback}
          label="Movement"
          step={frames[step]}
          {...model}
        />
        <div className="hone-tools">
          <fieldset className="hone-steps" aria-label="Jump to position">
            {frames.map((text, i) => (
              <Button
                key={text}
                aria-current={i === step ? "step" : undefined}
                onClick={() => seek(i * 50)}
              >
                {text}
              </Button>
            ))}
          </fieldset>
          <Button
            variant="quiet"
            aria-label="Half speed"
            aria-pressed={slow}
            onClick={() => speed(!slow)}
          >
            {slow ? "0.5×" : "1×"}
          </Button>
          <IconButton
            label="Change angle"
            aria-pressed={other}
            variant="quiet"
            onClick={() => angle(!other)}
          >
            <Rotate3D size={20} aria-hidden />
          </IconButton>
        </div>
        <div className="hone-cue" aria-live="polite" aria-atomic="true">
          {x.steps.map((cue, i) => (
            <p key={cue} aria-hidden={i !== step}>
              {cue}
            </p>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

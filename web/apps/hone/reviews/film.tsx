import { type Ref, useContext, useLayoutEffect, useRef } from "react";
import { Crest, type CrestTeam } from "../../../../packages/ui/src";
import { type Metric, topics } from "../../../../src/team/coaching/topics";
import { motion, type Scene } from "../../../../src/training/motion";
import { clubDay } from "../club-zone";
import {
  DrillReel,
  DrillRuler,
  FilmMoments,
  FilmStill,
  highlightStill,
  momentStills,
  useFilm,
  useStills,
} from "../film";
import { Clip } from "../film/clip";
import { usePlainClips } from "../film/plain";
import { usePlayback } from "../lesson/playback";
import { dateName } from "../one/dates";
import { stamps } from "../replay/clock";
import { AngleContext } from "../replay/context";
import { type Seen, useRecorded } from "../review/clips";
import type { ReviewProps } from "../review/model";
import type { FilmDate } from "./model";

/** The clip that is watched, large, with its neighbors at the end of its time. */
export function Film({
  clips,
  clip,
  habit,
  load,
  step,
  stage,
}: {
  clips: Seen[];
  clip: Seen;
  habit: Metric;
  load: ReviewProps["clip"];
  step: (clip: Seen) => void;
  stage: Ref<HTMLElement>;
}) {
  const angles = useContext(AngleContext);
  const plain = usePlainClips(load);
  const { start, decision, sequence } = clip.moment;
  const length = clip.plain ? plain.lengths[clip.id] : undefined;
  const end = length ? start + length : clip.moment.end;
  const tape = useFilm(
    {
      id: clip.film,
      start,
      end,
      camera: clip.plain || clip.net ? "net" : undefined,
    },
    decision,
  );
  // A file that was asked to play goes on when its length is known.
  const now = clip.id;
  const last = useRef({ now, tape });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { now, tape };
    if (before.now === now && before.tape !== tape && before.tape.state.playing)
      tape.play();
  }, [now, tape]);
  const recorded = useRecorded(clip, habit);
  const { near, pictures } = useStills(momentStills(clip.item));
  const parts = sequence && { ...sequence, decision };
  return (
    <AngleContext value={clip.plain ? plain.angles : angles}>
      <Clip
        film={tape}
        label={`${clubDay(clip.row.at)}, ${dateName(clip.row)}`}
        picture={pictures.decision ?? pictures.before}
        near={near}
        draws={clip.plain}
        stand={stage}
        step={
          clips.length > 1
            ? {
                index: clips.indexOf(clip),
                count: clips.length,
                go: (index) => {
                  const next = clips[index];
                  if (next) step(next);
                },
              }
            : undefined
        }
        recorded={recorded}
        print={clip.moment.print}
      >
        {parts && (
          <FilmMoments
            film={tape}
            moment={parts}
            times={stamps([parts.before, parts.decision, parts.after])}
            plain
          />
        )}
      </Clip>
    </AngleContext>
  );
}

/** The drill of the habit, drawn, from edge to edge of the field. */
export function DrillFilm({ habit }: { habit: Metric }) {
  const scene = motion[topics[habit].scheme]?.show;
  return scene ? <Drawn scene={scene} /> : null;
}

function Drawn({ scene }: { scene: Scene }) {
  const playback = usePlayback(scene, false);
  return (
    <div className="hone-reviews__reel">
      <DrillReel scene={scene} playback={playback} bleed plays />
      <DrillRuler
        scene={scene}
        playback={playback}
        label="Time of the play"
        bleed
      />
    </div>
  );
}

export function Still({ clip }: { clip: Seen }) {
  const { near, pictures } = useStills(momentStills(clip.item));
  return (
    <span ref={near} className="hone-date__still">
      <FilmStill
        film={{ id: clip.film }}
        at={clip.moment.decision}
        picture={pictures.decision ?? pictures.before}
        follows
      />
    </span>
  );
}

/** A date in the list: a picture of it, or whom it was against on the same
 * plate until there is one. */
export function DateStill({
  date: { clip, replay },
  crest,
}: {
  date: FilmDate;
  crest?: CrestTeam;
}) {
  const { near, pictures } = useStills<"before" | "decision">(
    clip
      ? momentStills(clip)
      : { decision: replay && highlightStill(replay, 0).picture },
  );
  const picture = pictures.decision ?? pictures.before;
  const film = clip?.reel ?? replay;
  return (
    <span ref={near} className="hone-reviews__still">
      {picture && film ? (
        <FilmStill
          film={{ id: film }}
          at={clip?.at ?? 0}
          picture={picture}
          follows
        />
      ) : (
        <span className="hone-still hone-reviews__plate">
          {crest && <Crest team={crest} size={44} decorative />}
        </span>
      )}
    </span>
  );
}

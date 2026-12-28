import { useContext, useLayoutEffect, useMemo, useRef } from "react";
import { REVIEWS } from "../../../../src/copy";
import { type Metric, topics } from "../../../../src/team/coaching/topics";
import { motion } from "../../../../src/training/motion";
import { clubDay } from "../club-zone";
import {
  DrillReel,
  DrillRuler,
  FilmMoments,
  FilmStill,
  momentStills,
  Playhead,
  useFilm,
  useStills,
} from "../film";
import { Clip } from "../film/clip";
import { usePlainClips } from "../film/plain";
import { usePlayback } from "../lesson/playback";
import { dateName } from "../one/dates";
import { stamps } from "../replay/clock";
import { AngleContext } from "../replay/context";
import { Rink } from "../review/band";
import { type Seen, useRecorded } from "../review/clips";
import type { ReviewProps } from "../review/model";

const NO_SCENE = { duration: 1, decision: 0 };

/** The clip on top, with the drill over it in the other half. */
export function Film({
  clips,
  clip,
  habit,
  todo,
  load,
  step,
}: {
  clips: Seen[];
  clip?: Seen;
  habit?: Metric;
  todo: boolean;
  load: ReviewProps["clip"];
  step: (clip: Seen) => void;
}) {
  const angles = useContext(AngleContext);
  const plain = usePlainClips(load);
  const { start = 0, decision = 0 } = clip?.moment ?? {};
  const length = clip?.plain ? plain.lengths[clip.id] : undefined;
  const end = length ? start + length : (clip?.moment.end ?? 1);
  const none = useMemo(() => {
    const film = new Playhead({ id: "", start, end }, decision);
    film.fail("gone");
    return film;
  }, [start, end, decision]);
  const tape = useFilm(
    {
      id: clip?.film ?? "",
      start,
      end,
      camera: clip?.plain || clip?.net ? "net" : undefined,
    },
    decision,
  );
  // A file that was asked to play goes on when its length is known.
  const now = clip?.id;
  const last = useRef({ now, tape });
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { now, tape };
    if (before.now === now && before.tape !== tape && before.tape.state.playing)
      tape.play();
  }, [now, tape]);
  const recorded = useRecorded(clip, habit ?? "onTime");
  const { near, pictures } = useStills(clip ? momentStills(clip.item) : {});
  const parts = clip?.moment.sequence && {
    ...clip.moment.sequence,
    decision: clip.moment.decision,
  };
  const scene = habit ? motion[topics[habit].scheme]?.show : undefined;
  const drawn = todo && scene;
  const playback = usePlayback(scene ?? NO_SCENE, false);
  const pauseDrill = playback.pause;
  useLayoutEffect(() => {
    if (!drawn) pauseDrill();
  }, [drawn, pauseDrill]);
  if (!clip && !drawn)
    return (
      <div className="hone-date__reel">
        <div className="hone-date__blank" data-waits>
          <Rink />
        </div>
      </div>
    );
  return (
    <div className="hone-date__reel">
      <AngleContext value={clip?.plain ? plain.angles : angles}>
        <Clip
          film={clip ? tape : none}
          label={
            clip ? `${clubDay(clip.row.at)}, ${dateName(clip.row)}` : REVIEWS
          }
          picture={pictures.decision ?? pictures.before}
          near={near}
          draws={!todo && clip?.plain}
          step={
            clip && clips.length > 1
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
          print={clip?.moment.print}
          hidden={!!drawn}
          over={
            drawn && (
              <div className="hone-date__drill">
                <DrillReel
                  key={habit}
                  scene={drawn}
                  playback={playback}
                  plays
                />
              </div>
            )
          }
          bar={
            drawn && (
              <DrillRuler
                scene={drawn}
                playback={playback}
                label="Time of the play"
                bleed
              />
            )
          }
        >
          {clip && parts && (
            <FilmMoments
              film={tape}
              moment={parts}
              times={stamps([parts.before, parts.decision, parts.after])}
              plain
            />
          )}
        </Clip>
      </AngleContext>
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

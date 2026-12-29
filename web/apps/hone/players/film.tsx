import { useContext, useLayoutEffect, useMemo, useRef } from "react";
import { topics } from "../../../../src/team/coaching/topics";
import { motion } from "../../../../src/training/motion";
import type { DateClip } from "../date/model";
import {
  DrillReel,
  DrillRuler,
  FilmMoments,
  momentStills,
  Playhead,
  useFilm,
  useStills,
} from "../film";
import { Clip } from "../film/clip";
import { usePlainClips } from "../film/plain";
import { usePlayback } from "../lesson/playback";
import type { Half } from "../one/half";
import { stamps } from "../replay/clock";
import { AngleContext } from "../replay/context";
import { Rink } from "../review/band";
import { useRecorded } from "../review/clips";
import type { ReviewProps } from "../review/model";

const NO_SCENE = { duration: 1, decision: 0 };

/** The clip on top of a player's page, with the drill over it in the other
 * half. */
export function PlayerFilm({
  clip,
  clips,
  habit = clip?.habit,
  half,
  label,
  load,
  step,
}: {
  clip?: DateClip;
  clips: readonly DateClip[];
  habit?: DateClip["habit"];
  half: Half;
  label: string;
  load: ReviewProps["clip"];
  step: (clip: DateClip) => void;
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
  const recorded = useRecorded(clip, clip?.habit ?? "onTime");
  const { near, pictures } = useStills(clip ? momentStills(clip.item) : {});
  const scene = habit ? motion[topics[habit].scheme]?.show : undefined;
  const drawn = half === "todo" && scene;
  const playback = usePlayback(scene ?? NO_SCENE, false);
  const pauseDrill = playback.pause;
  useLayoutEffect(() => {
    if (!drawn) pauseDrill();
  }, [drawn, pauseDrill]);
  if (!clip && !drawn)
    return (
      <div className="hone-date__reel">
        <div className="hone-date__blank">
          <Rink />
        </div>
      </div>
    );
  const place = clip ? clips.indexOf(clip) : 0;
  const parts = clip?.moment.sequence && {
    ...clip.moment.sequence,
    decision: clip.moment.decision,
  };
  return (
    <div className="hone-date__reel">
      <AngleContext value={clip?.plain ? plain.angles : angles}>
        <Clip
          film={clip ? tape : none}
          label={label}
          picture={pictures.decision ?? pictures.before}
          near={near}
          draws={half === "happened" && clip?.plain}
          step={
            clip && clips.length > 1
              ? {
                  index: place,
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
    </div>
  );
}

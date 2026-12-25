import { ChevronLeft, ChevronRight, Maximize } from "lucide-react";
import { useState } from "react";
import { IconButton } from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import type {
  LearningJump,
  Opportunity,
} from "../../../../src/team/coaching/learning-types";
import type { HoneData } from "../../../../src/team/coaching/view";
import { type Activity, previewDrill } from "../../../../src/training/practice";
import {
  DrillReel,
  DrillRuler,
  DrillStill,
  FilmRuler,
  FilmStill,
  Reel,
  useFilm,
} from "../film";
import { validScene } from "../lesson/geometry";
import { usePlayback } from "../lesson/playback";
import { replayClock } from "../replay/clock";

export type Moment = {
  film: { id: string; start: number; end: number };
  at: number;
  /** Opens the whole replay here. */
  jump: LearningJump;
};

/** The seconds of film this habit can show, newest recording first. */
export function moments(
  data: HoneData,
  card: Opportunity,
  recording?: string,
): Moment[] {
  const evidence = data.evidence;
  const findings = evidence
    ? [
        ...evidence.personal,
        ...evidence.team,
        ...evidence.matchups.flatMap((m) => m.findings),
        ...evidence.scouts.flatMap((s) => s.findings),
      ].filter((f) => f.key === card.key)
    : [];
  const found = new Map<string, Moment>();
  const add = (
    id: string,
    start: number,
    end: number,
    at: number,
    jump: LearningJump = { kind: "replay", id, at },
  ) => found.set(`${id}:${at}`, { film: { id, start, end }, at, jump });
  for (const sample of card.samples) {
    if (recording && sample.game !== recording) continue;
    const jump = sample.jump;
    if (jump?.kind === "replay")
      add(
        jump.id,
        jump.start ?? Math.max(0, jump.at - 4),
        jump.at + 4,
        jump.at,
        jump,
      );
    if (jump?.kind !== "clip") continue;
    const games = findings.flatMap((f) =>
      f.games.filter((g) => g.clips.some((c) => c.id === jump.watch)),
    );
    for (const clip of games.flatMap((g) => g.clips))
      if (clip.reel && clip.replay)
        add(clip.reel, clip.replay.start, clip.replay.end, clip.at);
  }
  return [...found.values()];
}

function drillOf(card: Opportunity) {
  return previewDrill(card.lesson.ice.i, card.lesson.ice);
}

/** One small picture of the habit: a moment of film, or else its drill board,
 * or the board of the drill named where the habit is not one of the cards. */
export function Still({
  card,
  moment,
  fallback,
}: {
  card?: Opportunity;
  moment?: Moment;
  fallback?: Activity | null;
}) {
  if (moment)
    return (
      <FilmStill film={{ id: moment.film.id }} at={moment.at} draws follows>
        {replayClock(moment.at)}
      </FilmStill>
    );
  const drill = card ? drillOf(card) : fallback;
  return drill ? <DrillStill drill={drill} /> : null;
}

function Play({ moment, label }: { moment: Moment; label: string }) {
  const film = useFilm(moment.film, moment.at);
  return (
    <>
      <div className="hf-film__picture">
        <Reel film={film} label={label} draws bleed />
      </div>
      <FilmRuler film={film} label="Time of the clip" bleed />
    </>
  );
}

function Board({ card }: { card: Opportunity }) {
  const drill = drillOf(card);
  const scene = drill?.pair.show;
  if (!drill || !scene) return null;
  return validScene(scene) ? (
    <Drawn scene={scene} title={drill.title} />
  ) : (
    <DrillStill drill={drill} />
  );
}

function Drawn({
  scene,
  title,
}: {
  scene: NonNullable<ReturnType<typeof drillOf>>["pair"]["show"];
  title: string;
}) {
  const playback = usePlayback(scene, false);
  return (
    <>
      <DrillReel scene={scene} playback={playback} bleed plays />
      <DrillRuler scene={scene} playback={playback} label={title} bleed />
    </>
  );
}

/** The chosen habit on film, one play at a time. */
export function ChosenPlay({
  card,
  list,
  jump,
  busy,
}: {
  card: Opportunity;
  list: Moment[];
  jump: (to: LearningJump) => void;
  busy: boolean;
}) {
  const [index, turn] = useState(0);
  const at = Math.min(index, Math.max(0, list.length - 1));
  const moment = list[at];
  return (
    <div {...paintProps("black")} className="hf-film">
      {moment ? (
        <Play
          key={`${moment.film.id}:${moment.at}`}
          moment={moment}
          label={card.title}
        />
      ) : (
        <Board card={card} />
      )}
      {moment && (
        <div className="hf-step">
          {list.length > 1 && (
            <div className="hf-clips">
              <IconButton
                label="Previous clip"
                variant="quiet"
                disabled={at === 0}
                onClick={() => turn(at - 1)}
              >
                <ChevronLeft aria-hidden />
              </IconButton>
              <span aria-live="polite" aria-atomic="true">
                Clip {at + 1} of {list.length}
              </span>
              <IconButton
                label="Next clip"
                variant="quiet"
                disabled={at === list.length - 1}
                onClick={() => turn(at + 1)}
              >
                <ChevronRight aria-hidden />
              </IconButton>
            </div>
          )}
          <IconButton
            label="Full screen"
            variant="quiet"
            className="hf-full"
            disabled={busy}
            onClick={() => jump(moment.jump)}
          >
            <Maximize aria-hidden />
          </IconButton>
        </div>
      )}
    </div>
  );
}

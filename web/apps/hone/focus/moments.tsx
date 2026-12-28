import { useState } from "react";
import { paintProps } from "../../../../packages/ui/src/paint";
import type {
  LearningJump,
  Opportunity,
} from "../../../../src/team/coaching/learning-types";
import type { HoneData } from "../../../../src/team/coaching/view";
import { type Activity, previewDrill } from "../../../../src/training/practice";
import { DrillPreview } from "../drill-band";
import { DrillStill, FilmStill, useFilm } from "../film";
import { Clip, type ClipStep } from "../film/clip";
import { validScene } from "../lesson/geometry";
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

function Played({
  moment,
  ...rest
}: {
  moment: Moment;
  label: string;
  step: ClipStep;
  full: () => void;
}) {
  const film = useFilm(moment.film, moment.at);
  return <Clip film={film} draws {...rest} />;
}

function Board({ card }: { card: Opportunity }) {
  const drill = drillOf(card);
  const scene = drill?.pair.show;
  if (!drill || !scene) return null;
  return validScene(scene) ? (
    <DrillPreview drill={drill} />
  ) : (
    <DrillStill drill={drill} />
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
        <Played
          moment={moment}
          label={card.title}
          step={{ index: at, count: list.length, go: turn }}
          full={() => !busy && jump(moment.jump)}
        />
      ) : (
        <Board card={card} />
      )}
    </div>
  );
}

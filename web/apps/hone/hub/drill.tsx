import {
  Bookmark,
  History,
  Layers,
  ListChecks,
  Play,
  Route,
  Timer,
  X,
} from "lucide-react";
import { useState } from "react";
import type { BlockProps } from "../../../../packages/ui/src";
import {
  Action,
  Actions,
  Button,
  Foot,
  Poster,
} from "../../../../packages/ui/src";
import type { Activity } from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { DrillReel, DrillRow, DrillRuler, DrillStill } from "../film";
import type { HomeProps } from "../hub";
import { validScene } from "../lesson/geometry";
import { usePlayback } from "../lesson/playback";
import { canSave, draftOf } from "../practice/session";
import { broken } from "../replay/answer";
import { type choices, setupCode } from "../training-choice";
import { Heading } from "./clips";

type Selection = ReturnType<typeof choices>;
type Props = HomeProps & { selection: Selection; library(): void };
export type Suggestion = { i: number; x: Activity };

/** The drill in turn: "Not this" goes on to the next one. */
export const inTurn = ({ lead, more }: Selection, turn: number) => {
  const list = lead ? [lead, ...more] : [];
  return list[turn % (list.length || 1)];
};

export const drillFact = (x: Activity) => `${x.minutes} min, ${x.players}`;

export function drillBlock(
  props: Props,
  turn: number,
  onTurn: () => void,
): Omit<BlockProps, "id"> | undefined {
  const pick = inTurn(props.selection, turn);
  if (!pick) return;
  const line = {
    sign: <Route aria-hidden />,
    name: pick.x.title,
    fact: drillFact(pick.x),
  };
  return {
    paint: "accent",
    shut: { ...line, fact: `${pick.x.minutes} min` },
    opened: line,
    children: <Body key={pick.i} {...props} pick={pick} onTurn={onTurn} />,
  };
}

function Body({
  data,
  staff,
  go,
  send,
  busy,
  jump,
  selection,
  library,
  examples,
  pick: { i, x },
  onTurn,
}: Props & { pick: Suggestion; onTurn(): void }) {
  const { coach, lead, more, paired } = selection;
  const { plan, favorites } = data.practice;
  const starts =
    plan && plan.drills.length > 0 && plan.drills[0] === i
      ? canSave(draftOf(plan))
      : false;
  const taught = paired && lead?.i === i ? coach : undefined;
  const scene = x.pair.show;
  const saved = favorites.includes(i);
  const example = taught?.example;
  const study = taught?.study;
  const moment = study?.samples[0]?.jump;
  const others = [...(lead ? [lead] : []), ...more].filter((d) => d.i !== i);
  return (
    <>
      {validScene(scene) ? (
        <Drawn scene={scene} title={x.title} />
      ) : (
        <DrillStill drill={x} />
      )}
      <div className="hone-home__say">
        <Poster lines={broken(scene.title)} cap={0.115} as="p" />
        <p className="hone-home__cue">{taught?.cue ?? x.steps[0]}</p>
        {x.selectedGoalie && <p className="hone-home__cue">{goaliePace(i)}</p>}
      </div>
      <div className="hone-home__duo">
        {starts ? (
          <Button
            variant="primary"
            size="big"
            disabled={busy}
            onClick={() => go("skate")}
          >
            <Play aria-hidden /> {staff ? "Run practice" : "Start session"}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="big"
            onClick={() => go(i, setupCode(x))}
          >
            <Timer aria-hidden /> Start drill
          </Button>
        )}
        {study && moment && jump ? (
          <Button size="big" onClick={() => jump(moment, study.id)}>
            {moment.kind === "report"
              ? "My review"
              : moment.kind === "replay"
                ? "Watch play"
                : "Watch clip"}
          </Button>
        ) : (
          others.length > 0 && (
            <Button size="big" onClick={onTurn}>
              <X aria-hidden /> Not this
            </Button>
          )
        )}
      </div>
      {others.length > 0 && (
        <div className="hone-home__row">
          <Heading>More drills</Heading>
          <DrillRow
            label="More drills"
            across={3}
            drills={others.slice(0, 3).map((d) => ({
              id: String(d.i),
              drill: d.x,
              name: d.x.title,
              note: `${d.x.minutes} min`,
            }))}
            onPick={(id) => {
              const other = others.find((d) => String(d.i) === id);
              if (other) go(other.i, setupCode(other.x));
            }}
          />
        </div>
      )}
      <Foot>
        <Actions>
          <Action
            sign={<Bookmark fill={saved ? "currentColor" : "none"} />}
            onClick={() =>
              void send({ op: "favorite", drill: i, save: !saved })
            }
          >
            {saved ? "Saved" : "Save"}
          </Action>
          <Action sign={<ListChecks />} onClick={() => go("plan")}>
            {staff ? "Group plan" : "My plan"}
          </Action>
          <Action sign={<Layers />} onClick={library}>
            Library
          </Action>
          {example && (
            <Action sign={<History />} onClick={() => examples(example)}>
              History and examples
            </Action>
          )}
        </Actions>
      </Foot>
    </>
  );
}

function Drawn({
  scene,
  title,
}: {
  scene: Activity["pair"]["show"];
  title: string;
}) {
  const [slow] = useState(false);
  const playback = usePlayback(scene, slow);
  return (
    <div className="hone-home__rink">
      <DrillReel scene={scene} playback={playback} bleed plays />
      <DrillRuler scene={scene} playback={playback} label={title} bleed />
    </div>
  );
}

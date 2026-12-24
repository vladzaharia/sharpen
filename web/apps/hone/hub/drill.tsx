import {
  Bookmark,
  ChevronRight,
  History,
  Layers,
  ListChecks,
  Play,
  Route,
  Timer,
  X,
} from "lucide-react";
import type { BlockProps } from "../../../../packages/ui/src";
import {
  Action,
  Actions,
  Button,
  Foot,
  ListRow,
  Poster,
  RowList,
} from "../../../../packages/ui/src";
import { REVIEWS, START_SESSION } from "../../../../src/copy";
import type { Activity } from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { when } from "../data";
import { DrillReel, DrillRow, DrillRuler, DrillStill } from "../film";
import { sources } from "../focus/model";
import type { HomeProps } from "../hub";
import { validScene } from "../lesson/geometry";
import { usePlayback } from "../lesson/playback";
import { canSave, draftOf } from "../practice/session";
import { broken } from "../replay/answer";
import { type choices, setupCode } from "../training-choice";
import { Heading } from "./clips";

type Selection = ReturnType<typeof choices>;
type Props = HomeProps & {
  selection: Selection;
  library(): void;
  /** The other drills stand in the pane beside this one. */
  beside?: boolean;
};
export type Suggestion = { i: number; x: Activity };

/** The drill in turn: "Not this" goes on to the next one. */
export const inTurn = ({ lead, more }: Selection, turn: number) => {
  const list = lead ? [lead, ...more] : [];
  return list[turn % (list.length || 1)];
};

/** The drills that are not the one in turn. */
const othersOf = ({ lead, more }: Selection, i?: number) =>
  [...(lead ? [lead] : []), ...more].filter((d) => d.i !== i);

/** Three other drills: in a row under the one in turn, or down the pane. */
export function MoreDrills({
  selection,
  turn,
  go,
  across = 3,
}: Pick<Props, "selection" | "go"> & { turn: number; across?: number }) {
  const others = othersOf(selection, inTurn(selection, turn)?.i);
  if (!others.length) return null;
  return (
    <div className="hone-home__row hone-home__others">
      <Heading>More drills</Heading>
      <DrillRow
        label="More drills"
        across={across}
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
  );
}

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
    children: (
      <Body key={pick.i} {...props} pick={pick} turn={turn} onTurn={onTurn} />
    ),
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
  beside,
  pick: { i, x },
  turn,
  onTurn,
}: Props & { pick: Suggestion; turn: number; onTurn(): void }) {
  const { coach, lead, paired } = selection;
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
  const others = othersOf(selection, i);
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
      {taught?.study && (
        <From taught={taught} data={data} staff={staff} go={go} />
      )}
      <div className="hone-home__duo">
        {starts ? (
          <Button
            variant="primary"
            size="big"
            disabled={busy}
            onClick={() => go("skate")}
          >
            <Play aria-hidden /> {START_SESSION}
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
              ? REVIEWS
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
      {!beside && <MoreDrills selection={selection} turn={turn} go={go} />}
      <Foot>
        <Actions>
          <Action
            sign={<Bookmark fill={saved ? "currentColor" : "none"} />}
            disabled={busy}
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
              Examples
            </Action>
          )}
        </Actions>
      </Foot>
    </>
  );
}

/** The play or the focus this drill comes from; its progress is behind it. */
function From({
  taught: { study, suggested },
  data,
  staff,
  go,
}: Pick<Props, "data" | "staff" | "go"> & {
  taught: NonNullable<Selection["coach"]>;
}) {
  if (!study) return null;
  const shared =
    !suggested &&
    study.id === data.learning?.team?.id &&
    (staff || study.id !== data.learning?.personal?.id);
  const progress =
    !staff && !suggested && !shared && data.learning?.personal?.practice;
  const reading = study.samples[0];
  const source =
    study.source === "play" || study.source === "highlight"
      ? `Team · ${sources[study.source]}`
      : sources[study.source];
  return (
    <RowList label="From" cells={{ fact: true }}>
      <ListRow
        className="hone-home__from"
        name={study.title}
        fact={<ChevronRight aria-hidden />}
        meta={[
          suggested ? source : shared ? "Game focus" : "My focus",
          !staff && reading?.shift && `During shift ${reading.shift}`,
          progress && (progress.ice || progress.solo || progress.away)
            ? [
                progress.ice && `${progress.ice} OnIce`,
                progress.solo && `${progress.solo} solo`,
                progress.away && `${progress.away} TrainAway`,
              ]
                .filter(Boolean)
                .join(" · ")
            : reading && !shared && when(reading.startsAt, Date.now() / 1000),
        ]
          .filter(Boolean)
          .join(" · ")}
        open={
          <button
            type="button"
            onClick={() => go("focus", shared ? "team" : study.id)}
          />
        }
      />
    </RowList>
  );
}

function Drawn({
  scene,
  title,
}: {
  scene: Activity["pair"]["show"];
  title: string;
}) {
  const playback = usePlayback(scene, false);
  return (
    <div className="hone-home__rink">
      <DrillReel scene={scene} playback={playback} bleed plays />
      <DrillRuler scene={scene} playback={playback} label={title} bleed />
    </div>
  );
}

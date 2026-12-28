import {
  ChevronRight,
  History,
  ListChecks,
  Play,
  RefreshCw,
  Route,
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
import { REVIEWS, START_SESSION, watchClip } from "../../../../src/copy";
import type { Activity } from "../../../../src/training/practice";
import { goaliePace } from "../../../../src/training/summary";
import { when } from "../data";
import { DrillPreview, StartWords } from "../drill-band";
import { DrillRow, DrillStill } from "../film";
import { sources } from "../focus/model";
import type { HomeProps } from "../hub";
import { validScene } from "../lesson/geometry";
import { rinkCue, useJerseys } from "../lesson/jersey";
import { canSave, draftOf } from "../practice/session";
import { broken } from "../replay/answer";
import { replayClock } from "../replay/clock";
import { readOptions } from "../runner-options";
import { wakeWhistle } from "../runner-whistle";
import { SaveAction } from "../save-action";
import { type choices, setupCode } from "../training-choice";
import { Heading } from "./clips";

type Selection = ReturnType<typeof choices>;
type Props = HomeProps & {
  selection: Selection;
  /** The other drills stand in the pane beside this one. */
  beside?: boolean;
};
export type Suggestion = { i: number; x: Activity };

/** Starts the clock at once. Back leads to where this was pressed. */
export function startNow(
  { visit, go }: Pick<Props, "visit" | "go">,
  i: number,
  detail: string,
) {
  if (!visit) return go(i, detail);
  if (readOptions().whistle) void wakeWhistle();
  visit({ page: i, detail, run: true });
}

/** The drill in turn: "Another drill" goes on to the next one. */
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
          note: drillFact(d.x),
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
    opened: { ...line, name: "Drill", fact: pick.x.players },
    children: (
      <Body key={pick.i} {...props} pick={pick} turn={turn} onTurn={onTurn} />
    ),
  };
}

function Body({
  data,
  staff,
  go,
  visit,
  send,
  busy,
  jump,
  selection,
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
  const kit = useJerseys();
  const saved = favorites.includes(i);
  const example = taught?.example;
  const study = taught?.study;
  const moment = study?.samples[0]?.jump;
  const others = othersOf(selection, i);
  return (
    <>
      {validScene(scene) ? (
        <div className="hone-home__rink">
          <DrillPreview drill={x} />
        </div>
      ) : (
        <DrillStill drill={x} />
      )}
      <div className="hone-home__say">
        <Poster lines={broken(x.title)} cap={0.115} as="p" />
        <p className="hone-home__cue">
          {taught?.cue ?? rinkCue(scene.title, scene, kit)}
        </p>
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
            onClick={() => startNow({ visit, go }, i, setupCode(x))}
          >
            <StartWords minutes={x.minutes} />
          </Button>
        )}
        {study && moment && jump && !(staff && others.length) ? (
          <Button size="big" onClick={() => jump(moment, study.id)}>
            {moment.kind === "report"
              ? REVIEWS
              : moment.kind === "replay"
                ? watchClip(replayClock(moment.at))
                : "Watch clip"}
          </Button>
        ) : (
          others.length > 0 && (
            <Button size="big" onClick={onTurn}>
              <RefreshCw aria-hidden /> Another drill
            </Button>
          )
        )}
      </div>
      {!beside && <MoreDrills selection={selection} turn={turn} go={go} />}
      <Foot>
        <Actions>
          <SaveAction
            saved={saved}
            disabled={busy}
            onClick={() =>
              void send({ op: "favorite", drill: i, save: !saved })
            }
          />
          <Action sign={<ListChecks />} onClick={() => go("plan")}>
            {staff ? "Group plan" : "My plan"}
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
      ? `Team, ${sources[study.source].toLowerCase()}`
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
                .join(", ")
            : reading && !shared && when(reading.startsAt, Date.now() / 1000),
        ]
          .filter(Boolean)
          .join(", ")}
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

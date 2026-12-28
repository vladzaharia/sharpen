import { Check, SquarePen, Tv, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button, ListRow, PlanBar, RowList } from "../../../../packages/ui/src";
import { BUILD_PLAN, WATCH_REPLAY } from "../../../../src/copy";
import { dayLabel } from "../../../../src/core/game-clock";
import { topics } from "../../../../src/team/coaching/topics";
import { Touches } from "../../../shell/side";
import { plural } from "../../../team/format";
import { when } from "../data";
import { DrillStill, momentStills, type Playhead } from "../film";
import type { HomeProps } from "../hub";
import { iceStyle } from "../lesson/ice";
import { answerWords } from "../replay/answer-words";
import { ClipIce } from "../replay/clip-ice";
import { Still } from "../replay/clips-list";
import { replayClock } from "../replay/timeline";
import {
  type Clips,
  drillOf,
  Fixes,
  fixesOf,
  Heading,
  type Shown,
} from "./clips";
import { planParts } from "./rest";

/** Beside the open film: its drills and the other clips of the game. */
export function FilmTouches({
  data,
  go,
  jump,
  more,
  tools,
  film,
  head,
  shown,
  show,
}: HomeProps & {
  /** Drills, where the game has no other clip to go on to. */
  more: ReactNode;
  tools: ReactNode;
  film: Clips;
  /** Where its film stands, when there is room for the ice beside it. */
  head?: Playhead;
  shown: Shown;
  show(next: Shown): void;
}) {
  const { game, list } = film;
  const day = dayLabel(game.startsAt, data.now);
  const current = list[Math.min(shown.index, list.length - 1)];
  const drill = (current && drillOf(current)) ?? fixesOf(list)[0];
  const others = list.flatMap((moment, index) =>
    moment === current ? [] : [{ moment, index }],
  );
  return (
    <Touches of="hone.clips" title={day} paint="plus" fact={game.opponent}>
      <div className="hone-home__side hone-home__side--film" style={iceStyle}>
        {head && current && (
          <ClipIce
            film={head}
            own={current.print}
            label={`On the ice at ${replayClock(current.decision)}`}
          >
            {drill && <DrillStill drill={drill.x} />}
          </ClipIce>
        )}
        {current?.goalie && current.seen > 0 && (
          <section>
            <Heading fact={`${current.hits} of ${current.seen}`}>
              {topics[current.key].name}
            </Heading>
            <Marks hits={current.hits} seen={current.seen} />
          </section>
        )}
        <Fixes data={data} go={go} {...film} />
        {others.length > 0 && (
          <section>
            <Heading>More from {day}</Heading>
            <RowList label={`More from ${day}`} cells={{ lead: true }}>
              {others.map(({ moment, index }) => (
                <ListRow
                  key={moment.id}
                  item={moment.id}
                  lead={
                    <Still
                      film={{ id: game.id }}
                      at={moment.decision}
                      name={
                        moment.clip &&
                        momentStills({ id: moment.clip, stills: moment.stills })
                          .decision
                      }
                    >
                      {replayClock(moment.decision)}
                    </Still>
                  }
                  name={answerWords(moment, moment.goalie).film}
                  meta={moment.scope}
                  open={
                    <button
                      type="button"
                      onClick={() => show({ index, side: "film" })}
                    />
                  }
                />
              ))}
            </RowList>
          </section>
        )}
        {others.length === 0 && more}
        {jump && current && (
          <Button
            wide
            onClick={() =>
              jump({ kind: "replay", id: game.id, at: current.decision })
            }
          >
            <Tv aria-hidden /> {WATCH_REPLAY}
          </Button>
        )}
        {tools}
      </div>
    </Touches>
  );
}

/** Each time it was asked for: done, or not. */
function Marks({ hits, seen }: { hits: number; seen: number }) {
  return (
    <ul className="hone-home__marks" aria-hidden>
      {Array.from({ length: seen }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a tally has no names
        <li key={i} data-done={i < hits || undefined}>
          {i < hits ? <Check /> : <X />}
        </li>
      ))}
    </ul>
  );
}

/** Beside the home on a desktop, behind Details on a phone. */
export function HoneTouches({
  data,
  staff,
  go,
  more,
  tools,
}: HomeProps & { more: ReactNode; tools: ReactNode }) {
  const { plan, log } = data.practice;
  const parts = plan ? planParts(plan.drills) : [];
  return (
    <Touches of="hone" title="Details" paint="steel">
      <div className="hone-home__side" style={iceStyle}>
        {parts.length > 0 && (
          <>
            <PlanBar label="The time of each drill" parts={parts} />
            <RowList label="Drills of the plan" cells={{ last: true }}>
              {parts.map(({ name, minutes }, at) => (
                <ListRow
                  // biome-ignore lint/suspicious/noArrayIndexKey: a plan can hold a drill twice
                  key={at}
                  item={name}
                  name={name}
                  meta={`${minutes} min`}
                />
              ))}
            </RowList>
          </>
        )}
        <Button wide onClick={() => go("plan")}>
          <SquarePen aria-hidden /> {parts.length ? "Open plan" : BUILD_PLAN}
        </Button>
        {more}
        {!staff && log.length > 0 && (
          <RowList label="Training log" cells={{ last: true }}>
            {log.slice(0, 3).map((entry) => (
              <ListRow
                key={entry.at}
                item={entry.at}
                name={when(entry.at, Date.now() / 1000)}
                meta={[
                  `${entry.minutes} min`,
                  ...(entry.drills.length
                    ? [plural(entry.drills.length, "drill")]
                    : []),
                ].join(", ")}
                open={<button type="button" onClick={() => go("log")} />}
              />
            ))}
          </RowList>
        )}
        {tools}
      </div>
    </Touches>
  );
}

import { Layers, SquarePen, Tv } from "lucide-react";
import { Button, ListRow, PlanBar, RowList } from "../../../../packages/ui/src";
import { topics } from "../../../../src/team/coaching/topics";
import { Touches } from "../../../shell/side";
import { plural } from "../../../team/format";
import { when } from "../data";
import { momentStills } from "../film";
import type { HomeProps } from "../hub";
import { dayName } from "../jobs";
import { iceStyle } from "../lesson/ice";
import { answerWords } from "../replay/answer-words";
import { Still } from "../replay/clips-list";
import { replayClock } from "../replay/timeline";
import { type Clips, Fixes, Heading, type Shown } from "./clips";
import { planParts } from "./rest";

/** Beside the open film: its drills and the other clips of the game. */
export function FilmTouches({
  data,
  go,
  jump,
  library,
  film,
  shown,
  show,
}: HomeProps & {
  library(): void;
  film: Clips;
  shown: Shown;
  show(next: Shown): void;
}) {
  const { game, list } = film;
  const day = dayName(game.startsAt, data.now);
  const current = list[Math.min(shown.index, list.length - 1)];
  const others = list.flatMap((moment, index) =>
    moment === current ? [] : [{ moment, index }],
  );
  return (
    <Touches of="hone.clips" title={day} paint="plus" fact={game.opponent}>
      <div className="hone-home__side hone-home__side--film" style={iceStyle}>
        {current?.goalie && current.seen > 0 && (
          <Heading fact={`${current.hits} of ${current.seen}`}>
            {topics[current.key].name}
          </Heading>
        )}
        <Fixes data={data} go={go} {...film} />
        {others.length > 0 && (
          <section>
            <Heading>More from {day}</Heading>
            <RowList label={`More from ${day}`} cells={{ lead: true }}>
              {others.map(({ moment, index }) => (
                <ListRow
                  key={moment.id}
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
        {jump && current && (
          <Button
            wide
            onClick={() =>
              jump({ kind: "replay", id: game.id, at: current.decision })
            }
          >
            <Tv aria-hidden /> Full replay
          </Button>
        )}
        <Button wide onClick={library}>
          <Layers aria-hidden /> Drill library
        </Button>
      </div>
    </Touches>
  );
}

/** Beside the home on a desktop, behind Details on a phone. */
export function HoneTouches({
  data,
  staff,
  go,
  library,
}: HomeProps & { library(): void }) {
  const { plan, log } = data.practice;
  const parts = plan ? planParts(plan.drills) : [];
  return (
    <Touches
      of="hone"
      title={staff ? "Group plan" : "My plan"}
      paint="steel"
      fact={plan ? `${plan.minutes} min` : undefined}
    >
      <div className="hone-home__side" style={iceStyle}>
        {parts.length > 0 && (
          <>
            <PlanBar label="The time of each drill" parts={parts} />
            <RowList label="Drills of the plan" cells={{ last: true }}>
              {parts.map(({ name, minutes }, at) => (
                <ListRow
                  // biome-ignore lint/suspicious/noArrayIndexKey: a plan can hold a drill twice
                  key={at}
                  name={name}
                  meta={`${minutes} min`}
                />
              ))}
            </RowList>
          </>
        )}
        <Button wide onClick={() => go("plan")}>
          <SquarePen aria-hidden />{" "}
          {parts.length ? "Open plan" : "Build a plan"}
        </Button>
        {!staff && log.length > 0 && (
          <RowList label="Training log" cells={{ last: true }}>
            {log.slice(0, 3).map((entry) => (
              <ListRow
                key={entry.at}
                name={when(entry.at)}
                meta={`${entry.minutes} min · ${plural(entry.drills.length, "drill")}`}
                open={<button type="button" onClick={() => go("log")} />}
              />
            ))}
          </RowList>
        )}
        <Button wide onClick={library}>
          <Layers aria-hidden /> Drill library
        </Button>
      </div>
    </Touches>
  );
}

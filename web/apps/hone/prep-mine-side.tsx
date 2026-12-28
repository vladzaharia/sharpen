import {
  Clapperboard,
  ClipboardList,
  Megaphone,
  Target,
  Timer,
} from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  Button,
  ListRow,
  RowList,
} from "../../../packages/ui/src";
import type { Metric } from "../../../src/team/coaching/topics";
import type { Recap } from "../../../src/team/coaching/view";
import { previewDrill } from "../../../src/training/practice";
import { Task } from "../../shell/side";
import { dayLabel } from "../../team/format";
import { answerTo, countOf, within } from "./prep-mine-words";
import type { Read } from "./prep-words";
import type { Surface } from "./review/model";
import { coachingSetup } from "./training-choice";

/** The examples of one habit: its film, at once. */
export function MineExamples({
  surface,
  read,
}: {
  surface: Surface;
  read: Read;
}) {
  const { finding, subject, game } = read;
  return (
    <Action
      sign={<Clapperboard />}
      onClick={() =>
        surface.open({ name: "film", subject, key: finding.key, game })
      }
    >
      Examples
    </Action>
  );
}

/** What to say on the bench. A cue opens on the page beside it. */
export function Say({
  cues,
  choose,
}: {
  cues: Read[];
  choose(key: Metric): void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <Action sign={<Megaphone />} onClick={() => setShown(true)}>
        Bench cues
      </Action>
      {shown && (
        <Task title="Bench cues" onClose={() => setShown(false)}>
          <RowList label="Bench cues" cells={{ fact: true }}>
            {cues.map((read) => (
              <ListRow
                key={read.finding.key}
                item={read.finding.key}
                name={answerTo(read).say}
                meta={answerTo(read).action}
                fact={countOf(read.finding)}
                open={
                  <button
                    type="button"
                    onClick={() => {
                      setShown(false);
                      choose(read.finding.key);
                    }}
                  />
                }
              />
            ))}
          </RowList>
        </Task>
      )}
    </>
  );
}

/** What the film of my last game leaves for this one. */
export function FilmReport({
  surface,
  recap,
}: {
  surface: Surface;
  recap: Recap;
}) {
  const [shown, setShown] = useState(false);
  const { plan, drill, gameId, startsAt, title } = recap;
  const { data, learn, practice } = surface;
  const info = previewDrill(drill);
  const card = data.learning?.cards.find(
    (c) => c.source === "report" && c.samples[0]?.game === gameId,
  );
  return (
    <>
      <Action sign={<ClipboardList />} onClick={() => setShown(true)}>
        Film report
      </Action>
      {shown && (
        <Task title="Film report" onClose={() => setShown(false)}>
          <div className="hone-prep-mine__aside">
            <p className="hone-prep__of">
              {title}, {dayLabel(startsAt, Date.now() / 1000, data.timeZone)}
            </p>
            <dl className="hone-prep__does">
              <div>
                <dt>Warm-up</dt>
                <dd>{plan.before}</dd>
              </div>
              <div>
                <dt>In the game</dt>
                <dd>{plan.during}</dd>
              </div>
            </dl>
            {info && (
              <Button
                variant="primary"
                onClick={() => practice(drill, coachingSetup(drill))}
              >
                <Timer aria-hidden /> Practice {within(info.title)}
              </Button>
            )}
            {card && learn && (
              <Actions>
                <Action sign={<Target />} onClick={() => learn(card.id)}>
                  Practice this report
                </Action>
              </Actions>
            )}
          </div>
        </Task>
      )}
    </>
  );
}

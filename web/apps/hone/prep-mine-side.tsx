import {
  Clapperboard,
  ClipboardList,
  Film,
  Megaphone,
  Target,
  Timer,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  Action,
  Actions,
  Button,
  ListRow,
  RowList,
} from "../../../packages/ui/src";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import type { Recap } from "../../../src/team/coaching/view";
import { previewDrill } from "../../../src/training/practice";
import { Task } from "../../shell/side";
import { dayLabel } from "../../team/format";
import { FilmStill, momentStills, useStills } from "./film";
import { answerTo, clipsOf, countOf, within } from "./prep-mine-words";
import { place, type Read, role, type Shown } from "./prep-words";
import { stamps } from "./replay/clock";
import type { Surface } from "./review/model";
import { coachingSetup } from "./training-choice";

/** Every clip of one habit beside the page. */
export function MineExamples({
  surface,
  read,
}: {
  surface: Surface;
  read: Read;
}) {
  const [shown, setShown] = useState(false);
  const { finding, subject, game } = read;
  const { key } = finding;
  const topic = topics[key];
  const answer = answerTo(read);
  const clips = useMemo(() => clipsOf(read), [read]);
  const zone = surface.data.timeZone;
  const film = (watch?: { game: string; watch: string }) => {
    setShown(false);
    surface.open({ name: "film", subject, key, game, ...watch });
  };
  return (
    <>
      <Action sign={<Clapperboard />} onClick={() => setShown(true)}>
        Examples
      </Action>
      {shown && (
        <Task title={topic.name} onClose={() => setShown(false)}>
          <div className="hone-prep-mine__aside">
            <p>{topic.observed}</p>
            <dl className="hone-prep__does">
              <div>
                <dt>{role(key) ?? place(key)}</dt>
                <dd>
                  {answer.action}
                  {answer.more && <span> {answer.more}</span>}
                </dd>
              </div>
            </dl>
            {clips.length > 0 && (
              <ul className="hone-prep__seen" aria-label="Clips">
                {clips.map((clip) => (
                  <li key={clip.moment.id}>
                    <Door
                      clip={clip}
                      day={dayLabel(clip.at, Date.now() / 1000, zone)}
                      open={() =>
                        film({ game: clip.game, watch: clip.moment.clip ?? "" })
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            <Button onClick={() => film()}>Film room</Button>
          </div>
        </Task>
      )}
    </>
  );
}

function Door({
  clip: { film, moment, vs },
  day,
  open,
}: {
  clip: Shown;
  day: string;
  open(): void;
}) {
  const { near, pictures } = useStills(
    moment.clip ? momentStills({ id: moment.clip, stills: moment.stills }) : {},
  );
  return (
    <button type="button" className="hone-prep__other" onClick={open}>
      <span className="hone-prep__still" ref={near}>
        <FilmStill
          film={{ id: film }}
          at={moment.decision}
          picture={pictures.decision}
          follows
        >
          {stamps([moment.decision])[0]}
        </FilmStill>
      </span>
      <b>{vs}</b>
      <small>{day}</small>
    </button>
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

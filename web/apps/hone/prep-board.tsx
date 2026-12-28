import { Film, Play, Route, Shield, Spline, Target, Timer } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Action,
  Actions,
  Block,
  Button,
  Climb,
  Poster,
} from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { decisionExample } from "../../../src/team/coaching/practice-reads";
import { count, sampleLabel, unitOf } from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import type { Activity } from "../../../src/training/practice";
import { dayLabel } from "../../team/format";
import { DrillPreview } from "./drill-band";
import {
  FilmMoments,
  FilmStill,
  momentStills,
  useFilm,
  useStills,
} from "./film";
import { Clip as ClipFrame } from "./film/clip";
import { opportunityFor } from "./learning";
import { posterLines } from "./library-words";
import { PlusMark } from "./mark";
import { Start } from "./one/start";
import { Lines } from "./prep-lines";
import { Place, type Tab } from "./prep-place";
import { BareIce, HabitMap, HabitSign } from "./prep-rink";
import { Ticks } from "./prep-ticks";
import {
  chosen,
  type Job,
  keeperOf,
  place,
  type Read,
  role,
  type Shown,
  seenOf,
  shownOf,
  whatToDo,
} from "./prep-words";
import { Answer } from "./replay/answer";
import { stamps } from "./replay/clock";
import { useWide } from "./replay/use-wide";
import { observationTime, type Surface } from "./review/model";
import { drillFor } from "./training-choice";

type Side = "rink" | "film" | "do" | "drill";
type Props = {
  surface: Surface;
  paint: Paint;
  /** The line of the page: who it is about and when. */
  name: string;
  fact?: ReactNode;
  /** What picks the club the habits are from. */
  head?: ReactNode;
  /** What picks the games, under the habits. */
  games?: ReactNode;
  items: Read[];
  selected?: Metric | null;
  choose(key: Metric): void;
  /** What the page opens with when there is a clip. */
  start?: "rink" | "film";
  /** Names the other habits. */
  label: string;
  /** The other habits as pictures under the open one, not as rows. */
  pictures?: boolean;
  /** What to press first on this page, beside the habit. */
  main?: ReactNode;
  /** What the page says when there is no habit. */
  empty: string[];
  /** What leads on from the page, beside what leads on from the habit. */
  actions?: ReactNode;
  /** What stands under the picture on a wide screen. */
  seen?: ReactNode;
  /** Who does what, one line for each place. */
  jobs?: Job[];
  /** The page opens with the open habit's count, so the habit says none. */
  counted?: boolean;
  /** What stands under the habit's links. */
  under?: ReactNode;
  /** Where the board is a view of Scouting: its tab, the club, and what
   * stands beside it, over and under the rows. */
  place?: { tab: Tab; id: string; aside?: ReactNode; foot?: ReactNode };
  children?: ReactNode;
};

/** One habit at a time: the play on the ice or on film, what to do about it,
 * and the other habits under it. */
export function Board(props: Props) {
  const { surface, paint, items, selected, label, pictures } = props;
  const read = chosen(items, selected);
  const wide = useWide();
  const board = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const choose = (key: Metric) => {
    pressed.current = true;
    props.choose(key);
    board.current?.scrollIntoView({ block: "start" });
  };
  // Whose habit it is too: another club may lead with the same one.
  const key =
    read && JSON.stringify([read.subject, read.finding.key, read.game]);
  // The button that was pressed is gone with its page: go on from the words.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new habit
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    board.current
      ?.querySelector<HTMLElement>(".hone-prep__words")
      ?.focus({ preventScroll: true });
  }, [key]);
  const others = items.length > 1 && read && (
    <Habits items={items} read={read} choose={choose} label={label} />
  );
  const head = props.head && (
    <div className="hone-prep__pick">{props.head}</div>
  );
  const { place } = props;
  if (place)
    return (
      <Place
        ref={board}
        surface={surface}
        tab={place.tab}
        id={place.id}
        aside={
          (place.aside || place.foot || (!pictures && others)) && (
            <>
              {place.aside}
              {!pictures && others}
              {place.foot}
            </>
          )
        }
        below={
          <>
            {read && pictures && items.length > 1 ? (
              <Others items={items} read={read} choose={choose} label={label} />
            ) : (
              props.seen
            )}
            {props.children}
          </>
        }
      >
        {head}
        {read ? (
          <Habit
            key={key}
            surface={surface}
            read={read}
            items={items}
            choose={choose}
            start={props.start ?? "film"}
            counted={props.counted}
            below={props.under}
            main={props.main}
            actions={props.actions}
            sums={pictures && !read.game}
            placed
          />
        ) : (
          <BareIce lines={props.empty}>
            {props.actions && <Actions>{props.actions}</Actions>}
          </BareIce>
        )}
      </Place>
    );
  return (
    <>
      <div className="hone-prep__board" ref={board}>
        <Block
          id="habit"
          paint={paint}
          shut={{
            sign: <PlusMark label="Hone+" />,
            name: props.name,
            fact: props.fact,
          }}
        >
          {!(wide && read) && head}
          {read ? (
            <Habit
              key={key}
              surface={surface}
              read={read}
              items={items}
              choose={choose}
              head={wide && head}
              games={props.games}
              start={props.start ?? "film"}
              jobs={props.jobs}
              counted={props.counted}
              below={props.under}
              main={props.main}
              actions={props.actions}
              seen={
                pictures && items.length > 1 ? (
                  <Others
                    items={items}
                    read={read}
                    choose={choose}
                    label={label}
                  />
                ) : (
                  props.seen
                )
              }
              rows={!pictures && others}
              sums={pictures && !read.game}
            />
          ) : (
            <BareIce lines={props.empty}>
              {props.games}
              {props.actions && <Actions>{props.actions}</Actions>}
            </BareIce>
          )}
        </Block>
      </div>
      {props.children}
    </>
  );
}

function Habit({
  surface,
  read,
  items,
  choose,
  head,
  start,
  main,
  rows,
  games,
  sums,
  actions,
  seen,
  jobs,
  counted,
  below: tail,
  placed = false,
}: {
  /** One column in the field of Scouting, with the drill as its large button. */
  placed?: boolean;
  surface: Surface;
  read: Read;
  items: Read[];
  choose(key: Metric): void;
  head?: ReactNode;
  start: "rink" | "film";
  main?: ReactNode;
  rows?: ReactNode;
  /** Whether the head leaves it to the habit to say how many games. */
  sums?: boolean;
  games?: ReactNode;
  actions?: ReactNode;
  seen?: ReactNode;
  jobs?: Job[];
  counted?: boolean;
  below?: ReactNode;
}) {
  const shown = useMemo(() => shownOf(read), [read]);
  const [side, setSide] = useState<Side>(
    shown && start === "film" ? "film" : "rink",
  );
  const wide = useWide() && !placed;
  const { finding } = read;
  const drill = drillFor(finding.key);
  const todo = whatToDo(shown, Boolean(drill));
  const below = seen && (
    <div
      {...(wide ? paintProps("black") : undefined)}
      className="hone-prep__below"
    >
      {seen}
    </div>
  );
  const filmed = (side === "film" || side === "do") && shown;
  // The rows say how often; without them the line does.
  const line = !counted && (filmed || !rows) && (
    <p className="hone-prep__sample">
      {filmed && <strong>{topics[finding.key].name}</strong>}{" "}
      <b>{count(finding)}</b>{" "}
      <span className="hone-prep__of">{unitOf(finding.key, finding.seen)}</span>{" "}
      {sums && <small>{sampleLabel(finding)}</small>}
    </p>
  );
  const under = (
    <>
      {placed && line}
      <div className="hone-prep__duo">
        {side === "rink" && shown && (
          <Button variant="primary" size="big" onClick={() => setSide("film")}>
            <Play aria-hidden /> Watch clip
          </Button>
        )}
        {side === "rink" && todo && (
          <Button size="big" onClick={() => setSide(todo)}>
            <Route aria-hidden /> What to do
          </Button>
        )}
        {side === "drill" && (
          <Button size="big" onClick={() => setSide("rink")}>
            <Spline aria-hidden /> On the rink
          </Button>
        )}
        {main}
      </div>
      {placed && drill && !(read.subject.kind === "scout" && !finding.hits) && (
        <Start
          drill={drill.x}
          label="Practice from film"
          onStart={() => surface.practice(drill.i, drill.detail)}
        />
      )}
      {rows}
      {games}
      <Links surface={surface} read={read} placed={placed}>
        {filmed && (placed || start === "rink") && (
          <Action sign={<Spline />} onClick={() => setSide("rink")}>
            On the rink
          </Action>
        )}
        {actions}
      </Links>
      {tail}
      {jobs && (
        <Jobs
          jobs={
            // The words above already say the open habit's own places.
            filmed
              ? jobs
              : jobs.filter(
                  ({ place: at }) =>
                    at !== place(finding.key) &&
                    !(at === "Goalie" && keeperOf(read)),
                )
          }
        />
      )}
    </>
  );
  if (filmed)
    return (
      <OnFilm
        zone={surface.data.timeZone}
        shown={filmed}
        side={side}
        onSide={setSide}
        line={!placed && line}
        head={head}
        wide={wide}
        seen={below}
      >
        {under}
      </OnFilm>
    );
  return (
    <div className="hone-prep__habit">
      <div
        {...paintProps("black")}
        className={`hone-prep__picture${side === "drill" && drill ? "" : " hone-prep__picture--map"}`}
      >
        {side === "drill" && drill ? (
          <Rink drill={drill.x} />
        ) : (
          <HabitMap items={items} read={read} choose={choose} counts={placed} />
        )}
      </div>
      <div className="hone-prep__words" tabIndex={-1}>
        {head}
        {!placed && line}
        <Words read={read} />
        {under}
      </div>
      {below}
    </div>
  );
}

export function Rink({ drill }: { drill: Activity }) {
  return (
    <div className="hone-prep__rink">
      <DrillPreview drill={drill} board />
    </div>
  );
}

export function Jobs({ jobs }: { jobs: Job[] }) {
  return (
    jobs.length > 0 && (
      <ul className="hone-prep__shifts">
        {jobs.map(({ place: at, say, who }) => (
          <li key={at}>
            {who.length > 0 && (
              <span className="hone-prep__numbers">
                {who.map((p) => (
                  <b key={p.number + p.name} aria-hidden="true">
                    {p.number}
                  </b>
                ))}
              </span>
            )}
            <div>
              <strong>
                {who.length ? who.map((p) => p.name).join(", ") : at}
              </strong>
              <span>{say}</span>
            </div>
          </li>
        ))}
      </ul>
    )
  );
}

/** A short name stands on one line, as large as the page is wide. */
export const titleOf = (name: string) =>
  name.length < 18 ? [name] : posterLines(name);

/** What they do and what we do about it, in words. */
function Words({ read }: { read: Read }) {
  const { finding, subject, game } = read;
  const topic = topics[finding.key];
  if (subject.kind === "scout" && !finding.hits)
    return (
      <p className="hone-prep__say">
        {game
          ? "No matching plays in this game."
          : "No matching plays in these games."}
      </p>
    );
  return (
    <>
      <Poster as="h2" lines={titleOf(topic.name)} />
      {finding.hits > 0 && <p className="hone-prep__say">{topic.observed}</p>}
      <dl className="hone-prep__does">
        <div>
          <dt>{role(finding.key) ?? place(finding.key)}</dt>
          <dd>
            {topic.action}
            {topic.more && <span> {topic.more}</span>}
          </dd>
        </div>
        <Keeper read={read} />
      </dl>
    </>
  );
}

function Keeper({ read }: { read: Read }) {
  const keeper = keeperOf(read);
  return (
    keeper && (
      <div>
        <dt>Goalie</dt>
        <dd>{keeper.action}</dd>
      </div>
    )
  );
}

export function OnFilm({
  shown: { film: id, moment, at, vs },
  zone,
  side,
  onSide,
  line,
  head,
  wide,
  seen,
  self,
  lead,
  children,
}: {
  shown: Shown;
  /** The reader's own number, when the play is about the reader. */
  self?: string;
  /** Stands large over the film instead of what the film shows. */
  lead?: string;
  zone?: string;
  side: "film" | "do";
  onSide(side: Side): void;
  line: ReactNode;
  head?: ReactNode;
  wide: boolean;
  seen?: ReactNode;
  children: ReactNode;
}) {
  const film = useFilm(
    { id, start: moment.start, end: moment.end },
    moment.decision,
  );
  const { near, pictures } = useStills(
    moment.clip ? momentStills({ id: moment.clip, stills: moment.stills }) : {},
  );
  const parts = moment.sequence && {
    ...moment.sequence,
    decision: moment.decision,
  };
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  return (
    <div className="hone-prep__habit">
      {!wide && line}
      <div {...paintProps("black")} className="hone-prep__picture">
        <ClipFrame
          className="hone-prep__film"
          film={film}
          near={near}
          label={`${dayLabel(at, Date.now() / 1000, zone)}, ${vs}`}
          picture={pictures.decision ?? pictures.before}
          print={moment.print}
          hidden={side === "do"}
          over={
            <div
              className="hone-prep__stage"
              data-side={side}
              ref={setStage}
              aria-hidden={side === "film" || undefined}
            />
          }
        >
          {parts && (
            <FilmMoments
              film={film}
              moment={parts}
              times={stamps([parts.before, parts.decision, parts.after])}
              plain
            />
          )}
        </ClipFrame>
        <div ref={setRow} />
        <div className="hone-prep__strip" ref={setStrip} />
      </div>
      <div className="hone-prep__words" tabIndex={-1}>
        {head}
        {wide && line}
        <Answer
          moment={moment}
          film={film}
          goalie={moment.goalie}
          side={side}
          onSide={onSide}
          stage={stage}
          strip={strip}
          row={row}
          self={self}
          lead={lead}
          under
        />
        {children}
      </div>
      {seen}
    </div>
  );
}

/** What leads on from one habit: its film, its drills and its focus. */
function Links({
  surface,
  read,
  placed,
  children,
}: {
  surface: Surface;
  read: Read;
  /** The drill has its own large button. */
  placed?: boolean;
  children?: ReactNode;
}) {
  const { finding, subject, game } = read;
  const { key } = finding;
  const { name } = topics[key];
  const drill = drillFor(key);
  const goalie = keeperOf(read) && drillFor(key, true);
  const card = opportunityFor(surface.data, subject, key, game);
  const none = subject.kind === "scout" && !finding.hits;
  const example = decisionExample(finding, game);
  const film = example && `Game film, ${observationTime(example.clip.at)}`;
  return (
    <Actions>
      {example && (
        <Action
          sign={<Play />}
          aria-label={`${film}, ${name}`}
          onClick={() =>
            surface.open({
              name: "film",
              subject,
              key,
              game: example.row.id,
              watch: example.clip.id,
            })
          }
        >
          Game film
        </Action>
      )}
      <Action
        sign={<Film />}
        aria-label={`Examples, ${name}`}
        onClick={() => surface.open({ name: "film", subject, key, game })}
      >
        Examples
      </Action>
      {!placed && !none && drill && (
        <Action
          sign={<Timer />}
          aria-label={`Practice, ${drill.x.title}`}
          onClick={() => surface.practice(drill.i, drill.detail)}
        >
          Practice
        </Action>
      )}
      {goalie && (
        <Action
          sign={<Shield />}
          aria-label={`Goalie drill, ${goalie.x.title}`}
          onClick={() => surface.practice(goalie.i, goalie.detail)}
        >
          Goalie drill
        </Action>
      )}
      {!none && card && surface.learn && (
        <Action sign={<Target />} onClick={() => surface.learn?.(card.id)}>
          Game focus
        </Action>
      )}
      <Lines surface={surface} read={read} />
      {children}
    </Actions>
  );
}

type Rows = {
  items: Read[];
  read: Read;
  choose(key: Metric): void;
  label: string;
};

/** Every habit with how often it was there. The one on the ice is lit. */
export function Habits({ items, read, choose, label }: Rows) {
  const mixed = items.some((r) => r.subject.kind !== read.subject.kind);
  return (
    <ul className="hone-prep__habits" aria-label={label}>
      {items.map((item) => {
        const { finding, subject } = item;
        return (
          <li key={`${subject.kind}-${finding.key}`}>
            <button
              type="button"
              aria-pressed={item === read}
              onClick={() => choose(finding.key)}
            >
              <span className="hone-prep__name">
                {topics[finding.key].name}
                {mixed && subject.kind !== "scout" && <small>Our team</small>}
              </span>
              <Ticks hits={finding.hits} seen={finding.seen} />
              <b>{count(finding)}</b>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** The habits beside the open one, each as its clip or its line on the ice. */
function Others({ items, read, choose, label }: Rows) {
  const mixed = items.some((r) => r.subject.kind !== "scout");
  return (
    <section className="hone-prep__clips hone-prep__others">
      <Climb as="h2">{mixed ? "Other habits" : label}</Climb>
      <ul className="hone-prep__seen" aria-label={label}>
        {items
          .filter((item) => item !== read)
          .map((item) => (
            <li key={`${item.subject.kind}-${item.finding.key}`}>
              <Other
                read={item}
                ours={mixed && item.subject.kind !== "scout"}
                choose={choose}
              />
            </li>
          ))}
      </ul>
    </section>
  );
}

export function Other({
  read,
  ours,
  by,
  choose,
}: {
  read: Read;
  ours?: boolean;
  /** Who does it, where the page shows habits of more than one side. */
  by?: string;
  choose(key: Metric): void;
}) {
  const { finding } = read;
  const shown = useMemo(() => shownOf(read), [read]);
  const { near, pictures } = useStills(
    shown?.moment.clip
      ? momentStills({ id: shown.moment.clip, stills: shown.moment.stills })
      : {},
  );
  const times = count(finding);
  return (
    <button
      type="button"
      className="hone-prep__other"
      onClick={() => choose(finding.key)}
    >
      <span className="hone-prep__still" ref={near}>
        {shown ? (
          <FilmStill
            film={{ id: shown.film }}
            at={shown.moment.decision}
            picture={pictures.decision}
            sign={<HabitSign of={finding.key} />}
            follows
          >
            {times}
          </FilmStill>
        ) : (
          <span className="hone-prep__drawn">
            <HabitSign of={finding.key} />
            <span>{times}</span>
          </span>
        )}
      </span>
      <b>{topics[finding.key].name}</b>
      {(by || ours) && <small>{by ?? "Our team"}</small>}
    </button>
  );
}

/** The clips the count came from. Each one plays under the pointer. */
export function Seen({
  read,
  own,
  zone,
  children,
}: {
  read: Read;
  zone?: string;
  /** Our own name: a game against it was a game against us. */
  own: string;
  children?: ReactNode;
}) {
  const clips = useMemo(() => seenOf(read), [read]);
  if (!clips.length && !children) return null;
  return (
    <section className="hone-prep__clips" data-rated>
      <Climb as="h2">
        Seen <small>{count(read.finding)}</small>
      </Climb>
      {clips.length > 0 && (
        <ul className="hone-prep__seen">
          {clips.map((clip) => (
            <li key={clip.moment.id}>
              <Clip clip={clip} zone={zone} />
              <b>{clip.vs === own ? "Against us" : clip.vs}</b>
              <span>{dayLabel(clip.at, Date.now() / 1000, zone)}</span>
            </li>
          ))}
        </ul>
      )}
      {children}
    </section>
  );
}

function Clip({
  clip: { film, moment, at, vs },
  zone,
}: {
  clip: Shown;
  zone?: string;
}) {
  const { near, pictures } = useStills(
    moment.clip ? momentStills({ id: moment.clip, stills: moment.stills }) : {},
  );
  return (
    <div ref={near}>
      <FilmStill
        film={{ id: film }}
        at={moment.decision}
        picture={pictures.decision}
        label={`${dayLabel(at, Date.now() / 1000, zone)}, ${vs}`}
      >
        {stamps([moment.decision])[0]}
      </FilmStill>
    </div>
  );
}

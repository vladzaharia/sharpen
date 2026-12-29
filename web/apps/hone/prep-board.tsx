import {
  Film,
  Play,
  Route,
  Shield,
  Spline,
  Target,
  TrafficCone,
  Tv,
} from "lucide-react";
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
import { count, unitOf } from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import type { Activity } from "../../../src/training/practice";
import { dayLabel, plural } from "../../team/format";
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
import { Row, Rows } from "./one/row";
import { Start } from "./one/start";
import { Lines } from "./prep-lines";
import { Part, Place, type Tab } from "./prep-place";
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
  items: Read[];
  selected?: Metric | null;
  choose(key: Metric): void;
  /** What the page opens with when there is a clip. */
  start?: "rink" | "film";
  /** Names the list of habits. Without a name there is none. */
  label?: string;
  /** Names the other habits as pictures under the open one. */
  pictures?: string;
  /** What to press first on this page, beside the habit. */
  main?: ReactNode;
  /** What the page says when there is no habit. */
  empty: string[];
  /** What leads on from the page, beside what leads on from the habit. */
  actions?: ReactNode;
  /** What leads on after those. */
  more?: ReactNode;
  /** The clips the open habit was seen in. */
  seen?: ReactNode;
  /** The page opens with the open habit's count, so the habit says none. */
  counted?: boolean;
  /** What stands under the habit's links. */
  under?: ReactNode;
  /** Where the board is a view of Scouting: its tab, the club, the game, and
   * what stands beside it or over and under the list there. */
  place?: {
    tab: Tab;
    id: string;
    game?: string;
    aside?: ReactNode;
    dates?: ReactNode;
    foot?: ReactNode;
  };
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
        game={place.game}
        aside={
          <>
            {place.aside}
            {label && read && (
              <Part name={label}>
                {place.dates}
                <HabitRows
                  items={items}
                  read={read}
                  choose={choose}
                  label={label}
                />
              </Part>
            )}
            {place.foot}
          </>
        }
        below={
          <>
            {read && pictures && items.length > 1 && (
              <Others
                items={items}
                read={read}
                choose={choose}
                label={pictures}
              />
            )}
            {props.seen}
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
            more={props.more}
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
              start={props.start ?? "film"}
              actions={props.actions}
              rows={
                label &&
                items.length > 1 && (
                  <Habits
                    items={items}
                    read={read}
                    choose={choose}
                    label={label}
                  />
                )
              }
            />
          ) : (
            <BareIce lines={props.empty}>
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
  actions,
  more,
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
  actions?: ReactNode;
  more?: ReactNode;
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
  const filmed = (side === "film" || side === "do") && shown;
  const none = read.subject.kind === "scout" && !finding.hits;
  // The rows say how often; without them the line does.
  const line = !counted && (filmed || !rows) && (
    <p className="hone-prep__sample">
      {filmed && <strong>{topics[finding.key].name}</strong>}{" "}
      <b>{count(finding)}</b>{" "}
      <span className="hone-prep__of">{unitOf(finding.key, finding.seen)}</span>
    </p>
  );
  const toRink = (
    <Action sign={<Spline />} onClick={() => setSide("rink")}>
      On the rink
    </Action>
  );
  // On the ice the clip is the one large button, and beside the film the drill.
  const watch = placed && side === "rink" && shown;
  const under = placed ? (
    <>
      {line}
      {main}
      {watch ? (
        <Button
          variant="ink"
          size="big"
          wide
          className="hone-scout__watch"
          onClick={() => setSide("film")}
        >
          <Play aria-hidden />
          <span>
            Watch {stamps([shown.moment.end - shown.moment.start])[0]}
          </span>{" "}
          <small>{plural(seenOf(read, 99).length || 1, "clip")}</small>
        </Button>
      ) : (
        !main &&
        drill &&
        !none && (
          <Start
            drill={drill.x}
            label="Practice from film"
            onStart={() => surface.practice(drill.i, drill.detail)}
          />
        )
      )}
      <Links
        surface={surface}
        read={read}
        practice={Boolean(watch || main)}
        more={
          <>
            {side === "rink" && !shown && todo && (
              <Action sign={<Route />} onClick={() => setSide(todo)}>
                What to do
              </Action>
            )}
            {side !== "rink" && toRink}
            {more}
          </>
        }
      >
        {actions}
      </Links>
      {!filmed && !none && <Does read={read} />}
      {tail}
    </>
  ) : (
    <>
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
      </div>
      {rows}
      <Links
        surface={surface}
        read={read}
        practice
        more={filmed && start === "rink" && toRink}
      >
        {actions}
      </Links>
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
        <Words read={read} none={none} />
        {!placed && !none && <Does read={read} />}
        {under}
      </div>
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

/** The calls for the bench, each with the numbers it is for. */
export function Jobs({ jobs }: { jobs: Job[] }) {
  return (
    jobs.length > 0 && (
      <ul className="hone-scout__cues">
        {jobs.map(({ place: at, say, who }) => (
          <li key={at}>
            {who.length > 0 && (
              <span className="hone-scout__numbers">
                {who.map((p) => (
                  <b key={p.number + p.name}>
                    <span className="sr-only">{p.name}, </span>
                    {p.number}
                  </b>
                ))}
              </span>
            )}
            <div>
              <strong>{at}</strong>
              <span>{say}</span>
            </div>
          </li>
        ))}
      </ul>
    )
  );
}

/** A short name stands on one line, as large as the page is wide. */
export const titleOf = (name: string) => posterLines(name);

/** What they do, in words. */
function Words({ read, none }: { read: Read; none: boolean }) {
  const { finding, game } = read;
  const topic = topics[finding.key];
  if (none)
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
    </>
  );
}

/** What we do about it, for the skater and for the goalie. */
export function Does({ read }: { read: Read }) {
  const { key } = read.finding;
  const { action, more } = topics[key];
  return (
    <dl className="hone-prep__does">
      <div>
        <dt>{role(key) ?? place(key)}</dt>
        <dd>
          {action}
          {more && <span> {more}</span>}
        </dd>
      </div>
      <Keeper read={read} />
    </dl>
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
        <div className="hone-prep__keys">
          <div ref={setRow} />
          <div className="hone-prep__strip" ref={setStrip} />
        </div>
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
          whole
        />
        {children}
      </div>
      {seen}
    </div>
  );
}

/** What leads on from one habit: its film, its drills and its focus. */
export function Links({
  surface,
  read,
  practice,
  first,
  more,
  children,
}: {
  surface: Surface;
  read: Read;
  /** Stands before all of them. */
  first?: ReactNode;
  /** The drill has no large button of its own here. */
  practice?: boolean;
  more?: ReactNode;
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
      {first}
      {practice && !none && drill && (
        <Action
          sign={<TrafficCone />}
          aria-label={`Practice, ${drill.x.title}`}
          onClick={() => surface.practice(drill.i, drill.detail)}
        >
          Practice
        </Action>
      )}
      <Action
        sign={<Film />}
        aria-label={`Examples, ${name}`}
        onClick={() => surface.open({ name: "film", subject, key, game })}
      >
        Examples
      </Action>
      {!none && card && surface.learn && (
        <Action sign={<Target />} onClick={() => surface.learn?.(card.id)}>
          Game focus
        </Action>
      )}
      {example && (
        <Action
          sign={<Tv />}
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
      {children}
      {goalie && (
        <Action
          sign={<Shield />}
          aria-label={`Goalie drill, ${goalie.x.title}`}
          onClick={() => surface.practice(goalie.i, goalie.detail)}
        >
          Goalie drill
        </Action>
      )}
      <Lines surface={surface} read={read} />
      {more}
    </Actions>
  );
}

type List = {
  items: Read[];
  read: Read;
  choose(key: Metric): void;
  label: string;
};

/** Every habit with how often it was there. The one on the ice is lit. */
export function Habits({ items, read, choose, label }: List) {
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

/** Every habit with a picture of it. The one on the ice has the dot. */
function HabitRows({ items, read, choose, label }: List) {
  return (
    <Rows label={label}>
      {items.map((item) => (
        <HabitRow
          key={item.finding.key}
          read={item}
          here={item === read}
          choose={choose}
        />
      ))}
    </Rows>
  );
}

function HabitRow({
  read,
  here,
  choose,
}: {
  read: Read;
  here: boolean;
  choose(key: Metric): void;
}) {
  const { finding } = read;
  const { shown, near, picture } = useShown(read);
  return (
    <Row
      still={
        <span className="hone-scout__still" ref={near}>
          {shown ? (
            <FilmStill
              film={{ id: shown.film }}
              at={shown.moment.decision}
              picture={picture}
              sign={<HabitSign of={finding.key} />}
              follows
            />
          ) : (
            <HabitSign of={finding.key} />
          )}
        </span>
      }
      tab={shown && stamps([shown.moment.decision])[0]}
      name={topics[finding.key].name}
      fact={`${count(finding)} ${unitOf(finding.key, finding.seen)}`}
      here={here}
      onOpen={() => choose(finding.key)}
    />
  );
}

/** The clip that stands for a habit, and its still once it is near. */
function useShown(read: Read) {
  const shown = useMemo(() => shownOf(read), [read]);
  const { near, pictures } = useStills(
    shown?.moment.clip
      ? momentStills({ id: shown.moment.clip, stills: shown.moment.stills })
      : {},
  );
  return { shown, near, picture: pictures.decision };
}

/** The habits beside the open one, each as its clip or its line on the ice. */
function Others({ items, read, choose, label }: List) {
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
  const { shown, near, picture } = useShown(read);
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
            picture={picture}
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

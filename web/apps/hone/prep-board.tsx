import { Film, Play, Shield, Target, Timer } from "lucide-react";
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
import { count } from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import type { Scene } from "../../../src/training/motion";
import { dayLabel } from "../../team/format";
import { sampleScope } from "./card";
import {
  DrillReel,
  FilmMoments,
  FilmRuler,
  FilmStill,
  momentStills,
  Reel,
  useFilm,
  useStills,
} from "./film";
import { opportunityFor } from "./learning";
import { usePlayback } from "./lesson/playback";
import { posterLines } from "./library-words";
import { PlusMark } from "./mark";
import { HabitSign } from "./prep-rink";
import {
  chosen,
  keeperOf,
  type Read,
  role,
  type Shown,
  seenOf,
  shownOf,
} from "./prep-words";
import { Answer } from "./replay/answer";
import { stamps } from "./replay/clock";
import { useWide } from "./replay/use-wide";
import { observationTime, type Surface } from "./review/model";
import { drillFor } from "./training-choice";

type Side = "rink" | "film" | "do";
type Props = {
  surface: Surface;
  paint: Paint;
  /** The line of the page: who it is about and when. */
  name: string;
  fact?: ReactNode;
  /** What picks the games or the club the habits are from. */
  head?: ReactNode;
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
  empty?: ReactNode;
  /** What leads on from the page, beside what leads on from the habit. */
  actions?: ReactNode;
  /** What stands under the picture on a wide screen. */
  seen?: ReactNode;
  children?: ReactNode;
};

/** One habit at a time: the play on the ice or on film, what to do about it,
 * and the other habits under it. */
export function Board(props: Props) {
  const { surface, paint, items, selected, label, pictures } = props;
  const read = chosen(items, selected);
  const board = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const choose = (key: Metric) => {
    pressed.current = true;
    props.choose(key);
    board.current?.scrollIntoView({ block: "start" });
  };
  const key = read && `${read.subject.kind}-${read.finding.key}-${read.game}`;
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
          {props.head && <div className="hone-prep__pick">{props.head}</div>}
          {read ? (
            <Habit
              key={key}
              surface={surface}
              read={read}
              start={props.start ?? "film"}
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
            />
          ) : (
            <div className="hone-prep__none">
              {props.empty}
              {props.actions && <Actions>{props.actions}</Actions>}
            </div>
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
  start,
  main,
  rows,
  actions,
  seen,
}: {
  surface: Surface;
  read: Read;
  start: "rink" | "film";
  main?: ReactNode;
  rows?: ReactNode;
  actions?: ReactNode;
  seen?: ReactNode;
}) {
  const shown = useMemo(() => shownOf(read), [read]);
  const [side, setSide] = useState<Side>(
    shown && start === "film" ? "film" : "rink",
  );
  const wide = useWide();
  const { finding, game } = read;
  const drill = drillFor(finding.key);
  const below = seen && (
    <div
      {...(wide ? paintProps("black") : undefined)}
      className="hone-prep__below"
    >
      {seen}
    </div>
  );
  const scope = sampleScope(finding, !game);
  const filmed = side !== "rink" && shown;
  const line = (
    <p className="hone-prep__sample">
      {filmed && <strong>{topics[finding.key].name}</strong>}{" "}
      <b>{count(finding)}</b>
      {scope && <small>{scope}</small>}
    </p>
  );
  const under = (
    <>
      <div className="hone-prep__duo">
        {side === "rink" && shown && (
          <Button variant="primary" size="big" onClick={() => setSide("film")}>
            <Play aria-hidden /> Watch it
          </Button>
        )}
        {main}
      </div>
      {rows}
      <Links surface={surface} read={read}>
        {actions}
      </Links>
    </>
  );
  if (filmed)
    return (
      <OnFilm
        shown={filmed}
        side={side}
        onSide={setSide}
        line={line}
        wide={wide}
        seen={below}
      >
        {under}
      </OnFilm>
    );
  return (
    <div className="hone-prep__habit">
      <div {...paintProps("black")} className="hone-prep__picture">
        {drill && <Rink scene={drill.x.pair.show} />}
      </div>
      <div className="hone-prep__words" tabIndex={-1}>
        {line}
        <Words read={read} />
        {under}
      </div>
      {below}
    </div>
  );
}

function Rink({ scene }: { scene: Scene }) {
  const playback = usePlayback(scene, false);
  return (
    <div className="hone-prep__rink">
      <DrillReel scene={scene} playback={playback} path bleed plays />
    </div>
  );
}

/** A short name stands on one line, as large as the page is wide. */
const titleOf = (name: string) =>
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
          <dt>{role(finding.key)}</dt>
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

function OnFilm({
  shown: { film: id, moment, at, vs },
  side,
  onSide,
  line,
  wide,
  seen,
  children,
}: {
  shown: Shown;
  side: "film" | "do";
  onSide(side: Side): void;
  line: ReactNode;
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
  return (
    <div className="hone-prep__habit">
      {!wide && line}
      <div {...paintProps("black")} className="hone-prep__picture">
        <div className="hone-prep__film" ref={near}>
          <Reel
            film={film}
            label={`${dayLabel(at)}, ${vs}`}
            picture={pictures.decision ?? pictures.before}
            bleed
          />
          <div
            className="hone-prep__stage"
            data-side={side}
            ref={setStage}
            aria-hidden={side === "film" || undefined}
          />
        </div>
        <div className="hone-prep__strip" ref={setStrip} />
        {side === "film" && (
          <>
            <FilmRuler film={film} label="Time of the clip" bleed />
            {parts && (
              <FilmMoments
                film={film}
                moment={parts}
                times={stamps([parts.before, parts.decision, parts.after])}
                plain
              />
            )}
          </>
        )}
      </div>
      <div className="hone-prep__words" tabIndex={-1}>
        {wide && line}
        <Answer
          moment={moment}
          film={film}
          goalie={moment.goalie}
          side={side}
          onSide={onSide}
          stage={stage}
          strip={strip}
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
  children,
}: {
  surface: Surface;
  read: Read;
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
  const film = example && `Game film · ${observationTime(example.clip.at)}`;
  return (
    <Actions>
      {example && (
        <Action
          sign={<Play />}
          aria-label={`${film} · ${name}`}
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
          {film}
        </Action>
      )}
      <Action
        sign={<Film />}
        aria-label={`History and examples · ${name}`}
        onClick={() => surface.open({ name: "film", subject, key, game })}
      >
        History and examples
      </Action>
      {!none && drill && (
        <Action
          sign={<Timer />}
          aria-label={`Practice · ${drill.x.title}`}
          onClick={() => surface.practice(drill.i, drill.detail)}
        >
          {drill.x.title}
        </Action>
      )}
      {goalie && (
        <Action
          sign={<Shield />}
          aria-label={`Goalie drill · ${goalie.x.title}`}
          onClick={() => surface.practice(goalie.i, goalie.detail)}
        >
          {goalie.x.title}
        </Action>
      )}
      {!none && card && surface.learn && (
        <Action sign={<Target />} onClick={() => surface.learn?.(card.id)}>
          Game focus
        </Action>
      )}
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
function Habits({ items, read, choose, label }: Rows) {
  const mixed = items.some((r) => r.subject.kind !== read.subject.kind);
  return (
    <ul className="hone-prep__habits" aria-label={label}>
      {items.map((item) => {
        const { finding, subject, game } = item;
        const { name, denom } = topics[finding.key];
        const scope = sampleScope(finding, !game);
        return (
          <li key={`${subject.kind}-${finding.key}`}>
            <button
              type="button"
              aria-pressed={item === read}
              onClick={() => choose(finding.key)}
            >
              <span className="hone-prep__name">{name}</span>
              <Ticks hits={finding.hits} seen={finding.seen} />
              <b>{count(finding)}</b>
              <small>
                {mixed &&
                  (subject.kind === "scout" ? "Opponent · " : "Our team · ")}
                {denom}
                {scope && ` · ${scope}`}
              </small>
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

function Other({
  read,
  ours,
  choose,
}: {
  read: Read;
  ours: boolean;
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
      {ours && <small>Our team</small>}
    </button>
  );
}

/** One slanted mark for every time it could have happened. */
export function Ticks({ hits, seen }: { hits: number; seen: number }) {
  const marks = Math.min(seen, 10);
  const lit = seen > 10 ? Math.round((hits / seen) * 10) : hits;
  return (
    <span className="hone-prep__ticks" aria-hidden="true">
      {Array.from({ length: marks }, (_, at) => (
        <i
          // biome-ignore lint/suspicious/noArrayIndexKey: the marks are a fixed row
          key={at}
          data-on={at < lit || undefined}
          style={{ "--at": at } as React.CSSProperties}
        />
      ))}
    </span>
  );
}

/** The clips the count came from. Each one plays under the pointer. */
export function Seen({ read }: { read: Read }) {
  const clips = useMemo(() => seenOf(read), [read]);
  if (!clips.length) return null;
  return (
    <section className="hone-prep__clips">
      <Climb as="h2">
        Seen <small>{count(read.finding)}</small>
      </Climb>
      <ul className="hone-prep__seen">
        {clips.map((clip) => (
          <li key={clip.moment.id}>
            <Clip clip={clip} />
            <span>
              {dayLabel(clip.at)} · vs {clip.vs}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Clip({ clip: { film, moment, at, vs } }: { clip: Shown }) {
  const { near, pictures } = useStills(
    moment.clip ? momentStills({ id: moment.clip, stills: moment.stills }) : {},
  );
  return (
    <div ref={near}>
      <FilmStill
        film={{ id: film }}
        at={moment.decision}
        picture={pictures.decision}
        label={`${dayLabel(at)}, ${vs}`}
      />
    </div>
  );
}

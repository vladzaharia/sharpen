import {
  Film,
  Flag,
  MapPin,
  Play,
  Target,
  Timer,
  TrafficCone,
  Tv,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Action,
  Actions,
  Block,
  Button,
  ListRow,
  Poster,
  RowList,
  SegmentTime,
  Strip,
} from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { GAME_PREP, REVIEWS } from "../../../src/copy";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import type { HoneGame, Recap } from "../../../src/team/coaching/view";
import { previewDrill } from "../../../src/training/practice";
import { RinkPlace } from "../../rinks/place";
import { useTop } from "../../shell/stage";
import { Styles } from "../../shell/styles";
import { clock, dayLabel } from "../../team/format";
import { opportunityFor } from "./learning";
import { PlusMark } from "./mark";
import { OnFilm, Other, Rink, titleOf } from "./prep-board";
import mineStyles from "./prep-mine.css?url";
import { FilmReport, MineExamples, Say } from "./prep-mine-side";
import { Unit } from "./prep-mine-unit";
import {
  answerTo,
  countOf,
  matesOf,
  mineOf,
  mineShown,
  playedOf,
  within,
} from "./prep-mine-words";
import { paintOf } from "./prep-paint";
import { BareIce, HabitMap, Nothing } from "./prep-rink";
import { Counted } from "./prep-verdict";
import { type Read, result, type Verdict } from "./prep-words";
import { toWorkOn, workOn } from "./prep-work";
import { useWide } from "./replay/use-wide";
import { GameCues } from "./review/focus";
import { playerReplay, type Surface, scout } from "./review/model";
import { coachingSetup, drillFor } from "./training-choice";

/** A player's own preparation: one thing to do, then what they will do. */
export function MyPrep({
  surface,
  phase,
  selected,
}: {
  surface: Surface;
  phase?: number;
  selected?: Metric | null;
}) {
  const { data } = surface;
  const after = phase === 2;
  const game = after ? data.last : data.next;
  if (!game) return <NoGame surface={surface} after={after} />;
  const Page = after ? After : Before;
  return (
    <>
      <Styles href={mineStyles} />
      <Page surface={surface} game={game} selected={selected} />
    </>
  );
}

type PageProps = {
  surface: Surface;
  game: HoneGame;
  selected?: Metric | null;
};

function Before({ surface, game, selected }: PageProps) {
  const { data, select, open } = surface;
  const mine = useMemo(() => mineOf(data), [data]);
  const paint = paintOf(surface.color);
  useTop(paint);
  const { zone, day } = { zone: data.timeZone, day: game.startsAt };
  const unit = mine.goalie ? [] : matesOf(game);
  const club = scout(data, game.opponent)?.name ?? game.title;
  // My own report leads when nothing of mine was counted.
  const own = mine.items[0]?.subject.kind === "personal";
  return (
    <>
      <Mine
        surface={surface}
        paint={paint}
        name={game.title}
        fact={
          <>
            {/* Past six days a weekday reads as this week: give the date. */}
            {day - data.now > 6 * 86400
              ? dayLabel(day, Date.now() / 1000, zone)
              : dayLabel(day, Date.now() / 1000, zone).split(" ")[0]}{" "}
            <SegmentTime time={clock(day, zone)} />
          </>
        }
        items={mine.items}
        goalie={mine.goalie}
        recap={mine.recap}
        leads={!own}
        self={(game.unit.find((p) => p.self) ?? data.practice.self)?.number}
        club={club}
        selected={selected}
        choose={(key) => select({ name: "prep", key })}
        unit={unit.length > 0 && <Unit mates={unit} color={surface.color} />}
      />
      <section {...paintProps(paint)} className="hone-prep__list">
        {game.rink && (
          <p className="hone-prep-mine__where">
            <MapPin aria-hidden />{" "}
            <RinkPlace rink={game.rink}>{game.rink}</RinkPlace>
          </p>
        )}
        <GameCues surface={surface} game={game.id} />
      </section>
      {data.last && (
        <Strip
          paint="snow"
          sign={<Flag />}
          name="After the game"
          fact={data.last.title}
          onPress={() => open({ name: "prep", phase: 2, key: undefined })}
        />
      )}
    </>
  );
}

function After({ surface, game, selected }: PageProps) {
  const { data, select, open } = surface;
  const played = useMemo(() => playedOf(data, game), [data, game]);
  const paint = "snow";
  useTop(paint);
  const goalie = played.items.some(
    ({ finding }) => topics[finding.key].kind === "goalie",
  );
  const { next } = data;
  return (
    <>
      <Mine
        surface={surface}
        paint={paint}
        name={game.title}
        fact={
          game.score
            ? result(game.score)
            : dayLabel(game.startsAt, Date.now() / 1000, data.timeZone)
        }
        items={played.items}
        verdicts={played.verdicts}
        goalie={goalie}
        recap={played.recap}
        leads={!played.items.length}
        self={data.practice.self?.number}
        club={game.title}
        selected={selected}
        choose={(key) => select({ name: "prep", phase: 2, key })}
        game={game}
      />
      {next && (
        <Strip
          paint={paintOf(surface.color)}
          name={GAME_PREP}
          fact={next.title}
          onPress={() => open({ name: "prep", key: undefined })}
        />
      )}
    </>
  );
}

type MineProps = {
  surface: Surface;
  paint: Paint;
  name: string;
  fact: ReactNode;
  items: Read[];
  verdicts?: Verdict[];
  goalie: boolean;
  recap?: Recap;
  /** Whether the film report stands first, as nothing of mine was counted. */
  leads: boolean;
  self?: string | null;
  /** The other club, by the name a player knows it by. */
  club: string;
  selected?: Metric | null;
  choose(key: Metric): void;
  /** Whom I play with. */
  unit?: ReactNode;
  /** A game that was played. */
  game?: HoneGame;
};

/** One thing at a time, in the frame of the team's own prep. */
function Mine(props: MineProps) {
  const { surface, items, selected, recap, leads } = props;
  const picked = items.find((item) => item.finding.key === selected);
  const report = !picked && leads ? recap : undefined;
  const read = picked ?? (report ? undefined : items[0]);
  const board = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const choose = (key: Metric) => {
    pressed.current = true;
    props.choose(key);
    board.current?.scrollIntoView({ block: "start" });
  };
  const key = read?.finding.key;
  // The button that was pressed is gone with its page: go on from the words.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new habit
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    board.current
      ?.querySelector<HTMLElement>(".hone-prep__words")
      ?.focus({ preventScroll: true });
  }, [key]);
  const others = items.filter((item) => item !== read);
  const seen = others.length > 0 && (
    <section className="hone-prep__clips">
      <ul className="hone-prep__seen" aria-label="More for this game">
        {others.map((item) => (
          <li key={item.finding.key}>
            <Other read={item} by={sideOf(item, props.club)} choose={choose} />
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="hone-prep__board hone-prep-mine" ref={board}>
      <Block
        id="habit"
        paint={props.paint}
        shut={{
          sign: <PlusMark label="Hone+" />,
          name: props.name,
          fact: props.fact,
        }}
      >
        {read ? (
          <MyHabit
            key={key}
            {...props}
            choose={choose}
            read={read}
            seen={seen}
          />
        ) : report ? (
          <MyReport {...props} recap={report} seen={seen} />
        ) : (
          <BareIce lines={["No film", "yet"]}>
            <Replays surface={surface} />
            <Actions>
              <More {...props} />
            </Actions>
          </BareIce>
        )}
        {!read && !report && props.unit}
      </Block>
    </div>
  );
}

const sideOf = ({ subject }: Read, club: string) =>
  subject.kind === "scout"
    ? club
    : subject.kind === "team"
      ? "Our team"
      : "You";

function Below({ children }: { children: ReactNode }) {
  const wide = useWide();
  return (
    children && (
      <div
        {...(wide ? paintProps("black") : undefined)}
        className="hone-prep__below"
      >
        {children}
      </div>
    )
  );
}

function MyHabit({
  read,
  seen,
  ...props
}: MineProps & { read: Read; seen: ReactNode }) {
  const { surface, goalie, self, items, choose, verdicts } = props;
  const { finding, subject } = read;
  const { key } = finding;
  const theirs = subject.kind === "scout";
  const shown = useMemo(() => mineShown(read, goalie), [read, goalie]);
  const [side, setSide] = useState<"film" | "do">("film");
  const wide = useWide();
  const drill = drillFor(key, theirs && goalie);
  const answer = answerTo(read);
  const verdict = verdicts?.find((v) => v.finding.key === key);
  const line = verdict ? undefined : (
    <p className="hone-prep__sample">
      <strong>{topics[key].name}</strong> <b>{countOf(finding)}</b>
    </p>
  );
  const head = verdict && <Counted of={verdict} zone={surface.data.timeZone} />;
  const target = props.game ? toWorkOn(items, props.selected) : undefined;
  const job = target && workOn(surface, target);
  const under = (
    <>
      {job && (
        <div className="hone-prep__duo">
          <Button
            variant="primary"
            size="big"
            disabled={job.disabled}
            onClick={job.press}
          >
            <TrafficCone aria-hidden /> {job.words}
          </Button>
        </div>
      )}
      {drill && (
        <div className="hone-prep__duo">
          <Button
            variant={job ? undefined : "primary"}
            size="big"
            onClick={() => surface.practice(drill.i, drill.detail)}
          >
            <Timer aria-hidden /> Practice {within(drill.x.title)}
          </Button>
        </div>
      )}
      <Actions>
        <MineExamples surface={surface} read={read} />
        <More {...props} read={read} />
      </Actions>
    </>
  );
  if (shown)
    return (
      <OnFilm
        zone={surface.data.timeZone}
        shown={shown}
        side={side}
        onSide={(next) => setSide(next === "do" ? "do" : "film")}
        line={line}
        head={head}
        wide={wide}
        seen={
          <>
            <Below>{seen}</Below>
            {props.unit}
          </>
        }
        self={subject.kind === "personal" ? (self ?? undefined) : undefined}
        lead={theirs ? undefined : answer.say}
      >
        {under}
      </OnFilm>
    );
  return (
    <div className="hone-prep__habit">
      <div
        {...paintProps("black")}
        className={`hone-prep__picture${drill ? "" : " hone-prep__picture--map"}`}
      >
        {drill ? (
          <Rink drill={drill.x} />
        ) : (
          <HabitMap items={items} read={read} choose={choose} />
        )}
      </div>
      <div className="hone-prep__words" tabIndex={-1}>
        {head}
        {line}
        <Poster as="h2" lines={titleOf(answer.say)} />
        <p className="hone-prep__say">{answer.action}</p>
        {under}
      </div>
      <Below>{seen}</Below>
      {props.unit}
    </div>
  );
}

/** Nothing of mine was counted: my film report says what to do first. */
function MyReport({
  recap,
  seen,
  ...props
}: MineProps & { recap: Recap; seen: ReactNode }) {
  const { surface } = props;
  const drill = previewDrill(recap.drill);
  return (
    <div className="hone-prep__habit">
      <div {...paintProps("black")} className="hone-prep__picture">
        {drill && <Rink drill={drill} />}
      </div>
      <div className="hone-prep__words" tabIndex={-1}>
        <Poster as="h2" lines={titleOf(drill?.title ?? "Film report")} />
        <p className="hone-prep__say">{recap.plan.before}</p>
        {drill && (
          <div className="hone-prep__duo">
            <Button
              variant="primary"
              size="big"
              onClick={() =>
                surface.practice(recap.drill, coachingSetup(recap.drill))
              }
            >
              <Timer aria-hidden /> Practice {within(drill.title)}
            </Button>
          </div>
        )}
        <Actions>
          <More {...props} recap={recap} />
        </Actions>
      </div>
      <Below>{seen}</Below>
      {props.unit}
    </div>
  );
}

/** What leads on from the page: beside it, or to a page of its own. */
function More({
  surface,
  items,
  recap,
  read,
  game,
  choose,
}: MineProps & { read?: Read }) {
  const { data, staff, learn, open } = surface;
  const cues = items.filter(({ subject }) => subject.kind === "team");
  const card =
    read && opportunityFor(data, read.subject, read.finding.key, read.game);
  const replay = game && playerReplay(data, staff, game.id, recap);
  return (
    <>
      {cues.length > 0 && !game && <Say cues={cues} choose={choose} />}
      {recap && <FilmReport surface={surface} recap={recap} />}
      {card && learn && (
        <Action sign={<Target />} onClick={() => learn(card.id)}>
          Practice from film
        </Action>
      )}
      {game && (
        <Action
          sign={<Film />}
          onClick={() => open({ name: "review", game: game.id })}
        >
          {REVIEWS}
        </Action>
      )}
      {replay && surface.replay && (
        <Action sign={<Play />} onClick={() => surface.replay?.(replay)}>
          Watch replay
        </Action>
      )}
    </>
  );
}

/** The one way on where there is nothing to read yet. */
function Replays({ surface: { visit } }: { surface: Surface }) {
  return (
    visit && (
      <div className="hone-prep__duo">
        <Button
          variant="primary"
          size="big"
          onClick={() => visit({ page: "replays" })}
        >
          <Tv aria-hidden /> Game replays
        </Button>
      </div>
    )
  );
}

function NoGame({ surface, after }: { surface: Surface; after: boolean }) {
  const { data, open } = surface;
  const other = after ? data.next : data.last;
  const label = after ? "Next game" : "Last game";
  return (
    <Nothing
      name={after ? "After the game" : GAME_PREP}
      lines={after ? ["No previous", "game"] : ["No upcoming", "game"]}
    >
      {other ? (
        <RowList label={label}>
          <ListRow
            name={other.title}
            meta={
              other.score
                ? `${dayLabel(other.startsAt, Date.now() / 1000, data.timeZone)}, ${result(other.score)}`
                : dayLabel(other.startsAt, Date.now() / 1000, data.timeZone)
            }
            open={
              <button
                type="button"
                onClick={() => open({ name: "prep", phase: after ? 0 : 2 })}
              />
            }
          />
        </RowList>
      ) : (
        <Replays surface={surface} />
      )}
    </Nothing>
  );
}

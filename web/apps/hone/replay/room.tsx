import { ChevronDown, ChevronLeft } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "../../../../packages/ui/src/buttons";
import { Crest } from "../../../../packages/ui/src/crest";
import { Group } from "../../../../packages/ui/src/group";
import { LayerHome } from "../../../../packages/ui/src/layers";
import { paintProps } from "../../../../packages/ui/src/paint";
import { ListRow, RowList } from "../../../../packages/ui/src/rows";
import { Empty } from "../../../../packages/ui/src/states";
import { SCRIMMAGES } from "../../../../src/copy";
import type { Shape } from "../../../../src/team/coaching/clip-drawing";
import {
  type ReplaySpot,
  viewStretch,
} from "../../../../src/team/coaching/replay-format";
import { printNumber } from "../../../../src/team/coaching/replay-print";
import { filmClock } from "../../../../src/team/film-facts";
import { useRinkBar } from "../../../ice/controls";
import listStyles from "../../../parts/season/figures.css?url";
import { PageBack } from "../../../shell/back";
import { Task } from "../../../shell/side";
import { useTop } from "../../../shell/stage";
import { RowLead } from "../../gameday/team-event-row";
import { clubZone } from "../club-zone";
import { Bare } from "../empty/art";
import momentsStyles from "../film/moments.css?url";
import stillStyles from "../film/still.css?url";
import { momentStills } from "../film/stills";
import { FilmStyles } from "../film/styles";
import { FullScreenButton } from "../full-screen";
import { PlusMark } from "../mark";
import { ALL_FILM } from "../one/names";
import { unsent } from "../review/sendable";
import { Angles } from "./angles";
import anglesStyles from "./angles.css?url";
import answerStyles from "./answer.css?url";
import type { AnswerSide } from "./answer-paint";
import { useAsked } from "./asked";
import { useAwake } from "./awake";
import { chaseOf, pressed } from "./chase";
import { ClipsList } from "./clips-list";
import { DrawKey, tenthOf, useDraw, useSendable } from "./draw";
import drawStyles from "./draw.css?url";
import { Drawings } from "./drawings";
import { marked } from "./event-filter";
import { EventsPanel } from "./events";
import eventsStyles from "./events.css?url";
import { makeEye } from "./eye";
import figuresStyles from "./figures.css?url";
import { AllFiguresSide, FilmNumbers, useFilmNumbers } from "./film-numbers";
import { GameLine } from "./game-line";
import gameLineStyles from "./game-line.css?url";
import { Score, Stage } from "./glass";
import glassStyles from "./glass.css?url";
import { IceMap, Missed } from "./ice-map";
import {
  FollowList,
  OnTheIce,
  same,
  team,
  useMyNumber,
  useOnIce,
  WhoKey,
  wordFor,
} from "./ice-row";
import iceRowStyles from "./ice-row.css?url";
import { IsYouQuestion, IsYouRow, useIsYou } from "./is-you";
import isYouStyles from "./is-you.css?url";
import { JerseyFrames } from "./jersey-frames";
import jerseyStyles from "./jersey-frames.css?url";
import { Keys, MiniBar, type Opened } from "./keys";
import keysStyles from "./keys.css?url";
import { Knobs } from "./knobs";
import knobsStyles from "./knobs.css?url";
import lowStyles from "./low.css?url";
import { reelSaid, ShiftsKey, ShiftsOver } from "./my-shifts";
import shiftsStyles from "./my-shifts.css?url";
import { NameOf, rowOf, useMates, useNames } from "./names";
import type { Chosen } from "./on-ice";
import { Overview } from "./overview";
import { spoken } from "./pause";
import pauseStyles from "./pause.css?url";
import { angleName, PictureRow } from "./picture-row";
import { frozenAt, Question } from "./question";
import questionStyles from "./question.css?url";
import { iceTime, shiftFilm } from "./reel";
import { RestingKeys, RestingWays } from "./resting";
import rinkStyles from "./rink.css?url";
import roomStyles from "./room.css?url";
import { rowJersey } from "./row-jersey";
import { reportLabel } from "./scope";
import { ShiftBar, ShiftRows } from "./shift-bar";
import { FilmSides } from "./sides";
import { Sightings } from "./sightings";
import standStyles from "./stand.css?url";
import { ReviewStops } from "./stops";
import { FilmStrip } from "./strip";
import { shiftsNow } from "./tap-visit";
import { useGround, useTold } from "./told";
import { lineOf } from "./trails";
import { TrailsPanel } from "./trails-key";
import type { Desk } from "./use-desk";
import { useLow, useWide } from "./use-wide";
import {
  firstWay,
  heldSwitch,
  nearestStudy,
  neighbor,
  outcome,
  stopKey,
  type Way,
} from "./way";
import { Ways } from "./ways";
import passingStyles from "./world/passing.css?url";
import { PassingPanel } from "./world/passing-panel";
import { putBack, usePictures } from "./world/pictures";
import spaceStyles from "./world/space.css?url";
import worldStyles from "./world/world.css?url";
import {
  useWrongNumber,
  WrongNumberRows,
  WrongNumberSides,
} from "./wrong-number";
import wrongNumberStyles from "./wrong-number.css?url";

/** What stands over the film: which game it is, and the way to the others. */
export type Heading = {
  name: string;
  fact?: string;
  back(): void;
  /** `name` says day and opponent in one; a row of the games shows them apart. */
  games: readonly {
    id: string;
    name: string;
    opponent: string;
    startsAt: number;
    /** An ice session: nobody was played, so there is no crest. */
    ice: boolean;
  }[];
  game?: string;
  select?(id: string): void;
};

// All of them come with the room. A sheet that is new later holds back the
// whole room until it is there, and the film would start over.
const sheets = [
  standStyles,
  roomStyles,
  figuresStyles,
  listStyles,
  wrongNumberStyles,
  isYouStyles,
  glassStyles,
  keysStyles,
  gameLineStyles,
  iceRowStyles,
  shiftsStyles,
  anglesStyles,
  knobsStyles,
  questionStyles,
  rinkStyles,
  eventsStyles,
  momentsStyles,
  answerStyles,
  jerseyStyles,
  stillStyles,
  worldStyles,
  pauseStyles,
  drawStyles,
  passingStyles,
  spaceStyles,
  lowStyles,
];

type View =
  | "default"
  | "events"
  | "loading"
  | "failed"
  | "empty"
  | "noclip"
  | "follow"
  | "heat"
  | "moment"
  | "answer"
  | "goalie";

const panels: Record<Way, string> = {
  film: "clips",
  question: "moment",
  line: "follow",
  heat: "heat",
  events: "events",
};

/** A film stands on black in every theme. */
function Top() {
  useTop("black", false);
  return null;
}

/** The page around a film: its ground, its name, and what stands below. */
export function Frame({
  view,
  heading,
  children,
  room,
  desk,
  side = "film",
  ice,
  onKeyDown,
  drawing,
  stopped,
}: {
  view: View;
  /** Which side of an answer stands. */
  side?: AnswerSide;
  ice?: "lesson" | "replay";
  /** Without one the film stands inside another page. */
  heading?: Heading;
  children: ReactNode;
  room?: RefObject<HTMLElement | null>;
  desk?: Desk;
  onKeyDown?: (event: React.KeyboardEvent) => void;
  /** The picture is drawn on, and the rest of the page waits. */
  drawing?: boolean;
  /** The film stopped at something drawn for the reader. */
  stopped?: boolean;
}) {
  const [choosing, choose] = useState(false);
  const low = useLow();
  // A phone on its side: the head and the menu make room, all else stays in reach.
  const beside =
    low && !!heading && !desk?.wide && view !== "empty" && view !== "failed";
  const goals = desk?.session?.goals;
  const result = heading?.fact ?? (goals?.length ? outcome(goals) : undefined);
  const others = heading?.games.some((game) => game.id !== heading.game);
  const name = heading && (
    <>
      <PlusMark label="Hone+" tag={false} />
      <b>
        <span>{heading.name}</span>
        {others && <ChevronDown aria-hidden />}
      </b>
      {result && <em>{result}</em>}
    </>
  );
  // The shell's own arrow is away with its head.
  const bare = beside || !!desk?.wide;
  const up = heading && (
    <button
      type="button"
      className="hone-room__name-up"
      aria-label="Back to Hone+"
      onClick={heading.back}
    >
      <ChevronLeft aria-hidden />
    </button>
  );
  return (
    <section
      {...paintProps("black")}
      className={
        ice
          ? "hone-room hone-low hone-stand hone-rink-screen"
          : "hone-room hone-low hone-stand"
      }
      aria-label="Film"
      ref={room}
      data-view={view}
      data-clip={heading ? undefined : ""}
      data-full={desk?.wide ? true : beside ? "beside" : undefined}
      data-ice={ice}
      data-playing={desk?.state.playing || undefined}
      data-off={desk ? undefined : ""}
      data-drawing={drawing || undefined}
      data-stopped={stopped || undefined}
      data-drawn={(view === "answer" && side === "do") || undefined}
      onKeyDown={onKeyDown}
    >
      {sheets.map((href) => (
        <FilmStyles key={href} href={href} />
      ))}
      {heading && (
        <>
          <Top />
          <div className="hone-room__name">
            <h1 className="sr-only">{heading.name}</h1>
            {others ? (
              <button
                type="button"
                className="hone-room__name-press"
                aria-haspopup="dialog"
                onClick={() => choose(true)}
              >
                {name}
              </button>
            ) : (
              <div className="hone-room__name-press">{name}</div>
            )}
            <PageBack onBack={heading.back}>{!bare && up}</PageBack>
            {bare && up}
          </div>
          {choosing && (
            <LayerHome value={desk?.wide ? desk.room.current : null}>
              <Games heading={heading} close={() => choose(false)} />
            </LayerHome>
          )}
        </>
      )}
      {children}
    </section>
  );
}

function Games({ heading, close }: { heading: Heading; close(): void }) {
  return (
    <Task title="Game film" paint="plus" onClose={close}>
      <ul className="hone-room__games">
        {heading.games.map((game) => (
          <li key={game.id}>
            <button
              type="button"
              aria-current={game.id === heading.game || undefined}
              onClick={() => {
                if (game.id !== heading.game) heading.select?.(game.id);
                close();
              }}
            >
              {game.name}
            </button>
          </li>
        ))}
      </ul>
    </Task>
  );
}

/** The team's other games, as games stand everywhere. */
function OtherGames({ heading }: { heading: Heading }) {
  const others = heading.games.filter((game) => game.id !== heading.game);
  if (!others.length) return null;
  return (
    <Group name="Other games" heading="h3" aria-label="Other games">
      <RowList label="Other games" cells={{ lead: true, last: true }}>
        {others.map((game) => {
          // A session is named with its rink: the rink is the line under it.
          const [name = "", ...place] = game.opponent.split(", ");
          return (
            <ListRow
              key={game.id}
              item={game.id}
              lead={
                <RowLead at={game.startsAt} zone={clubZone()}>
                  {!game.ice && <Crest team={{ name }} size={32} decorative />}
                </RowLead>
              }
              name={name}
              meta={place.join(", ")}
              open={
                <button
                  type="button"
                  onClick={() => heading.select?.(game.id)}
                />
              }
            />
          );
        })}
      </RowList>
    </Group>
  );
}

/** A dark field where the film would be, and what can be done about it. */
export function NoFilm({
  view,
  heading,
  children,
}: {
  view: "loading" | "failed" | "empty" | "noclip";
  heading?: Heading;
  children: ReactNode;
}) {
  // A game without film has no film, tools or ways to watch: the field is the page.
  if (view === "empty")
    return (
      <Frame view={view} heading={heading}>
        <div {...paintProps("black")} className="hone-room__none">
          {children}
          {heading && <OtherGames heading={heading} />}
        </div>
      </Frame>
    );
  // Nothing plays, so there is nothing to work the film with.
  if (view === "failed" && heading)
    return (
      <Frame view={view} heading={heading}>
        <div className="hone-room__broke">{children}</div>
      </Frame>
    );
  return (
    <Frame view={view} heading={heading}>
      <div className="hone-room__view">
        <div className="hone-glass__stage">
          <div className="hone-glass__wait">{children}</div>
        </div>
        <RestingKeys />
      </div>
      <div className="hone-room__block-body">
        {heading && <RestingWays />}
        {heading && (
          <div className="hone-room__panel hone-room__panel--games">
            {view !== "loading" && <OtherGames heading={heading} />}
          </div>
        )}
      </div>
    </Frame>
  );
}

/** A film that is no longer there: the fact, and the way to its list. */
export function GoneFilm({
  heading,
  session,
}: {
  heading?: Heading;
  /** It was of one of the team's own sessions, which have a list of their own. */
  session?: boolean;
}) {
  const other = heading?.games.find((game) => game.id !== heading.game);
  const gone = "Film not found";
  // Inside another page the film's own field says it, small.
  if (!heading)
    return (
      <NoFilm view="failed">
        <p role="alert">{gone}</p>
      </NoFilm>
    );
  const { select, back } = heading;
  const [on, go] =
    session && select
      ? [SCRIMMAGES, () => select("")]
      : other && select
        ? [ALL_FILM, () => select(other.id)]
        : ["Back to Hone+", back];
  return (
    <NoFilm view="empty" heading={heading}>
      <Bare of="clips" />
      <Empty
        poster
        action={
          <Button variant="primary" size="big" wide onClick={go}>
            {on}
          </Button>
        }
      >
        {gone}
      </Empty>
    </NoFilm>
  );
}

/** The way back after a move. */
function Back({
  field,
}: {
  field: NonNullable<ReturnType<typeof usePictures>["field"]>;
}) {
  const { compare, original, id, back } = field;
  return (
    <div className="hone-room__step">
      {compare && (
        <button
          type="button"
          className="hone-room__back"
          onClick={() => compare(!original)}
        >
          {original ? "Moved" : "As played"}
        </button>
      )}
      <button
        type="button"
        className="hone-room__back"
        aria-label="Put back everybody"
        onClick={(event) => putBack(event, id, back)}
      >
        Put back
      </button>
    </div>
  );
}

/** The film page: the picture, what controls it, and the ways to watch. */
export function Room({
  desk,
  heading,
  unmarked,
  recorded,
}: {
  desk: Desk;
  heading?: Heading;
  unmarked?: () => void;
  recorded?: boolean;
}) {
  const { state, net, log, session, bookmark, own, index, studying } = desk;
  const asked = useAsked(desk);
  const film = useContext(FilmSides);
  const [steps, setSteps] = useState<HTMLElement | null>(null);
  const [names, setNames] = useState<HTMLElement | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [compare, setCompare] = useState<HTMLElement | null>(null);
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [laid, lay] = useState(false);
  const [below, setBelow] = useState<HTMLElement | null>(null);
  const aside = useWide();
  const now = state.seconds;
  const [way, setWay] = useState<Way>(() =>
    firstWay(bookmark?.chart, studying, bookmark?.way, desk.map),
  );
  // A closed question goes back to where it was opened from.
  const [from, setFrom] = useState<Way>("film");
  if (way !== "question" && from !== way) setFrom(way);
  desk.ways.current = way;
  // Whom the page follows. Nobody: the picture is the play's, the line is mine.
  const [who, choose] = useState<Chosen>();
  const tap = useIsYou(desk, !!heading && own);
  const [open, set] = useState<Opened>();
  // The second of the film somebody draws on.
  const [drawing, setDrawing] = useState<{ at: number; keys: boolean }>();
  const [filmed, setFilmed] = useState(true);
  const [toHold, setToHold] = useState<Shape[]>();
  const inked = !!drawing;
  const [eye] = useState(makeEye);
  const ground = useGround();
  const pictures = usePictures({
    drawing: useMemo(
      () => (inked ? { film: filmed } : undefined),
      [inked, filmed],
    ),
    overhead: eye.above,
    marked: toHold,
    passingOpen: open === "passing",
    id: heading ? desk.id : (ground ?? ""),
    recorded: heading ? recorded : !!ground,
    bare: !heading,
    now,
    playing: state.playing,
    seek: desk.seekNumber,
    sample: () => desk.deck.current?.betweenFrames(),
    // A clip has its own grant: it plays on without the game's record.
    unavailable: heading && desk.unavailable,
    review: way === "question",
    lesson: way === "question" && asked.side === "do",
    who,
    away: way !== "film" && way !== "question",
    // A picture is chosen from the film, so anything else closes.
    leave: () => {
      if (way !== "film") go("film");
      desk.leaveAsked();
    },
    toggle: desk.toggle,
    film: () => desk.image.current?.shown?.(),
    span: desk.index.view,
    asked: desk.part && tap.question,
    answers: tap.answered,
  });
  const lies = !!index.lens && pictures.filmed;
  if (pictures.sheet && lies !== filmed) setFilmed(lies);
  const layer = useRef<HTMLDivElement>(null);
  const { sheet } = pictures;
  const { picture } = desk;
  useLayoutEffect(() => {
    eye.on(layer.current, () => picture.current, sheet);
  }, [eye, picture, sheet]);
  // A Captain's or Alternate's Draw: it keeps its place, and works where
  // somebody can be sent this moment.
  const drawings = useContext(Drawings);
  const captain = !!drawings?.staff && !!heading;
  const canDraw =
    captain &&
    !inked &&
    !state.ended &&
    !desk.again &&
    !net?.netOnly &&
    !desk.step &&
    !desk.witness &&
    pictures.shown !== "space" &&
    // Playing film is stopped by the press. Without a film that says where
    // the ice lies, the drawing needs the rink from above.
    (state.playing || pictures.draws) &&
    (lies || pictures.shown === "above" || pictures.rises);
  const pencil = unsent(useSendable(canDraw, now));
  const draw = useDraw({
    at: drawing?.at,
    keys: !!drawing?.keys,
    close: () => setDrawing(undefined),
    desk,
    eye,
    small: pictures.small,
  });
  const startDrawing = (keys = false) => {
    const at = tenthOf(now);
    // Beside the moment both sides stop at, by up to a twentieth of a second.
    if (Math.abs(now - at) > 0.001) desk.go(at, true);
    if (!lies && pictures.shown === "film") pictures.pick("above");
    set(undefined);
    setDrawing({ at, keys });
  };
  /** Pressed while the film plays: the tool opens once it stands. */
  const [toDraw, askDraw] = useState<{ keys: boolean }>();
  const pressDraw = (keys = false) => {
    if (!state.playing) return startDrawing(keys);
    desk.go(tenthOf(now), true);
    askDraw({ keys });
  };
  const stopped = useEffectEvent((keys: boolean) => {
    askDraw(undefined);
    if (pencil) startDrawing(keys);
  });
  useEffect(() => {
    if (toDraw && !state.playing) stopped(toDraw.keys);
  }, [toDraw, state.playing]);
  // From a player's review the tool opens by itself, once, when it can.
  const arriving = useRef(!!drawings?.ask);
  const arrive = useEffectEvent(() => {
    arriving.current = false;
    startDrawing();
  });
  useEffect(() => {
    if (arriving.current && pencil && !state.playing) arrive();
  }, [pencil, state.playing]);
  const told = useTold({ desk, eye, pictures, filmed: lies, off: inked });
  // Under the hand that draws from above, the rink stays as it is.
  const kept = inked && pictures.shown === "above";
  const marks = kept ? toHold : inked ? draw.shapes : told.shapes;
  if (marks !== toHold) setToHold(marks);
  const { ask, names: ours } = useNames(desk.id, pictures.offered);
  const nameOf = useCallback(
    (one: Pick<Chosen, "number"> & { side?: "a" | "b" }) =>
      rowOf(ours, one)?.[2],
    [ours],
  );
  const people = pictures.offered;
  const ice = useOnIce(pictures.layers, now, who, choose);
  const { layers } = pictures;
  const myNumber = useMyNumber(
    layers,
    now,
    ice.list,
    desk.skater?.number ?? desk.report?.number ?? null,
  );
  // A film with no lens takes no line: the switch rests until a rink is on screen.
  const drawable = !!index.lens || pictures.covered || (aside && !desk.wide);
  const trails =
    drawable && pictures.trails
      ? {
          ...pictures.trails,
          ...(who && !who.mine
            ? { number: who.number, name: nameOf(who) ?? wordFor(who) }
            : { number: myNumber }),
        }
      : undefined;
  const starts = tap.mine?.starts;
  const seen = tap.mine?.seen;
  const mine = useMemo(() => {
    const held = layers?.myShifts() ?? [];
    return shiftFilm(
      layers && starts && seen ? shiftsNow(held, starts, seen) : held,
      index.seconds,
    );
  }, [layers, starts, seen, index.seconds]);
  const { reel } = desk;
  const played = !!mine.length;
  const me = played ? { number: myNumber } : undefined;
  // A teammate who is followed: the key is about their shifts, not mine.
  const mates = useMates(ask, desk.id);
  const theirSide =
    who && (who.side ?? rowOf(ours, who)?.[0] ?? ice.list[0]?.side);
  const mate =
    who && !who.mine && who.number !== null && theirSide
      ? { side: theirSide, number: who.number }
      : undefined;
  const theirs = mate && mates.of(mate.side, mate.number);
  const sweater = mate && `${mate.side} ${mate.number}`;
  /** Pressed, and their shifts not here yet. */
  const [wanted, want] = useState<string>();
  /** Whose shifts the reel was started for; nobody: mine. */
  const [started, start] = useState<typeof mate>();
  const owner = reel ? started : mate;
  const ownerName = owner && nameOf(owner);
  const shiftsName = !owner
    ? "My shifts"
    : ownerName
      ? `${ownerName}’s shifts`
      : "Shifts";
  // An empty answer: no key, and no word about it.
  const shiftsKey =
    !desk.clip &&
    (!!reel ||
      (who && !who.mine ? !!mate && theirs?.length !== 0 : !!mine.length));
  /** The picture goes with them. Nobody: back to the play, and the line to me. */
  function follow(next?: Chosen) {
    want(undefined);
    // A teammate's shifts end with following them: mine again.
    if (reel && started && !(next && next.number === started.number))
      desk.leaveShifts();
    choose(next);
    if (!next) return;
    net?.choose("rink");
    if (desk.view === "pano" && !desk.fixed) desk.angle("auto");
  }
  const press = (one: Chosen) => {
    // Somebody else than the one asked about: the question is over.
    desk.leaveAsked();
    follow(who && same(who, one) ? undefined : one);
  };
  /** Whoever of ours stands where the picture was pressed. */
  const find = (spot: ReplaySpot) => {
    const { layers, film } = pictures;
    if (!layers || !film) return false;
    const stretch = viewStretch(desk.index.view);
    const one = pressed(
      spot,
      ice.list,
      (one) =>
        chaseOf(
          "",
          lineOf(layers, one.mine ? undefined : one.key),
          film,
          stretch,
        ).at(now),
      stretch,
    );
    if (one) press(one);
    return !!one;
  };
  /** The question's own player is followed while it stands, by no name. */
  const chosen = desk.part ? undefined : who;
  const [before, remember] = useState<Chosen>();
  /** Nothing but my shifts, and back to the moment the game was left at. */
  function turnShifts() {
    if (reel) {
      desk.leaveShifts();
      choose(before);
    } else if (!mate) play(mine);
    else if (theirs) play(shiftFilm(theirs, index.seconds), mate);
    else {
      mates.fetch(mate.side, mate.number);
      want(sweater);
    }
  }
  function play(shifts: typeof mine, of?: typeof mate) {
    if (!shifts.length) return;
    start(of);
    remember(who);
    desk.playShifts(shifts);
    follow(
      of
        ? who
        : {
            key: "me",
            kind: "skater",
            number: me?.number ?? null,
            mine: true,
          },
    );
  }
  const arrived = useEffectEvent(() => {
    want(undefined);
    if (wanted === sweater && theirs && !reel)
      play(shiftFilm(theirs, index.seconds), mate);
  });
  useEffect(() => {
    if (wanted && theirs) arrived();
  }, [wanted, theirs]);
  const letGo = () => {
    follow();
    if (desk.following) desk.image.current?.reset();
  };
  if (open === "passing" && !pictures.passing) set(undefined);
  // Whatever opens a question, a row, the line or another page, shows it.
  const stop = desk.moment ?? desk.study?.play ?? desk.highlight;
  const key = stopKey(desk.moment, desk.study?.play, desk.highlight);
  const [shown, show] = useState(key);
  if (shown !== key) {
    show(key);
    if (stop) setWay("question");
    else if (way === "question") setWay(from);
  }
  /** A question picked again is shown again. */
  const pick: Desk["pick"] = (jump, atMarker) => {
    desk.pick(jump, atMarker);
    if (jump.moment || jump.play || jump.highlight) setWay("question");
  };
  const figures = useFilmNumbers(desk, way, studying);
  const numbers = useWrongNumber(desk);
  const charts = own && !!index.lens;
  const study = nearestStudy(log.entries, now);
  function go(next: Way) {
    if (next === "question") {
      if (!stop && study) desk.pick(study);
      setWay(next);
      return;
    }
    if (next === "line" || next === "heat") {
      desk.setMode(next);
      if (!desk.map) desk.showMap(true);
    } else if (next === "film") {
      desk.showMap(false);
      if (stop) desk.back();
    }
    setWay(next);
  }
  // Beside the film Settings take the place of the ways and what they show.
  const setting = open === "settings" && !desk.wide;
  // A question does at every width, and Settings stand before it.
  const asking = tap.open && !(aside && setting) && (
    <div className="hone-room__panel hone-room__panel--asked">
      <IsYouQuestion tap={tap} under={!aside} />
    </div>
  );
  const view: View =
    way === "question" && stop
      ? asked.taught || (desk.moment && asked.said !== undefined)
        ? "answer"
        : "moment"
      : way === "line"
        ? "follow"
        : way === "heat"
          ? "heat"
          : way === "events"
            ? "events"
            : net && net.selected !== "rink"
              ? "goalie"
              : "default";
  const drawn = view === "answer" && asked.side === "do";
  const spatial = drawn ? pictures.three : !!pictures.rink;
  const fullRink = desk.wide && spatial;
  const glass = useAwake(state.playing && !fullRink, !!open);
  // Keep the comparison and Put back visible while a skater is out of place.
  useRinkBar(glass.view.ref, fullRink && !open && !pictures.field);
  const skip = (direction: 1 | -1) => {
    if (reel) return desk.hopShift(reel.at + direction);
    const entry = neighbor(log.entries, now, direction, key);
    if (entry) pick(entry);
  };
  const angles = [
    ...(index.lens && !desk.fixed ? ["Auto"] : []),
    "Pano",
    ...(net?.cut ? ["Goalie view", "Both angles"] : []),
  ];
  const nextAngle = () => {
    letGo();
    const name = angles[(angles.indexOf(angleName(desk)) + 1) % angles.length];
    if (name === "Goalie view") net?.choose("net");
    else if (name === "Both angles") net?.choose("both");
    else {
      net?.choose("rink");
      desk.angle(name === "Pano" ? "pano" : "auto");
    }
  };
  /** Puts away what stands open, and hands the focus to the key that opened it. */
  function shut() {
    const key = `button[data-${open}]`;
    set(undefined);
    document
      .querySelector<HTMLElement>(
        `:is(.hone-keys, .hone-ice-row, .hone-room__pictures) ${key}`,
      )
      ?.focus({ preventScroll: true });
  }
  function typed(event: {
    key: string;
    shiftKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    repeat?: boolean;
    defaultPrevented: boolean;
    target: EventTarget | null;
    preventDefault(): void;
  }) {
    const { key, target } = event;
    if (event.defaultPrevented) return;
    // Escape leaves Settings from its radios and switches too, and any panel
    // over a drawing before the drawing. An open picker keeps its own Escape.
    if (
      key === "Escape" &&
      (inked ? open : open === "settings" || open === "passing") &&
      target instanceof Element &&
      !target.closest("select, option, dialog, [role=dialog]")
    ) {
      event.preventDefault();
      shut();
      return;
    }
    if (inked) return draw.typed(event);
    if (event.ctrlKey || event.metaKey) return;
    if (event.altKey || !(target instanceof Element)) return;
    // Someone is typing, choosing or in a layer over the page.
    if (target.closest("input, select, textarea, dialog, [role=dialog]"))
      return;
    const button = target.closest("button, a, [role=slider], [role=radio]");
    if (key === " " && button && !button.classList.contains("hone-room__pane"))
      return;
    if (key.startsWith("Arrow") && (event.shiftKey || button)) return;
    const image = pictures.rink ?? desk.image;
    const lockedCamera = !pictures.rink && desk.lockedCamera;
    const toggle = () => asked.play.current?.toggle();
    // While the drawn play has the picture, the film's own keys rest.
    const does: Record<string, (() => void) | false | undefined> = drawn
      ? {
          " ": toggle,
          k: toggle,
          f: desk.fullscreen,
          Escape: desk.wide && (() => desk.expand(false)),
        }
      : {
          " ": desk.toggle,
          k: desk.toggle,
          j: () => desk.go(now - 5),
          ArrowLeft: () => desk.go(now - 5),
          l: () => desk.go(now + 5),
          ArrowRight: () => desk.go(now + 5),
          ",": () => desk.go(now - 0.2, true),
          ".": () => desk.go(now + 0.2, true),
          PageUp: () => skip(-1),
          PageDown: () => skip(1),
          "+": !lockedCamera && (() => image.current?.zoom(1)),
          "=": !lockedCamera && (() => image.current?.zoom(1)),
          "-": !lockedCamera && (() => image.current?.zoom(-1)),
          "0": !lockedCamera && (() => image.current?.reset()),
          a: angles.length > 1 && nextAngle,
          s:
            chosen || desk.following
              ? letGo
              : people && (() => set(open === "follow" ? undefined : "follow")),
          ...Object.fromEntries(
            ice.six.map((place, i) => [
              `${i + 1}`,
              people && !!place && !place.gone && (() => press(place)),
            ]),
          ),
          r: desk.playAgain,
          t: trails?.mine && (() => trails.turn("me")),
          h: shiftsKey && turnShifts,
          p: trails && (() => trails.turn("puck")),
          d: pencil && (() => pressDraw(true)),
          f: desk.fullscreen,
          Escape: open
            ? shut
            : desk.wide && !document.fullscreenElement
              ? () => desk.expand(false)
              : tap.open && !desk.wide
                ? tap.close
                : undefined,
        };
    const pressed = key.length === 1 ? key.toLowerCase() : key;
    // What only moves or marks the film rests under another picture.
    if (
      pictures.covered &&
      (pressed === "a" || (!pictures.rink && "+=-0".includes(pressed)))
    )
      return;
    const action = does[pressed];
    if (!action) return;
    event.preventDefault();
    glass.stir();
    if (!heldSwitch(event)) action();
  }
  // Nothing on the page has to hold the focus for its keys to work. Safari hands it
  // to whatever stands around a pressed button.
  const loose = useEffectEvent((event: KeyboardEvent) => {
    const around = document.activeElement;
    const page = document.querySelector(".hone-room");
    if (
      around !== page &&
      around?.contains(page) &&
      !document.querySelector("dialog[open], [role=dialog]")
    )
      typed(event);
  });
  useEffect(() => {
    if (!heading) return;
    const listen = (event: KeyboardEvent) => loose(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [heading]);
  // Unlike a scroll, turning a phone on its side asks for the whole screen.
  const lying = useEffectEvent((on: boolean) => {
    if (on || !spatial) desk.turnScreen(on);
  });
  // Every read of the page brings a new heading: only having one counts.
  const headed = !!heading;
  useEffect(() => {
    if (!headed) return;
    const side = matchMedia(
      "(orientation: landscape) and (max-height: 500px) and (pointer: coarse)",
    );
    const turn = () => lying(side.matches);
    turn();
    side.addEventListener("change", turn);
    return () => side.removeEventListener("change", turn);
  }, [headed]);

  const range = desk.range ?? { start: 0, end: index.seconds };
  // The open question reads its three frames anyway.
  const more: Partial<Record<number, string>> = {};
  if (desk.moment?.clip && desk.stops) {
    const { clip, stills } = desk.moment;
    const names = momentStills({ id: clip, stills });
    const [before, decision, after] = desk.stops.times;
    if (names.before) more[before] = names.before;
    if (names.decision) more[decision] = names.decision;
    if (names.after) more[after] = names.after;
  }
  const report = !!desk.report && !studying;
  const onIce =
    desk.report &&
    desk.shift === undefined &&
    reportLabel(
      desk.report.number,
      desk.grounded,
      desk.shirt ?? desk.picked?.number,
    )
      ? filmClock(played ? Math.round(iceTime(mine)) : desk.report.seconds)
      : undefined;
  const mapped = (way === "line" || way === "heat") && desk.showPlayer;
  // The line and the map are about whom the row has lit, until one is picked in them.
  const lit = who && (who.mine ? "me" : (sweater ?? who.key));
  const ourSide = ours[0]?.[0] ?? ice.list.find((one) => one.mine)?.side;
  const wears = mapped
    ? rowJersey(
        desk.chartCatalog.keys(),
        who && !who.mine
          ? {
              number: who.number,
              ours: ourSide && theirSide ? theirSide === ourSide : undefined,
            }
          : { number: myNumber, ours: true },
        desk.viewer,
      )
    : undefined;
  const [taken, take] = useState<{ lit?: string }>();
  const wear = useEffectEvent((key: number, whose?: string) => {
    if (taken && taken.lit === whose) return;
    take({ lit: whose });
    // What was left open stays, while nobody is followed.
    if (key !== desk.shirt && (whose || taken || desk.shirt === undefined))
      // Nobody was pressed in the picture, so there is no place in it to keep.
      desk.pickJersey(key, undefined as never);
  });
  useEffect(() => {
    if (wears !== undefined) wear(wears, lit);
  }, [wears, lit]);
  const unworn = !!lit && taken?.lit !== lit;
  const ways = heading && (
    <Ways
      key="ways"
      way={way}
      set={go}
      off={{
        question: !study && !stop,
        line: !charts,
        heat: !charts,
        events: !log.entries.length && !log.shifts.length,
      }}
    />
  );
  const panel = (
    <div
      key="panel"
      className={`hone-room__panel hone-room__panel--${panels[way]}`}
    >
      {way === "film" && (
        <ClipsList desk={desk} pick={pick} narrowed={figures.narrowed} />
      )}
      {way === "film" && (report || figures.shown) && (
        <section aria-label="Figures">
          {report && desk.report && (
            <Overview
              report={desk.report}
              grounded={desk.grounded}
              comparing={undefined}
              scope={desk.scope}
              shift={desk.shift}
              goals={session?.goals}
            />
          )}
          <FilmNumbers
            figures={figures}
            report={report ? desk.report : undefined}
          />
        </section>
      )}
      {way === "question" && stop && (
        <Question
          desk={desk}
          asked={asked}
          three={pictures.three}
          slots={{ strip: steps, names, row, compare }}
          embedded={!heading}
        />
      )}
      {mapped && (
        <section aria-label={way === "line" ? "Skate line" : "Heat map"}>
          <IceMap
            seconds={index.seconds}
            points={desk.points}
            scope={desk.range}
            log={desk.mapLog}
            paths={desk.paths}
            showPuck={
              (pictures.trails?.shown.puck ?? true) &&
              !state.loading &&
              !state.ended
            }
            findPuck={desk.findPuck}
            shirt={unworn ? undefined : desk.shirt}
            viewer={desk.viewer}
            hint={
              (who && !who.mine ? who.number : myNumber) ??
              desk.skater?.number ??
              desk.report?.number
            }
            choose={(key) => {
              take({ lit });
              desk.chooseMapJersey(key);
            }}
            catalog={desk.chartCatalog}
            loading={desk.loadingJerseys}
            missed={
              desk.shirt !== undefined && !unworn
                ? desk.retryPositions
                : desk.retryJerseys
            }
            mode={way}
            side={film.sides?.[desk.id]}
            ask={
              film.save && session
                ? (side) => film.save?.(desk.id, side)
                : undefined
            }
            settings={open === "settings"}
            now={now}
            seek={desk.findPosition}
            watch={
              way === "heat"
                ? (seconds) => {
                    desk.go(seconds);
                    go("film");
                  }
                : undefined
            }
            pick={(jump) => pick(jump, true)}
            iceTime={onIce}
            slots={{ stage, rest: below, laid: lay }}
            shifts={way === "line" && <ShiftBar desk={desk} />}
            sightings={
              desk.selected !== undefined &&
              !!desk.times?.length && (
                <Sightings
                  number={desk.selected}
                  times={desk.times}
                  now={now}
                  range={desk.range}
                  playing={desk.state.playing}
                  jump={(t) =>
                    desk.selected !== undefined &&
                    desk.findJersey(desk.selected, t)
                  }
                />
              )
            }
          >
            {way === "line" && figures.narrowed && (
              <ClipsList desk={desk} pick={pick} narrowed={figures.narrowed} />
            )}
            {way === "heat" && (
              <ClipsList
                narrowed={figures.narrowed}
                desk={desk}
                pick={(entry) => {
                  pick(entry);
                  if (!entry.moment && !entry.play && !entry.highlight)
                    go("film");
                }}
              />
            )}
            {desk.report && (
              <Overview
                report={desk.report}
                grounded={desk.grounded}
                comparing={desk.shirt ?? desk.picked?.number}
                scope={desk.scope}
                shift={desk.shift}
                goals={session?.goals}
              />
            )}
            <FilmNumbers figures={figures} report={desk.report} />
            {way === "line" && <ShiftRows desk={desk} />}
          </IceMap>
        </section>
      )}
      <AllFiguresSide figures={figures} />
      <WrongNumberSides numbers={numbers} />
      {way === "events" && (
        <section aria-label="Events">
          <EventsPanel desk={{ ...desk, pick }} />
        </section>
      )}
      {(desk.clip ||
        (desk.jersey && !desk.moment) ||
        (desk.stops && !desk.moment)) && (
        <div className="hone-room__stops">
          {desk.jersey && !desk.moment && (
            <JerseyFrames
              frames={desk.jersey}
              current={frozenAt(desk)}
              freeze={desk.showJersey}
            />
          )}
          {desk.stops && !desk.moment && (
            <ReviewStops
              key={desk.stops.times[1]}
              stops={desk.stops}
              desk={desk}
            />
          )}
          {desk.clip && (
            <button type="button" className="button" onClick={desk.swap}>
              {desk.extended ? "Back to the clip" : "Watch in the game"}
            </button>
          )}
        </div>
      )}
      {way === "film" && <IsYouRow tap={tap} />}
      <WrongNumberRows desk={desk} numbers={numbers} figures={way === "film"} />
    </div>
  );
  return (
    <Frame
      view={view}
      heading={heading}
      room={desk.room}
      desk={desk}
      side={asked.side}
      ice={spatial ? (drawn ? "lesson" : "replay") : undefined}
      onKeyDown={typed}
      drawing={inked}
      stopped={told.stopped}
    >
      <div className="hone-room__view" {...glass.view}>
        <div className="hone-room__picture">
          <NameOf value={nameOf}>
            <div inert={pictures.covered || inked}>
              <Stage
                desk={desk}
                covered={pictures.covered}
                recenter={open === "settings"}
                awake={glass.awake}
                kits={pictures.kits}
                puck={pictures.puck}
                trails={pictures.lines}
                pause={pictures.pause}
                chase={pictures.chase}
                eye={inked || told.shows ? eye.film : undefined}
                choose={pictures.layers && people ? find : undefined}
              />
            </div>
            {pictures.beneath && (
              <div className="hone-room__over" inert={inked}>
                {pictures.beneath}
              </div>
            )}
            {pictures.over && (
              <div
                className="hone-room__over"
                inert={pictures.pending || inked}
                style={pictures.pending ? { visibility: "hidden" } : undefined}
              >
                {pictures.over}
              </div>
            )}
          </NameOf>
          <div className="hone-draw__on" ref={layer}>
            {draw.pad ?? told.over}
          </div>
          {!inked && !(desk.wide && (spatial || pictures.field)) && (
            <Score desk={desk} />
          )}
          {reel && !inked && (
            <ShiftsOver
              reel={reel}
              replay={() => desk.hopShift(0, true)}
              leave={turnShifts}
            />
          )}
        </div>
        {told.play}
        {told.said}
        <p className="sr-only" role="status">
          {reelSaid(reel)}
        </p>
        <p className="sr-only" role="status" data-distances>
          {(pictures.covered || !desk.net?.netOnly) &&
            pictures.pause?.one &&
            spoken(
              pictures.pause.one,
              pictures.pause.lines,
              nameOf(pictures.pause.one),
            )}
        </p>
        <p className="sr-only" role="status">
          {desk.again && "Again at half speed"}
        </p>
        {/* biome-ignore lint/a11y/useSemanticElements: buttons, not a form */}
        <div
          className="hone-keys__console"
          role="group"
          aria-label="Playback"
          inert={drawn}
        >
          <PictureRow
            desk={desk}
            draw={
              captain && (
                <DrawKey
                  off={!inked && !pencil}
                  open={inked}
                  press={() => pressDraw()}
                />
              )
            }
            open={open}
            set={set}
            covered={pictures.covered}
            camera={pictures.cameraSlot}
            on={
              chosen
                ? ice.out
                  ? undefined
                  : chosen
                : desk.following && desk.followed
                  ? {
                      number:
                        desk.followed.print === null
                          ? null
                          : printNumber(desk.followed.print),
                    }
                  : undefined
            }
          >
            {pictures.switch}
          </PictureRow>
          <div className="hone-room__timing" inert={open === "passing"}>
            <FilmStrip
              marks={told.marks}
              again={desk.again}
              range={range}
              now={now}
              id={desk.id}
              log={log}
              highlights={desk.highlights}
              more={more}
              passed={desk.passed}
              seek={desk.go}
              hold={desk.hold}
              clip={
                heading
                  ? undefined
                  : {
                      spans: desk.spans,
                      controls: desk.clockLog.controls,
                      cuts: net?.cuts ?? [],
                      sightings: desk.times ?? [],
                    }
              }
            />
            {heading && (
              <GameLine
                seconds={index.seconds}
                spans={desk.windows}
                log={desk.clockLog}
                now={now}
                cuts={net?.cuts}
                sightings={desk.times}
                of={
                  desk.times?.length
                    ? "sight"
                    : way === "events"
                      ? marked(desk.eventFilter)
                      : undefined
                }
                seek={desk.leave}
                hold={desk.hold}
                skip={skip}
                open={key}
                mine={mine}
                reel={reel}
                reelName={reel && started ? shiftsName : undefined}
                hop={desk.hopShift}
              />
            )}
          </div>
          {open === "angle" && (
            <Angles
              desk={desk}
              on={(!!who && !ice.out) || desk.following}
              free={letGo}
              close={shut}
            />
          )}
          {open === "passing" && pictures.passing && (
            <PassingPanel passing={pictures.passing} close={shut} />
          )}
          {open === "follow" && people && (
            <FollowList
              people={team(
                session?.skaters.map(({ number }) => number) ?? [],
                ice.list,
                me?.number,
              )}
              chosen={chosen}
              me={me}
              nameOf={nameOf}
              wide={desk.wide}
              pick={(one) => {
                desk.leaveAsked();
                follow(one);
                shut();
              }}
              close={shut}
            />
          )}
          <Keys
            desk={desk}
            open={open}
            set={set}
            trails={trails}
            passing={pictures.canPass}
            held={pictures.held || !!pictures.trails}
          />
          {/* After the keys: it opens under them, never over the time line. */}
          {open === "trails" && trails?.mine && (
            <TrailsPanel trails={trails} close={() => set(undefined)} />
          )}
          {(people || pictures.held) && (
            <div className="hone-ice-row">
              <OnTheIce
                six={ice.six}
                chosen={chosen}
                nameOf={nameOf}
                playing={state.playing}
                press={press}
              />
              <div className="hone-ice-row__line">
                {pictures.field ? (
                  <div className="hone-room__moved">
                    <p>{pictures.field.text}</p>
                    <Back field={pictures.field} />
                  </div>
                ) : (
                  <>
                    {people && (
                      <WhoKey
                        chosen={chosen}
                        nameOf={nameOf}
                        out={ice.out}
                        me={me}
                        open={open === "follow"}
                        press={() =>
                          set(open === "follow" ? undefined : "follow")
                        }
                      />
                    )}
                    {shiftsKey && (
                      <ShiftsKey
                        name={shiftsName}
                        on={!!reel}
                        press={turnShifts}
                      />
                    )}
                  </>
                )}
              </div>
            </div>
          )}
          {draw.tools}
          {unmarked && <Missed what="Highlights" retry={unmarked} />}
        </div>
        {view === "answer" && (
          // biome-ignore lint/a11y/useSemanticElements: buttons, not a form
          <div
            className="hone-room__drawn"
            role="group"
            aria-label="Drawn play"
            hidden={!drawn}
          >
            <div ref={setSteps} />
            <div ref={setNames} />
            <div ref={setRow} />
            {drawn && (desk.wide || spatial) && (
              <FullScreenButton
                className="hone-room__leave"
                wide={desk.wide}
                onClick={desk.fullscreen}
              />
            )}
          </div>
        )}
        {view === "answer" && desk.wide && pictures.three && (
          <div className="hone-room__compare" ref={setCompare} />
        )}
        {aside && mapped && (
          <div className="hone-rink__stage" data-mode={way} ref={setStage} />
        )}
        {desk.wide && !glass.awake && !spatial && (
          <button
            type="button"
            className="hone-room__wake"
            aria-label="Show the keys"
            tabIndex={-1}
            // What follows a lifted finger must still find it here: a drag and a
            // long press end without a click.
            onPointerUp={() => setTimeout(glass.stir, 300)}
          />
        )}
      </div>
      <div className="hone-room__block-body">
        {aside &&
          !desk.wide &&
          pictures.beside(
            laid && way === "heat",
            desk.beside,
            draw.shapes ?? told.shapes,
          )}
        {told.card}
        {open === "settings" && (
          <Knobs
            desk={desk}
            covered={pictures.covered}
            rink={pictures.rink}
            close={shut}
          />
        )}
        {/* Upright, the ways to watch stand right under the film. */}
        {!tap.open && !aside && ways}
        {!tap.open && aside && !setting && ways}
        {asking}
        {!tap.open && !(aside && setting) && panel}
        {!aside && mapped && (
          <div
            className={`hone-room__panel hone-room__panel--${panels[way]} hone-rink__rest`}
            ref={setBelow}
          />
        )}
      </div>
      {draw.sheet}
      {heading && !inked && (
        <MiniBar
          desk={desk}
          under={desk.box}
          drawing={
            drawn
              ? {
                  playing: asked.drawing,
                  toggle: () => asked.play.current?.toggle(),
                }
              : undefined
          }
        />
      )}
    </Frame>
  );
}

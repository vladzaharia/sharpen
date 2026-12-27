import { ChevronDown, ChevronLeft, Minimize } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react";
import { Crest } from "../../../../packages/ui/src/crest";
import { Group } from "../../../../packages/ui/src/group";
import type { Paint } from "../../../../packages/ui/src/paint";
import { paintProps } from "../../../../packages/ui/src/paint";
import { ListRow, RowList } from "../../../../packages/ui/src/rows";
import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { printNumber } from "../../../../src/team/coaching/replay-print";
import { filmClock } from "../../../../src/team/film-facts";
import listStyles from "../../../parts/season/figures.css?url";
import { PageBack } from "../../../shell/back";
import { Task } from "../../../shell/side";
import { useTop } from "../../../shell/stage";
import { RowLead } from "../../gameday/team-event-row";
import { clubZone } from "../club-zone";
import momentsStyles from "../film/moments.css?url";
import stillStyles from "../film/still.css?url";
import { momentStills } from "../film/stills";
import { FilmStyles } from "../film/styles";
import { PlusMark } from "../mark";
import { Angles } from "./angles";
import anglesStyles from "./angles.css?url";
import answerStyles from "./answer.css?url";
import type { AnswerSide } from "./answer-paint";
import { useAsked } from "./asked";
import { chaseOf, pressed } from "./chase";
import { ClipsList } from "./clips-list";
import { marked } from "./event-filter";
import { EventsPanel } from "./events";
import eventsStyles from "./events.css?url";
import figuresStyles from "./figures.css?url";
import { AllFiguresSide, FilmNumbers, useFilmNumbers } from "./film-numbers";
import { GameLine } from "./game-line";
import gameLineStyles from "./game-line.css?url";
import { atEvent, controlLabels } from "./game-log";
import { Stage } from "./glass";
import glassStyles from "./glass.css?url";
import { IceMap, Missed } from "./ice-map";
import {
  FollowList,
  OnTheIce,
  same,
  team,
  useOnIce,
  WhoKey,
  wordFor,
} from "./ice-row";
import iceRowStyles from "./ice-row.css?url";
import { JerseyFrames } from "./jersey-frames";
import jerseyStyles from "./jersey-frames.css?url";
import { Keys, MiniBar, type Opened } from "./keys";
import keysStyles from "./keys.css?url";
import { Knobs } from "./knobs";
import knobsStyles from "./knobs.css?url";
import { reelSaid, ShiftsKey, ShiftsOver } from "./my-shifts";
import shiftsStyles from "./my-shifts.css?url";
import type { Chosen } from "./on-ice";
import { Overview } from "./overview";
import { angleName, PictureRow } from "./picture-row";
import { frozenAt, Question } from "./question";
import questionStyles from "./question.css?url";
import { iceTime, shiftFilm } from "./reel";
import { RestingKeys, RestingWays } from "./resting";
import rinkStyles from "./rink.css?url";
import roomStyles from "./room.css?url";
import { reportLabel } from "./scope";
import { ShiftBar, ShiftRows } from "./shift-bar";
import { FilmSides } from "./sides";
import { Sightings } from "./sightings";
import standStyles from "./stand.css?url";
import { ReviewStops } from "./stops";
import { FilmStrip } from "./strip";
import { replayClock } from "./timeline";
import { lineOf } from "./trails";
import { TrailsPanel } from "./trails-key";
import type { Desk } from "./use-desk";
import { useWide } from "./use-wide";
import {
  firstWay,
  happened,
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
  passingStyles,
  spaceStyles,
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

const paintOf = (view: View, side: AnswerSide): [Paint, boolean] =>
  view === "moment"
    ? ["snow", false]
    : view === "events"
      ? ["black", false]
      : [
          "plus",
          view === "follow" ||
            view === "heat" ||
            (view === "answer" && side === "film"),
        ];

function Top({ paint, quiet }: { paint: Paint; quiet: boolean }) {
  useTop(paint, quiet);
  return null;
}

/** The page around a film: its paint, its name, and what stands below. */
export function Frame({
  view,
  heading,
  children,
  room,
  desk,
  open,
  side = "film",
  onKeyDown,
}: {
  view: View;
  /** Which side of an answer stands. */
  side?: AnswerSide;
  /** Without one the film stands inside another page. */
  heading?: Heading;
  children: ReactNode;
  room?: RefObject<HTMLElement | null>;
  desk?: Desk;
  open?: Opened;
  onKeyDown?: (event: React.KeyboardEvent) => void;
}) {
  const [paint, quiet] = paintOf(view, side);
  const wide = useWide();
  const [choosing, choose] = useState(false);
  const goals = desk?.session?.goals;
  const result = heading?.fact ?? (goals?.length ? outcome(goals) : undefined);
  const others = heading?.games.some((game) => game.id !== heading.game);
  const name = heading && (
    <>
      <PlusMark label="Hone+" tag={!quiet && paint !== "black"} />
      <b>
        <span>{heading.name}</span>
        {others && <ChevronDown aria-hidden />}
      </b>
      {result && <em>{result}</em>}
    </>
  );
  return (
    <section
      {...paintProps(paint, quiet)}
      className="hone-room hone-stand"
      aria-label="Film"
      ref={room}
      data-view={view}
      data-clip={heading ? undefined : ""}
      data-full={desk?.wide || undefined}
      data-set={open === "settings" || undefined}
      data-playing={desk?.state.playing || undefined}
      data-off={desk ? undefined : ""}
      data-drawn={(view === "answer" && side === "do") || undefined}
      // Beside the film its own pane lies under the right end of the header.
      data-head={wide && heading && view !== "empty" ? "ground" : undefined}
      onKeyDown={onKeyDown}
    >
      {sheets.map((href) => (
        <FilmStyles key={href} href={href} />
      ))}
      {heading && (
        <>
          <Top paint={paint} quiet={quiet} />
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
            <PageBack onBack={heading.back}>
              <button
                type="button"
                className="hone-room__name-up"
                aria-label="Back to Hone+"
                onClick={heading.back}
              >
                <ChevronLeft aria-hidden />
              </button>
            </PageBack>
          </div>
          {choosing && <Games heading={heading} close={() => choose(false)} />}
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
          const [name = "", ...place] = game.opponent.split(" · ");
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
              meta={place.join(" · ")}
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
}: {
  desk: Desk;
  heading?: Heading;
  unmarked?: () => void;
}) {
  const { state, net, log, session, bookmark, own, index, studying } = desk;
  const asked = useAsked(desk);
  const film = useContext(FilmSides);
  const [steps, setSteps] = useState<HTMLElement | null>(null);
  const [names, setNames] = useState<HTMLElement | null>(null);
  const [row, setRow] = useState<HTMLElement | null>(null);
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [below, setBelow] = useState<HTMLElement | null>(null);
  const [zone, setZone] = useState<HTMLElement | null>(null);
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
  const pictures = usePictures({
    id: heading ? desk.id : "",
    now,
    playing: state.playing,
    seek: desk.seekNumber,
    sample: () => desk.deck.current?.betweenFrames(),
    unavailable: desk.unavailable,
    review: way === "question",
    lesson: way === "question" && asked.side === "do",
    who,
    away: way !== "film" && way !== "question",
    // A picture is chosen from the film, so anything else closes.
    leave: () => {
      if (way !== "film") go("film");
    },
    toggle: desk.toggle,
    film: () => desk.image.current?.shown?.(),
  });
  const trails = pictures.trails && {
    ...pictures.trails,
    ...(who && !who.mine
      ? { number: who.number, name: wordFor(who) }
      : { number: desk.skater?.number ?? desk.report?.number }),
  };
  const people = pictures.offered;
  const ice = useOnIce(pictures.layers, now, who, choose);
  const { layers } = pictures;
  const mine = useMemo(
    () => shiftFilm(layers?.myShifts() ?? [], index.seconds),
    [layers, index.seconds],
  );
  const { reel } = desk;
  const played = !!mine.length;
  const me = played
    ? { number: desk.skater?.number ?? desk.report?.number ?? null }
    : undefined;
  /** The picture goes with them. Nobody: back to the play, and the line to me. */
  function follow(next?: Chosen) {
    choose(next);
    if (!next) return;
    net?.choose("rink");
    if (desk.view === "pano" && !desk.fixed) desk.angle("auto");
  }
  const tap = (one: Chosen) => follow(who && same(who, one) ? undefined : one);
  /** Whoever of ours stands where the picture was pressed. */
  const find = (spot: ReplaySpot) => {
    const { layers, film } = pictures;
    if (!layers || !film) return false;
    const one = pressed(spot, ice.list, (one) =>
      chaseOf("", lineOf(layers, one.mine ? undefined : one.key), film).at(now),
    );
    if (one) tap(one);
    return !!one;
  };
  const [before, remember] = useState<Chosen>();
  /** Nothing but my shifts, and back to the moment the game was left at. */
  function turnShifts() {
    if (reel) {
      desk.leaveShifts();
      choose(before);
      return;
    }
    remember(who);
    desk.playShifts(mine);
    follow({
      key: "me",
      kind: "skater",
      number: me?.number ?? null,
      mine: true,
    });
  }
  const letGo = () => {
    follow();
    if (desk.following) desk.image.current?.reset();
  };
  const [open, set] = useState<Opened>();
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
  function press(event: {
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
    if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    if (event.altKey || !(target instanceof Element)) return;
    // Escape leaves Settings from its radios and switches too. An open picker
    // keeps its own Escape.
    if (
      key === "Escape" &&
      (open === "settings" || open === "passing") &&
      !target.closest("select, option, dialog, [role=dialog]")
    ) {
      event.preventDefault();
      shut();
      return;
    }
    // Someone is typing, choosing or in a layer over the page.
    if (target.closest("input, select, textarea, dialog, [role=dialog]"))
      return;
    const button = target.closest("button, a, [role=slider], [role=radio]");
    if (key === " " && button && !button.classList.contains("hone-room__pane"))
      return;
    if (key.startsWith("Arrow") && (event.shiftKey || button)) return;
    const { image, lockedCamera } = desk;
    const toggle = () => asked.play.current?.toggle();
    // While the drawn play has the picture, the film's own keys rest.
    const does: Record<string, (() => void) | false | undefined> = drawn
      ? {
          " ": toggle,
          k: toggle,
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
            who || desk.following
              ? letGo
              : people && (() => set(open === "follow" ? undefined : "follow")),
          ...Object.fromEntries(
            ice.six.map((place, i) => [
              `${i + 1}`,
              people && !!place && !place.gone && (() => tap(place)),
            ]),
          ),
          r: desk.playAgain,
          t: pictures.trails?.mine && (() => pictures.trails?.turn("me")),
          h: played && !desk.clip && turnShifts,
          p: pictures.trails && (() => pictures.trails?.turn("puck")),
          f: desk.fullscreen,
          Escape: open
            ? shut
            : desk.wide && !document.fullscreenElement
              ? () => desk.expand(false)
              : undefined,
        };
    const pressed = key.length === 1 ? key.toLowerCase() : key;
    // What only moves or marks the film rests under another picture.
    if (pictures.covered && "+=-0a".includes(pressed)) return;
    const action = does[pressed];
    if (!action) return;
    event.preventDefault();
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
      press(event);
  });
  useEffect(() => {
    if (!heading) return;
    const listen = (event: KeyboardEvent) => loose(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [heading]);
  // Unlike a scroll, turning a phone on its side asks for the whole screen.
  const { wide, expand } = desk;
  const lying = useEffectEvent((on: boolean) => {
    if (!document.fullscreenElement && wide !== on) expand(on);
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
  const word = happened(log.entries, now);
  // Between two things the film shows, the nearest one stands with its time.
  const near =
    neighbor(log.entries, now + 2, -1) ?? neighbor(log.entries, now, 1);
  const opened =
    stop &&
    log.entries.find(
      (entry) => (entry.moment ?? entry.play ?? entry.highlight) === stop,
    );
  const live =
    opened?.name ??
    word?.name ??
    (desk.control
      ? desk.control.control === "player"
        ? "Your puck"
        : controlLabels[desk.control.control]
      : near?.name);
  const beside =
    (opened ? replayClock(atEvent(opened)) : word?.detail) ??
    (!word && !desk.control && near ? replayClock(atEvent(near)) : undefined);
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
          slots={{ strip: steps, names, row }}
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
            shirt={desk.shirt}
            viewer={desk.viewer}
            hint={desk.skater?.number ?? desk.report?.number}
            choose={desk.chooseMapJersey}
            catalog={desk.chartCatalog}
            loading={desk.loadingJerseys}
            missed={
              desk.shirt !== undefined ? desk.retryPositions : desk.retryJerseys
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
            slots={{ stage, rest: below, word: zone }}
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
      <WrongNumberRows desk={desk} numbers={numbers} figures={way === "film"} />
    </div>
  );
  return (
    <Frame
      view={view}
      heading={heading}
      room={desk.room}
      desk={desk}
      open={open}
      side={asked.side}
      onKeyDown={press}
    >
      <div className="hone-room__view">
        <div className="hone-room__picture">
          <div inert={pictures.covered}>
            <Stage
              desk={desk}
              covered={pictures.covered}
              recenter={open === "settings"}
              kits={pictures.kits}
              puck={pictures.puck}
              trails={pictures.lines}
              chase={pictures.chase}
              choose={pictures.layers && people ? find : undefined}
            />
          </div>
          {pictures.beneath && (
            <div className="hone-room__over">{pictures.beneath}</div>
          )}
          {pictures.over && (
            <div
              className="hone-room__over"
              inert={pictures.pending}
              style={pictures.pending ? { visibility: "hidden" } : undefined}
            >
              {pictures.over}
              {desk.wide && pictures.field && (
                <div className="hone-room__moved">
                  <p className="hone-room__live-who">{pictures.field.text}</p>
                  <Back field={pictures.field} />
                </div>
              )}
            </div>
          )}
          {reel && (
            <ShiftsOver
              reel={reel}
              replay={() => desk.hopShift(0, true)}
              leave={turnShifts}
            />
          )}
        </div>
        <p className="sr-only" role="status">
          {reelSaid(reel)}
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
            open={open}
            set={set}
            covered={pictures.covered}
            on={
              who
                ? ice.out
                  ? undefined
                  : who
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
          {open === "trails" && trails && (
            <TrailsPanel trails={trails} close={() => set(undefined)} />
          )}
          {open === "follow" && people && (
            <FollowList
              people={team(
                session?.skaters.map(({ number }) => number) ?? [],
                ice.list,
                me?.number,
              )}
              chosen={who}
              me={me}
              wide={desk.wide}
              pick={(one) => {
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
            passing={!!pictures.passing}
          />
          {people && (
            <div className="hone-ice-row">
              <OnTheIce
                six={ice.six}
                chosen={who}
                playing={state.playing}
                press={tap}
              />
              <div className="hone-ice-row__line">
                <WhoKey
                  chosen={who}
                  out={ice.out}
                  me={me}
                  open={open === "follow"}
                  press={() => set(open === "follow" ? undefined : "follow")}
                />
                {played && !desk.clip && (
                  <ShiftsKey on={!!reel} press={turnShifts} />
                )}
              </div>
            </div>
          )}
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
          </div>
        )}
        {aside && mapped && (
          <div className="hone-rink__stage" data-mode={way} ref={setStage} />
        )}
      </div>
      <div className="hone-room__block-body">
        {open === "settings" && <Knobs desk={desk} />}
        {/* Upright, the ways to watch stand right under the film. */}
        {!aside && ways}
        <section
          className="hone-room__panel hone-room__panel--live"
          aria-label="On the film now"
        >
          {pictures.field ? (
            <>
              <p
                className="hone-room__word"
                style={
                  { "--n": pictures.field.text.length } as React.CSSProperties
                }
              >
                {pictures.field.text}
              </p>
              <Back field={pictures.field} />
            </>
          ) : aside && mapped && way === "heat" ? (
            <div className="hone-rink__live" ref={setZone} />
          ) : (
            <>
              <p
                className="hone-room__word"
                data-past={(!opened && !word && !desk.control) || undefined}
                style={
                  {
                    "--n": Math.max(3, live?.length ?? 0),
                  } as React.CSSProperties
                }
              >
                {live}
              </p>
              <p className="hone-room__live-who">{beside}</p>
            </>
          )}
        </section>
        {aside && ways}
        {panel}
        {!aside && mapped && (
          <div
            className={`hone-room__panel hone-room__panel--${panels[way]} hone-rink__rest`}
            ref={setBelow}
          />
        )}
      </div>
      {/* The drawn play covers the console, and with it the way out. */}
      {drawn && desk.wide && (
        <button
          type="button"
          className="hone-room__leave"
          aria-label="Exit full screen"
          title="Exit full screen"
          onClick={desk.fullscreen}
        >
          <Minimize aria-hidden />
        </button>
      )}
      {heading && (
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

import {
  Check,
  ChevronDown,
  ChevronRight,
  type LucideIcon,
  Play,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useContext, useState } from "react";
import {
  Block,
  Button,
  Crest,
  IconButton,
  Menu,
  MenuItem,
  Poster,
} from "../../../../packages/ui/src";
import { paintProps } from "../../../../packages/ui/src/paint";
import { RinkLines } from "../../../../packages/ui/src/rink-lines";
import { Slab } from "../../../../packages/ui/src/slab";
import { count, type DateRow } from "../../../../src/team/coaching/reads";
import {
  type ClipMarker,
  type EvidenceGame,
  type Finding,
  type Metric,
  teaching,
  topics,
} from "../../../../src/team/coaching/topics";
import { clubCrest } from "../../../brand";
import { PaneContext } from "../../../shell/frame";
import { useArrival } from "../../../shell/place";
import { Touches } from "../../../shell/side";
import { StageContext, useTop } from "../../../shell/stage";
import { momentStills } from "../film";
import { FilmStyles } from "../film/styles";
import { iceStyle } from "../lesson/ice";
import { PlusMark } from "../mark";
import { Still } from "../replay/clips-list";
import css from "./frame.css?url";
import { observationTime } from "./model";

const TITLE = "Reviews";
/** The latest games that stand beside Overall. The rest are behind the filter button. */
const TABS = 2;
/** Games drawn under the result. Numbers has them all. */
const ROWS = 4;

type Clip = { game: EvidenceGame; clip: ClipMarker };

/** What the two kinds of play are called. Where an outcome alone says nothing about
 * technique, they are only told apart. */
export function sidesOf(key: Metric) {
  const [missed, made] = [teaching(key, false), teaching(key, true)];
  return missed === made
    ? { missed: "No", made: "Yes", judged: false }
    : { missed, made, judged: true };
}

/** The five circles, the dots between them and the two creases. */
function Marks() {
  const ends = [31, 169].flatMap((x) => [20.5, 64.5].map((y) => [x, y]));
  const dots = [80, 120].flatMap((x) => [20.5, 64.5].map((y) => [x, y]));
  return (
    <g className="hone-frame__ice-marks">
      <circle cx="100" cy="42.5" r="15" data-blue="" />
      {ends.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="15" />
      ))}
      {[...ends, ...dots].map(([x, y]) => (
        <circle key={`dot-${x}-${y}`} cx={x} cy={y} r="1" data-dot="" />
      ))}
      <path d="M11 38.5h4.5a6 6 0 0 1 0 8H11zM189 38.5h-4.5a6 6 0 0 0 0 8h4.5z" />
    </g>
  );
}

/** The shell learns the page's name and the color under its header. */
function Told({ quiet }: { quiet: boolean }) {
  useTop(quiet ? "steel" : "plus");
  const title = useArrival("hone.reviews", TITLE);
  return (
    <h1 className="sr-only" data-spoken ref={title}>
      {TITLE}
    </h1>
  );
}

function Name({ quiet }: { quiet: boolean }) {
  return useContext(StageContext) ? (
    <Told quiet={quiet} />
  ) : (
    <h1 className="sr-only">{TITLE}</h1>
  );
}

function Games({
  dates,
  overall,
  game,
  day,
  busy,
  choose,
}: {
  dates: DateRow[];
  overall: boolean;
  game?: string;
  day: (at: number) => string;
  busy?: boolean;
  choose: (game?: string) => void;
}) {
  if (!dates.length) return null;
  const near = dates.slice(0, TABS);
  const older = dates.find((d) => d.id === game && !near.includes(d));
  const shown = older ? [...near, older] : near;
  const every = [
    ...(overall ? [{ id: "", name: "Overall", title: "" }] : []),
    ...dates.map((d) => ({ id: d.id, name: day(d.at), title: d.title })),
  ];
  return (
    <div className="hone-frame__games">
      <Slab
        label="Game"
        buttons
        views
        disabled={busy}
        value={game ?? ""}
        options={[
          ...(overall ? [{ value: "", label: "Overall" }] : []),
          ...shown.map((d) => ({ value: d.id, label: day(d.at) })),
        ]}
        onChange={(id) => choose(id || undefined)}
      />
      {dates.length > near.length && (
        <Menu
          label="Games"
          disabled={busy}
          trigger={
            <IconButton label="Choose a game" variant="quiet" disabled={busy}>
              <SlidersHorizontal size={22} aria-hidden />
            </IconButton>
          }
        >
          {every.map(({ id, name, title }) => (
            <MenuItem
              key={id}
              disabled={id === (game ?? "")}
              onClick={() => choose(id || undefined)}
            >
              {[name, title].filter(Boolean).join(" · ")}
            </MenuItem>
          ))}
        </Menu>
      )}
    </div>
  );
}

function Skill({
  findings,
  focus,
  busy,
  choose,
}: {
  findings: Finding[];
  focus: Finding;
  busy?: boolean;
  choose: (key: Metric) => void;
}) {
  const { name } = topics[focus.key];
  if (findings.length < 2) return <h3 className="hone-frame__skill">{name}</h3>;
  return (
    <Menu
      label="Skill"
      align="start"
      disabled={busy}
      trigger={
        <button type="button" className="hone-frame__skill" disabled={busy}>
          <span className="sr-only">Skill: </span>
          {name}
          <ChevronDown size={22} strokeWidth={3} aria-hidden />
        </button>
      }
    >
      {findings.map((f) => (
        <MenuItem
          key={f.key}
          disabled={f.key === focus.key}
          onClick={() => choose(f.key)}
        >
          {topics[f.key].name} · {count(f)}
        </MenuItem>
      ))}
    </Menu>
  );
}

/** The plays of each game, before and past the line. */
function Plot({
  focus,
  games,
  day,
  watch,
}: {
  focus: Finding;
  games: EvidenceGame[];
  day: (at: number) => string;
  watch: (clip: Clip) => void;
}) {
  const { missed, made, judged } = sidesOf(focus.key);
  const mark = (game: EvidenceGame, clip: ClipMarker) => (
    <li key={clip.id}>
      <button
        type="button"
        data-made={clip.matched || undefined}
        onClick={() => watch({ game, clip })}
      >
        <i>
          {!judged ? (
            <Play aria-hidden />
          ) : clip.matched ? (
            <Check aria-hidden />
          ) : (
            <X aria-hidden />
          )}
        </i>
        <span className="sr-only">
          {clip.matched ? made : missed}, {day(game.at)},{" "}
        </span>
        <small>{observationTime(clip.at)}</small>
      </button>
    </li>
  );
  return (
    <div className="hone-frame__plot">
      <p className="hone-frame__plot-head" aria-hidden>
        <span>{missed}</span>
        <span>{made}</span>
      </p>
      {games.map((game) => (
        <div className="hone-frame__plot-game" key={game.id}>
          <p className="hone-frame__plot-who">
            <Crest
              team={clubCrest({ name: game.title })}
              size={40}
              decorative
            />
            <span className="sr-only">{game.title}, </span>
            <span>{day(game.at)}</span>
          </p>
          <ul aria-label={missed}>
            {game.clips.filter((c) => !c.matched).map((c) => mark(game, c))}
          </ul>
          <ul aria-label={made}>
            {game.clips.filter((c) => c.matched).map((c) => mark(game, c))}
          </ul>
          <em>{count(game)}</em>
        </div>
      ))}
    </div>
  );
}

type Shown = "all" | "missed" | "made";

function Clips({
  focus,
  games,
  watch,
}: {
  focus: Finding;
  games: EvidenceGame[];
  watch: (clip: Clip) => void;
}) {
  const [shown, show] = useState<Shown>("all");
  const { missed, made, judged } = sidesOf(focus.key);
  const all = games.flatMap((game) =>
    game.clips.map((clip) => ({ game, clip })),
  );
  if (!all.length) return null;
  const both =
    all.some(({ clip }) => clip.matched) &&
    all.some(({ clip }) => !clip.matched);
  const side = both ? shown : "all";
  const list = all.filter(
    ({ clip }) => side === "all" || clip.matched === (side === "made"),
  );
  return (
    <section className="hone-frame__clips">
      <header>
        <h2>Clips</h2>
        {both && (
          <Slab<Shown>
            label="Clips"
            buttons
            value={side}
            options={[
              { value: "all", label: "All" },
              { value: "missed", label: missed },
              { value: "made", label: made },
            ]}
            onChange={show}
          />
        )}
      </header>
      <ul>
        {list.map(({ game, clip }) => (
          <li key={`${game.id}-${clip.id}`}>
            <button type="button" onClick={() => watch({ game, clip })}>
              <span className="hone-frame__clips-still">
                <Still
                  film={{ id: clip.id }}
                  at={clip.at}
                  name={momentStills(clip).decision}
                />
                <small>{observationTime(clip.at)}</small>
              </span>
              <span className="hone-frame__clips-word">
                {judged &&
                  (clip.matched ? (
                    <Check size={18} strokeWidth={3} aria-hidden />
                  ) : (
                    <X size={18} strokeWidth={3} aria-hidden data-missed />
                  ))}
                {clip.matched ? made : missed}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export type Also = {
  name: string;
  sign: LucideIcon;
  fact?: ReactNode;
} & ({ go: () => void } | { body: ReactNode });

function AlsoRows({
  rows,
  own,
  busy,
}: {
  rows: Also[];
  own: boolean;
  busy?: boolean;
}) {
  if (!rows.length) return null;
  return (
    <section className="hone-frame__also">
      <h2>{own ? "Also from your film" : "Also from film"}</h2>
      {rows.map(({ name, sign: Sign, fact, ...row }) => {
        const line = (
          <>
            <Sign size={20} aria-hidden />
            <span>{name}</span>
            {fact && <small>{fact}</small>}
          </>
        );
        return "go" in row ? (
          <button key={name} type="button" disabled={busy} onClick={row.go}>
            {line}
            <ChevronRight size={18} aria-hidden />
          </button>
        ) : (
          <details key={name}>
            <summary>
              {line}
              <ChevronDown size={18} aria-hidden />
            </summary>
            <div className="hone-frame__also-body">{row.body}</div>
          </details>
        );
      })}
    </section>
  );
}

export type Act = { label: string; go: () => void };

export function ReviewFrame({
  positions,
  picker,
  dates,
  overall,
  game,
  day,
  fact,
  findings,
  empty,
  act,
  busy,
  choose,
  watch,
  drill,
  also,
}: {
  positions?: ReactNode;
  /** A Captain chooses whose reviews these are. */
  picker?: ReactNode;
  dates: DateRow[];
  overall: boolean;
  game?: string;
  day: (at: number) => string;
  fact?: string;
  findings: Finding[];
  /** The two lines that stand where the result would. */
  empty: string[];
  act?: Act;
  busy?: boolean;
  choose: (game?: string) => void;
  watch: (key: Metric, game: string, clip: string) => void;
  drill?: ReactNode;
  also: Also[];
}) {
  const [key, setKey] = useState<Metric>();
  const wide = !!useContext(PaneContext)?.pane;
  const focus = findings.find((f) => f.key === key) ?? findings[0];
  const games = focus
    ? focus.games.filter((g) => g.seen > 0).toSorted((a, b) => b.at - a.at)
    : [];
  const play = ({ game, clip }: Clip) =>
    focus && watch(focus.key, game.id, clip.id);
  const side = (
    <div className="hone-frame__side" style={iceStyle}>
      {focus && (
        <Clips key={focus.key} focus={focus} games={games} watch={play} />
      )}
      {drill && <section className="hone-frame__drill">{drill}</section>}
      <AlsoRows rows={also} own={!picker} busy={busy} />
    </div>
  );
  return (
    <div className="hone-frame" style={iceStyle}>
      <FilmStyles href={css} />
      <Name quiet={!focus} />
      <Block
        id="reviews"
        paint={focus ? "plus" : "steel"}
        dress={!focus}
        shut={{ sign: <PlusMark label="Hone+" tag />, name: TITLE, fact }}
      >
        {positions}
        {picker && <div className="hone-frame__picker">{picker}</div>}
        <Games
          dates={dates}
          overall={overall}
          game={game}
          day={day}
          busy={busy}
          choose={choose}
        />
        {focus ? (
          <Fragment>
            <div className="hone-frame__rate" aria-live="polite">
              <Poster lines={[count(focus)]} cap={0.4} />
            </div>
            <Skill
              findings={findings}
              focus={focus}
              busy={busy}
              choose={setKey}
            />
            <Plot
              focus={focus}
              games={games.slice(0, ROWS)}
              day={day}
              watch={play}
            />
          </Fragment>
        ) : (
          <Fragment>
            <div className="hone-frame__ice" aria-hidden>
              <svg viewBox="0 0 200 85" focusable="false">
                <title>Rink</title>
                <rect x="0.5" y="0.5" width="199" height="84" rx="28" />
                <RinkLines px={0.2} />
                <Marks />
              </svg>
            </div>
            <Poster lines={empty} cap={0.16} />
            {act && (
              <Button
                variant="primary"
                size="big"
                className="hone-frame__act"
                onClick={act.go}
              >
                <Play size={20} aria-hidden />
                {act.label}
              </Button>
            )}
          </Fragment>
        )}
      </Block>
      {wide ? (
        <Touches of="hone.reviews" title={TITLE} paint="plus" beside>
          {side}
        </Touches>
      ) : (
        <div className="hone-frame__below" {...paintProps("black")}>
          {side}
        </div>
      )}
    </div>
  );
}

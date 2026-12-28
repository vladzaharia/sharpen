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
  Button,
  Crest,
  IconButton,
  Menu,
  MenuItem,
  Poster,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { ALL_DATES } from "../../../../src/copy";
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
import { Touches } from "../../../shell/side";
import { Bare } from "../empty/art";
import { momentStills } from "../film";
import { iceStyle } from "../lesson/ice";
import { Still } from "../replay/clips-list";
import { Band, type Head, MINE } from "./band";
import { observationTime } from "./model";

/** The latest games that stand beside All dates. The rest are behind the filter button. */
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
  /** None is chosen when the page of a game is gone. */
  game: string | null;
  day: (at: number) => string;
  busy?: boolean;
  choose: (game?: string) => void;
}) {
  if (!dates.length) return null;
  const near = dates.slice(0, TABS);
  const older = dates.find((d) => d.id === game && !near.includes(d));
  const shown = older ? [...near, older] : near;
  const every = [
    ...(overall ? [{ id: "", name: ALL_DATES, title: "" }] : []),
    ...dates.map((d) => ({ id: d.id, name: day(d.at), title: d.title })),
  ];
  return (
    <div className="hone-frame__games">
      <Slab
        label="Game"
        buttons
        views
        disabled={busy}
        value={game}
        options={[
          ...(overall ? [{ value: "", label: ALL_DATES }] : []),
          // The month and its number stay together where a date takes two lines.
          ...shown.map((d) => ({
            value: d.id,
            label: day(d.at).replace(/ (?=\d+$)/, "\u00a0"),
          })),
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
              disabled={id === game}
              onClick={() => choose(id || undefined)}
            >
              {[name, title].filter(Boolean).join(", ")}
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
          {topics[f.key].name}, {count(f)}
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
  const list = all
    .filter(({ clip }) => side === "all" || clip.matched === (side === "made"))
    // As the switch reads: the plays to improve come first.
    .sort((a, b) => Number(a.clip.matched) - Number(b.clip.matched));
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
  /** The whole of it for a screen reader, where name and fact do not read as one. */
  label?: string;
} & ({ go: () => void } | { body: ReactNode });

export function AlsoRows({
  rows,
  title,
  busy,
}: {
  rows: Also[];
  title: string;
  busy?: boolean;
}) {
  if (!rows.length) return null;
  return (
    <section className="hone-frame__also">
      <h2>{title}</h2>
      {rows.map(({ name, sign: Sign, fact, label, ...row }) => {
        const line = (
          <>
            <Sign size={20} aria-hidden />
            <span>{name}</span>
            {fact && <small>{fact}</small>}
          </>
        );
        return "go" in row ? (
          <button
            key={name}
            type="button"
            aria-label={label}
            disabled={busy}
            onClick={row.go}
          >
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

export type Act = { label: string; sign?: LucideIcon; go: () => void };

export function ReviewFrame({
  head = MINE,
  name,
  selected,
  pick,
  main,
  clips,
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
  lead,
}: {
  head?: Head;
  /** Who the page is about, in the head alone. */
  name?: string;
  /** The skill that is shown, where the address of the page holds it. */
  selected?: Metric | null;
  pick?: (key: Metric) => void;
  /** What stands in the band of a game that has no result to count. */
  main?: ReactNode;
  /** The clips of such a game. */
  clips?: ReactNode;
  positions?: ReactNode;
  /** A Captain chooses whose reviews these are. */
  picker?: ReactNode;
  dates: DateRow[];
  overall: boolean;
  game: string | null;
  day: (at: number) => string;
  fact?: string;
  findings: Finding[];
  /** The two lines that stand where the result would. */
  empty: string[];
  act?: Act;
  busy?: boolean;
  choose: (game?: string) => void;
  watch: (key: Metric, game: string, clip: string) => void;
  drill?: (focus?: Finding) => ReactNode;
  also: Also[];
  /** What stands above the clips. */
  lead?: (focus?: Finding) => ReactNode;
}) {
  const [key, setKey] = useState<Metric>();
  const wide = !!useContext(PaneContext)?.pane;
  const focus =
    findings.find((f) => f.key === (pick ? selected : key)) ?? findings[0];
  const games = focus
    ? focus.games.filter((g) => g.seen > 0).toSorted((a, b) => b.at - a.at)
    : [];
  const play = ({ game, clip }: Clip) =>
    focus && watch(focus.key, game.id, clip.id);
  const side = (
    <div className="hone-frame__side" style={iceStyle}>
      {lead?.(focus)}
      {focus ? (
        <Clips key={focus.key} focus={focus} games={games} watch={play} />
      ) : (
        clips
      )}
      {drill && (
        <section
          className="hone-frame__drill"
          data-rated
          key={`drill-${focus?.key}`}
          aria-label="Drill"
        >
          {drill(focus)}
        </section>
      )}
      <AlsoRows rows={also} title={"Also from film"} busy={busy} />
    </div>
  );
  return (
    <div className="hone-frame" style={iceStyle}>
      <Band
        head={head}
        name={name}
        paint={focus || main ? "plus" : "steel"}
        fact={fact}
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
              choose={pick ?? setKey}
            />
            <Plot
              focus={focus}
              games={games.slice(0, ROWS)}
              day={day}
              watch={play}
            />
          </Fragment>
        ) : main ? (
          main
        ) : (
          <Fragment>
            <Bare of="reviews" />
            <Poster lines={empty} cap={0.16} />
            {act && (
              <Button
                variant="primary"
                size="big"
                className="hone-frame__act"
                onClick={act.go}
              >
                {act.sign && <act.sign size={20} aria-hidden />}
                {act.label}
              </Button>
            )}
          </Fragment>
        )}
      </Band>
      {wide ? (
        <Touches of={head.id} title={head.title} paint="plus" beside>
          {side}
        </Touches>
      ) : (
        <div className="hone-frame__below">{side}</div>
      )}
    </div>
  );
}

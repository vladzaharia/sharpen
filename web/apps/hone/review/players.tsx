import {
  ChevronDown,
  Film,
  Layers,
  ListChecks,
  type LucideIcon,
  Upload,
  Play,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  Button,
  Menu,
  MenuItem,
  Plate,
  Poster,
} from "../../../../packages/ui/src";
import { clipSources } from "../../../../src/team/coaching/practice-reads";
import { count } from "../../../../src/team/coaching/reads";
import {
  type Finding,
  isRisk,
  topics,
} from "../../../../src/team/coaching/topics";
import { viewerFirst } from "../../../../src/team/viewer-first";
import { FilmStyles } from "../film/styles";
import { iceStyle } from "../lesson/ice";
import { drillFor } from "../training-choice";
import { Band, type Head, MINE, Rink } from "./band";
import css from "./bench.css?url";
import {
  counter,
  type DateRow,
  forGame,
  gameDates,
  gameDays,
  person,
  resolve,
  reviewJersey,
  type Surface,
} from "./model";
import { Slats } from "./slats";
import { Beside, firstDrills, type Unit, Units } from "./units";

const HEAD: Head = { id: MINE.id, title: "Player coaching" };
/** Drills that stand beside the players. */
const DRILLS = 3;

type Row = {
  id: string;
  name: string;
  number?: string;
  /** The number they wore in every chosen game. */
  wore?: string;
  /** The colour of a practice sweater. */
  color?: string;
  /** What was seen of them, the one their review opens on first. */
  reads: Finding[];
};

/** Everybody on film, with what was seen of them in the chosen games. */
function bench(data: Surface["data"], game?: string) {
  const ids = new Set([
    ...(data.evidence?.players ?? []).map((p) => p.id),
    ...(data.reviews ?? []).map((r) => r.personId),
  ]);
  const dates = new Map<string, DateRow>();
  const rows = [...ids].flatMap((id): Row[] => {
    const info = person(data, id);
    const reviews = data.reviews?.filter((r) => r.personId === id) ?? [];
    const findings = resolve(data, { kind: "player", id }).findings ?? [];
    const all = gameDates(findings, reviews);
    if (!info) return [];
    for (const day of all) dates.set(day.id, day);
    const here = all.filter((g) => !game || g.id === game);
    if (!here.length) return [];
    const seen = forGame(findings, game).filter(
      (f) => f.seen > 0 && topics[f.key].kind !== "scout",
    );
    const { number, color } =
      reviewJersey(here, findings, reviews, info.number) ?? {};
    return [
      {
        id,
        name: info.name,
        number:
          String(number ?? (game ? "" : (info.number ?? ""))) || undefined,
        wore: number === undefined ? undefined : String(number),
        color,
        // The count beside a name says what went well.
        reads: seen.toSorted((a, b) => +isRisk(a.key) - +isRisk(b.key)),
      },
    ];
  });
  return {
    rows: viewerFirst(
      rows.sort(
        (a, b) =>
          +!a.reads.length - +!b.reads.length || a.name.localeCompare(b.name),
      ),
      (p) => p.id === data.practice.self?.id && p.reads.length > 0,
    ),
    dates: [...dates.values()].sort((a, b) => b.at - a.at),
  };
}

/** The drills most of them share, or else the first one of each. */
function together(rows: Row[]): { shared: boolean; units: Unit[] } {
  const units = new Map<string, Unit>();
  const add = (row: Row, read: Finding) => {
    const goalie = counter(read.key, { kind: "player", id: row.id });
    const drill = drillFor(read.key, !!goalie);
    if (!drill) return;
    const key = `${drill.i}-${drill.detail}`;
    const unit = units.get(key) ?? { drill, who: [] };
    if (!unit.who.some((p) => p.id === row.id)) unit.who.push(row);
    units.set(key, unit);
  };
  const [only] = rows;
  if (rows.length === 1 && only) {
    for (const read of only.reads) add(only, read);
    // One player's page still has a row of drills beside it.
    for (const unit of firstDrills()) {
      const key = `${unit.drill.i}-${unit.drill.detail}`;
      if (!units.has(key)) units.set(key, unit);
    }
  } else for (const row of rows) if (row.reads[0]) add(row, row.reads[0]);
  const all = [...units.values()].sort((a, b) => b.who.length - a.who.length);
  const shared = all.filter((u) => u.who.length > 1);
  return shared.length
    ? { shared: true, units: shared.slice(0, DRILLS) }
    : { shared: false, units: all.slice(0, DRILLS) };
}

export function Range({
  dates,
  game,
  busy,
  least = 2,
  choose,
}: {
  dates: DateRow[];
  game?: string;
  busy?: boolean;
  /** So many games make it a choice. */
  least?: number;
  choose: (game?: string) => void;
}) {
  const day = gameDays(dates.map((d) => d.at));
  const now = dates.find((d) => d.id === game);
  const name = now ? day(now.at) : "All games";
  if (dates.length < least) return dates[0] ? day(dates[0].at) : null;
  return (
    <Menu
      label="Games"
      align="end"
      disabled={busy}
      trigger={
        <button type="button" className="hone-bench__range" disabled={busy}>
          {name}
          <ChevronDown size={20} strokeWidth={2.6} aria-hidden />
        </button>
      }
    >
      <MenuItem disabled={!game} onClick={() => choose()}>
        All games
      </MenuItem>
      {dates.map((d) => (
        <MenuItem
          key={d.id}
          disabled={d.id === game}
          onClick={() => choose(d.id)}
        >
          {day(d.at)} · {d.title}
        </MenuItem>
      ))}
    </Menu>
  );
}

export type Way = { label: string; sign: LucideIcon; go: () => void };

/** The small ways that stand beside the one button of an empty page. */
export function Ways({ act, ways }: { act?: Way; ways: Way[] }) {
  return (
    <div className="hone-bench__ways">
      <FilmStyles href={css} />
      {act && (
        <Button variant="primary" size="big" onClick={act.go}>
          <act.sign size={20} aria-hidden />
          {act.label}
        </Button>
      )}
      {ways.map(({ label, sign: Sign, go }) => (
        <button type="button" key={label} onClick={go}>
          <Sign size={20} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}

/** A page with nothing seen yet: the rink, what is missing and the drills. */
export function Quiet({
  head,
  name,
  surface,
  lines,
  fact,
  act,
  ways,
  children,
}: {
  head: Head;
  name?: ReactNode;
  surface: Surface;
  lines: string[];
  fact?: ReactNode;
  act?: Way;
  ways?: Way[];
  /** What else is known, under the drills. */
  children?: ReactNode;
}) {
  return (
    <div className="hone-frame hone-bench hone-bench--quiet" style={iceStyle}>
      <Band head={head} name={name} paint="steel" fact={fact}>
        <Rink />
        <Poster lines={lines} cap={0.195} />
        <Ways act={act} ways={ways ?? []} />
      </Band>
      <Beside of={head} paint="steel">
        <Units
          title="Drills"
          units={firstDrills()}
          practice={surface.practice}
        />
        {children}
      </Beside>
    </div>
  );
}

/** The Captains' page, opened by a player. */
export function ForCaptains({ surface }: { surface: Surface }) {
  const { data, staff, visit } = surface;
  return (
    <Quiet
      head={HEAD}
      surface={surface}
      lines={["For Captains"]}
      act={
        visit && {
          label: "Reviews",
          sign: Film,
          go: () => visit({ page: "findings" }),
        }
      }
      ways={
        visit && [
          ...(clipSources(data, staff).length
            ? [
                {
                  label: "Reviewed clips",
                  sign: Play,
                  go: () => visit({ page: "watch" }),
                },
              ]
            : []),
          {
            label: "Drills",
            sign: Layers,
            go: () => visit({ page: "library" }),
          },
        ]
      }
    />
  );
}

export function Players({
  surface,
  game,
}: {
  surface: Surface;
  game?: string;
}) {
  const { data, open, select, visit, practice, busy } = surface;
  const { rows, dates } = bench(data, game);
  const choose = (next?: string) => select({ name: "players", game: next });
  const ways: Way[] = visit
    ? [
        {
          label: "Drills",
          sign: Layers,
          go: () => visit({ page: "library" }),
        },
      ]
    : [];
  if (!rows.length)
    return dates.length ? (
      <Quiet
        head={HEAD}
        surface={surface}
        ways={ways}
        lines={["Recording", "unavailable"]}
        act={{ label: "All games", sign: Film, go: () => choose() }}
      />
    ) : (
      <Quiet
        head={HEAD}
        surface={surface}
        ways={ways}
        lines={["Nobody has", "film yet"]}
        act={
          visit && {
            label: "Add film",
            sign: Upload,
            go: () => visit({ page: "video" }),
          }
        }
      />
    );
  const me = data.practice.self?.id;
  const { shared, units } = together(rows);
  const well = rows.every((p) => !p.reads[0] || !isRisk(p.reads[0].key));
  return (
    <div className="hone-frame hone-bench" style={iceStyle}>
      <Band
        head={HEAD}
        paint="plus"
        fact={<Range dates={dates} game={game} busy={busy} choose={choose} />}
      >
        <FilmStyles href={css} />
        {well && rows.some((p) => p.reads.length) && (
          <p className="hone-bench__head" aria-hidden>
            Done well
          </p>
        )}
        <ul className="hone-bench__list" aria-label="Players">
          {rows.map((p) => {
            const [read] = p.reads;
            return (
              <li key={p.id} data-unread={read ? undefined : ""}>
                <button
                  type="button"
                  onClick={() => open({ name: "review", player: p.id, game })}
                >
                  <Plate number={p.number ?? null} />
                  <span>
                    <b>
                      {p.id === me ? "You" : p.name}{" "}
                      {p.color && <i>{p.color}</i>}
                    </b>
                    {p.wore && (
                      <span className="sr-only">, Jersey {p.wore}, </span>
                    )}
                    <small>
                      {read ? topics[read.key].name : "Nothing clear yet"}
                    </small>
                  </span>
                  {read && (
                    <>
                      <Slats hits={read.hits} seen={read.seen} />
                      <em>{count(read)}</em>
                    </>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </Band>
      <Beside of={HEAD}>
        <Units
          title={shared ? "Work on it together" : "Drills"}
          units={
            units.length
              ? units.map((u) => (rows.length > 1 ? u : { ...u, who: [] }))
              : firstDrills()
          }
          practice={practice}
        >
          {visit && (
            <Button
              variant="quiet"
              className="hone-bench__units-plan"
              onClick={() => visit({ page: "plan" })}
            >
              <ListChecks size={20} aria-hidden />
              Group plan
            </Button>
          )}
        </Units>
      </Beside>
    </div>
  );
}

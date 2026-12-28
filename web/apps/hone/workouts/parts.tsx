import { ChevronLeft, Play, Shuffle } from "lucide-react";
import {
  type CSSProperties,
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import {
  Band,
  Button,
  Foot,
  ListRow,
  Page,
  Poster,
} from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { LOG, midLine, TRAINING_TITLES } from "../../../../src/copy";
import type { ExerciseId } from "../../../../src/training/away/catalog";
import { estimatedSeconds } from "../../../../src/training/away/generate";
import type { AwaySkill } from "../../../../src/training/away/skills";
import {
  measure,
  movementFor,
  type Workout,
} from "../../../../src/training/away/workout";
import { PageBack } from "../../../shell/back";
import { Touches } from "../../../shell/side";
import { useTop } from "../../../shell/stage";
import {
  type Laid,
  type LineSpot,
  MovingLine,
  Still,
  StillRow,
} from "../away/moving";
import { FilmStyles } from "../film/styles";
import { HoneMark } from "../mark";
import { useWide } from "../replay/use-wide";
import { ToWatch } from "../watch";
import { strengthOffer } from "../watch-plan";
import {
  both,
  gearOf,
  idsOf,
  type Room,
  setWords,
  short,
  strong,
  type Tab,
  uneven,
  type Work,
} from "./model";
import styles from "./workouts.css?url";

const tabs = [
  { value: "sessions", label: "Workouts" },
  { value: "skills", label: "Skills" },
  { value: "library", label: "Exercises" },
  { value: "log", label: LOG },
] as const;

/** What was read stays; this says that the newer read did not come. */
export const Stale = createContext<ReactNode>(null);
/** The workout under way, said over every list but Workouts, which has its own. */
export const Running = createContext<ReactNode>(null);

/** A place of the workouts: the teal field with its mark, and what follows it. */
export function Place({
  title = TRAINING_TITLES.away,
  named,
  fact,
  back,
  busy,
  tab,
  browse,
  className = "",
  field,
  waiting,
  paint = "plus",
  low,
  action,
  cover,
  children,
}: Pick<Room, "back" | "busy" | "browse"> & {
  /** A page of its own. The four lists stand under the menu's word. */
  title?: string;
  /** The field names what is shown, and is the page's heading instead of the band. */
  named?: boolean;
  fact?: ReactNode;
  /** Which of the four lists this is. */
  tab?: Tab;
  className?: string;
  field?: ReactNode;
  /** Nothing is read yet: the lists cannot be chosen. */
  waiting?: boolean;
  /** Another paint says another state, as a stopped clock does. */
  paint?: "plus" | "steel" | "snow";
  /** A list of one's own: a low head, and the page starts right under it. */
  low?: boolean;
  /** The one thing to do with the whole list. */
  action?: ReactNode;
  /** It has the whole window, and its action holds the way out. */
  cover?: boolean;
  children?: ReactNode;
}) {
  useTop(low ? null : paint);
  const stale = useContext(Stale);
  const running = useContext(Running);
  return (
    <div
      className={`hone-workouts ${className}`}
      data-tabs={tab ? "" : undefined}
    >
      <FilmStyles href={styles} />
      {!cover && (
        <PageBack onBack={back}>
          <button
            type="button"
            className="hone-workouts__back"
            aria-label="Back"
            disabled={busy}
            onClick={back}
          >
            <ChevronLeft aria-hidden />
          </button>
        </PageBack>
      )}
      <Band
        paint={paint}
        low={low}
        action={action}
        className={low ? "hone-workouts__head" : "hone-workouts__place"}
        sign={<HoneMark plus />}
        name={title}
        heading={named ? "p" : "h1"}
        fact={fact}
      >
        {tab && (
          <nav
            className="hone-workouts__tabs"
            aria-label="Workouts"
            inert={waiting}
          >
            <Slab
              label="Show"
              options={tabs}
              value={tab}
              onChange={browse}
              views
            />
          </nav>
        )}
        {stale}
        {tab && tab !== "sessions" && running && (
          <div className="hone-workouts__running">{running}</div>
        )}
        {field}
      </Band>
      {children && <Page className="hone-workouts__page">{children}</Page>}
    </div>
  );
}

/** Beside the page where there is room, under it where there is none. */
export function Beside({
  of,
  title,
  children,
}: {
  of: string;
  title: string;
  children: ReactNode;
}) {
  return useWide() ? (
    <Touches of={of} title={title} paint="plus">
      <div className="hone-workouts__beside">{children}</div>
    </Touches>
  ) : (
    <div className="hone-workouts__beside">{children}</div>
  );
}

function widths(names: HTMLElement, tag: HTMLElement) {
  const probe = document.createElement("span");
  probe.className = "hone-workouts__names-probe";
  names.appendChild(probe);
  const wide = (text: string) => {
    probe.textContent = text;
    return probe.offsetWidth;
  };
  const words = (tag.querySelector("b")?.textContent ?? "").split(/(?<=[ -])/);
  const all = wide(words.join(""));
  let two = all;
  for (let i = 1; i < words.length; i++)
    two = Math.min(
      two,
      Math.max(
        wide(words.slice(0, i).join("").trim()),
        wide(words.slice(i).join("")),
      ),
    );
  probe.classList.add("hone-workouts__names-probe--sets");
  const sets = wide(tag.querySelector("small")?.textContent ?? "");
  probe.remove();
  return { all: Math.max(all, sets), two: Math.ceil(Math.max(two, sets)) + 3 };
}
/** A name stands under its body. Where two would touch they give way to one another. */
function stand(names: HTMLElement, { spots, width }: Laid) {
  const items = [...names.children] as HTMLElement[];
  const tags = items.map((li) => li.querySelector("span") as HTMLElement);
  let tight = false;
  for (const row of new Set(spots.map((s) => s.row))) {
    const at = spots.flatMap((s, i) =>
      s.row === row && tags[i] ? [{ s, li: items[i], tag: tags[i] }] : [],
    );
    if (!at.length) continue;
    const need = at.map(({ tag }) => widths(names, tag as HTMLElement));
    const floor = width - 12;
    const gaps = 6 * (at.length - 1);
    const whole = need.reduce((a, b) => a + b.all + 14, 0) < floor * 0.84;
    const wanted = at.map(({ s }, k) => {
      const { all = 0, two = 0 } = need[k] ?? {};
      return Math.max(44, whole ? all + 3 : two, Math.min(all + 3, s.w));
    });
    const sum = wanted.reduce((a, b) => a + b, 0) + gaps;
    const fit = sum > floor ? (floor - gaps) / (sum - gaps) : 1;
    if (fit < 0.94) tight = true;
    const own = at.map(({ s }, k) => {
      const w = (wanted[k] ?? 0) * fit;
      return { w, x: s.x - w / 2 };
    });
    for (let turn = 0; turn < 60; turn++) {
      own.forEach((b, k) => {
        const a = own[k - 1];
        if (!a) return;
        const over = a.x + a.w + 6 - b.x;
        if (over <= 0) return;
        a.x -= over / 2;
        b.x += over / 2;
      });
      const first = own[0];
      const last = own.at(-1);
      if (first) first.x = Math.max(6, first.x);
      if (last) last.x = Math.min(width - 6 - last.w, last.x);
    }
    at.forEach(({ s, li }, k) => {
      const me = own[k];
      if (!me || !li) return;
      const a = own[k - 1];
      const b = own[k + 1];
      const from = a ? (a.x + a.w + me.x) / 2 : 0;
      const to = b ? (me.x + me.w + b.x) / 2 : width;
      li.style.cssText = `left:${from}px;width:${to - from}px;top:${s.top}px;height:${s.base - s.top + s.foot}px;--x:${me.x - from}px;--w:${me.w}px;--y:${s.base - s.top + (whole ? 16 : 8)}px`;
    });
  }
  names.classList.toggle("hone-workouts__names--tight", tight);
}

function Names({
  laid,
  moving,
  again,
  sheet,
  open,
}: {
  laid: Laid;
  moving: ReadonlySet<number>;
  again: (index: number) => void;
  sheet: Workout;
  open: (key: string) => void;
}) {
  const root = useRef<HTMLOListElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words need other room
  useLayoutEffect(() => {
    if (root.current && laid.width) stand(root.current, laid);
  }, [laid, sheet]);
  return (
    <ol
      className="hone-workouts__names"
      ref={root}
      data-rows={laid.rows > 1 ? "" : undefined}
    >
      {sheet.lines.map((l, i) => (
        <li key={l.id} data-on={moving.has(i) || undefined}>
          <button
            type="button"
            onClick={() => open(l.id)}
            onPointerEnter={() => again(i)}
          >
            <span>
              <b>{movementFor(l.id).title}</b>
              <small>{short(l)}</small>
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** A workout as bodies on one climbing floor. The column over a name opens the exercise. */
export function Lineup({
  sheet,
  open,
}: {
  sheet: Workout;
  open?: (key: string) => void;
}) {
  const key = idsOf(sheet).join();
  const ids = useMemo(() => key.split(",") as ExerciseId[], [key]);
  return (
    <MovingLine
      key={key}
      ids={ids}
      className={open ? "" : "hone-workouts__line--bare"}
    >
      {open &&
        ((laid, moving, again) => (
          <Names
            laid={laid as Laid & { spots: LineSpot[] }}
            moving={moving}
            again={again}
            sheet={sheet}
            open={open}
          />
        ))}
    </MovingLine>
  );
}

/** The names of the lineup, only at large text, where none has room under its body. */
export function Roll({
  sheet,
  open,
}: {
  sheet: Workout;
  open: (key: string) => void;
}) {
  return (
    <ol className="hone-workouts__roll">
      {sheet.lines.map((l) => (
        <li key={l.id}>
          <button type="button" onClick={() => open(l.id)}>
            <span>{movementFor(l.id).title}</span>
            <span>{short(l)}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** The same floor with nobody on it but shadows, the words, and what to do. */
export function Nobody({
  ids,
  lines,
  children,
}: {
  ids: ExerciseId[];
  lines: string[];
  children: ReactNode;
}) {
  const key = ids.join();
  const list = useMemo(() => key.split(",") as ExerciseId[], [key]);
  return (
    <>
      <MovingLine
        ids={list}
        quiet
        className="hone-workouts__line--bare hone-workouts__line--nobody"
      />
      <Poster lines={lines} cap={0.13} />
      <Foot>{children}</Foot>
    </>
  );
}

/** A workout to scale: work is solid, rest is the gap. */
export function Scale({ sheet }: { sheet: Workout }) {
  const says = sheet.lines
    .map(
      (l) => `${movementFor(l.id).title} ${short(l)}, rest ${l.rest} seconds`,
    )
    .join(". ");
  const v = (value: number) => ({ "--v": value }) as CSSProperties;
  return (
    <div className="hone-workouts__scale" role="img" aria-label={says}>
      {sheet.lines.map((l) => {
        const { timed, sides } = measure(movementFor(l.id));
        return (
          <span key={l.id} style={v(Math.round(estimatedSeconds(l)))}>
            {l.sets.map((s, i) => [
              // biome-ignore lint/suspicious/noArrayIndexKey: a set is its place
              i > 0 && <u key={`r${i}`} style={v(l.rest)} />,
              <i
                // biome-ignore lint/suspicious/noArrayIndexKey: a set is its place
                key={`s${i}`}
                style={v(
                  Math.max(
                    6,
                    Math.round(s.value * (timed ? 1 : 3) * (sides ? 2 : 1)),
                  ),
                )}
              />,
            ])}
          </span>
        );
      })}
    </div>
  );
}

export const Pic = ({ id }: { id: ExerciseId }) => (
  <span className="hone-workouts__pic">
    <Still id={id} />
  </span>
);

/** Starts it, or goes back to the one that runs. */
export function Start({
  state,
  busy,
  open,
  begin,
  children = "Start workout",
}: Pick<Room, "state" | "busy" | "open"> & {
  begin: () => Promise<boolean>;
  children?: string;
}) {
  const { active } = state;
  const name = active?.sheet?.name;
  return (
    <Button
      variant="primary"
      size="big"
      wide
      className="hone-workouts__start"
      disabled={busy}
      onClick={async () => {
        if (active || (await begin())) open("active");
      }}
    >
      <Play aria-hidden />
      {active ? (name ? `Resume ${name}` : "Resume workout") : children}
    </Button>
  );
}

/** Only where a watch can take it, and not while one runs. */
export function Watch({
  state,
  busy,
  sheet,
  name,
  skill,
}: Pick<Room, "state" | "busy"> & {
  sheet: Workout;
  name: string;
  /** Its cue goes to the wrist with the exercises it is about. */
  skill?: AwaySkill;
}) {
  if (state.active) return null;
  return (
    <ToWatch
      disabled={busy}
      // A skill page has no big start: its button matches the ones it stands with.
      big={!skill}
      create={() => strengthOffer(sheet, state.unit ?? "kg", name, skill)}
    />
  );
}

export function BuildOne({ open }: Pick<Room, "open">) {
  return (
    <Button variant="primary" size="big" wide onClick={() => open("generate")}>
      <Shuffle aria-hidden />
      Build one
    </Button>
  );
}

const press = (go: () => void): ReactElement<{ type?: string }> => (
  <button type="button" onClick={go} />
);

export function WorkoutRow({
  work,
  open,
}: { work: Work } & Pick<Room, "open">) {
  return (
    <ListRow
      className="hone-workouts__row hone-workouts__row--line"
      open={press(() => open(work.id))}
      lead={
        <span className="hone-workouts__pic hone-workouts__pic--line">
          <StillRow ids={idsOf(work.sheet)} />
        </span>
      }
      name={work.name}
      meta={strong(work)}
      fact={`${work.minutes} min`}
    />
  );
}

export function LineRow({
  line,
  open,
  unit = "kg",
  paired = !!line.pair,
  logged = false,
}: {
  line: Workout["lines"][number];
  unit?: "kg" | "lb";
  /** Done back to back with a neighbour. */
  paired?: boolean;
  /** It has been done: what to bring and how long to rest no longer matter. */
  logged?: boolean;
} & Pick<Room, "open">) {
  const x = movementFor(line.id);
  // A load or a kind of set is said set by set; the column keeps the count.
  const told =
    uneven(line) || line.sets.some((s) => s.kind || s.grams !== undefined);
  return (
    <ListRow
      className="hone-workouts__row"
      open={press(() => open(line.id))}
      lead={<Pic id={line.id} />}
      name={x.title}
      meta={[
        told && setWords(line, unit),
        paired && "Superset",
        !told &&
          !logged &&
          `${paired ? midLine(gearOf(x)) : gearOf(x)}, rest ${line.rest} s`,
        line.note,
      ]
        .filter(Boolean)
        .join(", ")}
      fact={
        <span className="hone-workouts__dose">
          {short(line)}
          {both(x) && <small>each side</small>}
        </span>
      }
    />
  );
}

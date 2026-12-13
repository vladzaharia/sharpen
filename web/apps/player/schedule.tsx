import { Temporal } from "@js-temporal/polyfill";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  KIND_NAMES,
  MODULE_NAMES,
  matchupName,
  OPPONENT_FALLBACK,
} from "../../../src/copy";
import { Crest, DayBlock, useChangeMotion } from "../../brand";
import { playerPaths } from "../../routes";
import { Segmented } from "../../team/segmented";
import { Badge, Button, Failure, IconButton, Sheet } from "../../ui";
import { useWorkspace } from "../../workspace";
import {
  type IceSession,
  type PlayerGameRow,
  type PlayerSchedule,
  type Read,
  type ScheduleItem,
  scheduleQuery,
  type TeamEvent,
} from "./api";
import { PlayerApp } from "./app";
import {
  AnswerBlock,
  clock,
  dateShort,
  EventAnswerBlock,
  eventCountsWords,
  GameClock,
  GameStatusBadge,
  GuestGame,
  gameStatus,
  IceGoing,
  needsAnswer,
  opponentTeam,
  ownTeam,
  PlayerEmpty,
  PlayerLoading,
  playerSearch,
  previousTime,
  Reconfirm,
  TeamsLine,
  useNow,
  WaitlistLine,
} from "./shared";

/* Time: every day, week and month is computed in the payload's zone with Temporal. */

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const monthShort = (date: Temporal.PlainDate) =>
  (MONTHS[date.month - 1] ?? "").slice(0, 3);
const dateWords = (date: Temporal.PlainDate) =>
  `${WEEKDAYS[date.dayOfWeek - 1]} ${monthShort(date)} ${date.day}`;
const dayWords = (date: Temporal.PlainDate) =>
  `${monthShort(date)} ${date.day}`;
const dateIn = (seconds: number, timeZone: string) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate();

const WEEK = 7;
const MOST_DAYS = 49;
const BASE_DAYS = 14;

/* What a person last chose here. */

type View = "agenda" | "month";
type Prefs = { view: View; types: string[]; arenas: string[] };
const FRESH: Prefs = { view: "agenda", types: [], arenas: [] };
const storageKey = (guild: string) => `sharpen.player.schedule.${guild}`;

function usePrefs(guild: string) {
  const [prefs, setPrefs] = useState<Prefs>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey(guild)) ?? "{}");
      return {
        view: saved.view === "month" ? "month" : "agenda",
        types: Array.isArray(saved.types) ? saved.types.map(String) : [],
        arenas: Array.isArray(saved.arenas) ? saved.arenas.map(String) : [],
      };
    } catch {
      return FRESH;
    }
  });
  const update = (next: Partial<Prefs>) =>
    setPrefs((was) => {
      const merged = { ...was, ...next };
      try {
        localStorage.setItem(storageKey(guild), JSON.stringify(merged));
      } catch {
        // A private window keeps the choice for this visit only.
      }
      return merged;
    });
  return [prefs, update] as const;
}

function useWide() {
  const query = "(min-width: 64rem)";
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const list = window.matchMedia(query);
    const sync = () => setWide(list.matches);
    list.addEventListener("change", sync);
    return () => list.removeEventListener("change", sync);
  }, []);
  return wide;
}

/* Items. */

const typeOf = (item: ScheduleItem) =>
  item.type === "game"
    ? "game"
    : item.type === "ice"
      ? item.session.kind
      : item.type === "sharpening"
        ? "sharpening"
        : "event";
const TYPE_LABELS: Record<string, string> = {
  game: "Games",
  "stick-puck": MODULE_NAMES["stick-puck"],
  "drop-in": KIND_NAMES["drop-in"],
  event: "Events",
  sharpening: "Sharpening",
};
const ICE_TYPES = ["stick-puck", "drop-in"];
const itemKey = (item: ScheduleItem) =>
  item.type === "game"
    ? `g-${item.game.id}`
    : item.type === "ice"
      ? `i-${item.session.kind}-${item.session.monday}-${item.session.rinkId}-${item.session.key}`
      : item.type === "sharpening"
        ? `s-${item.sessionId}-${item.slot}`
        : `e-${item.event.id}`;

function applyFilter(items: ScheduleItem[], prefs: Prefs) {
  return items.filter((item) => {
    if (prefs.types.length && !prefs.types.includes(typeOf(item))) return false;
    if (
      item.type === "ice" &&
      prefs.arenas.length &&
      !prefs.arenas.includes(item.session.rinkId)
    )
      return false;
    return true;
  });
}

function groupByDay(items: ScheduleItem[], timeZone: string) {
  const days = new Map<string, ScheduleItem[]>();
  for (const item of [...items].sort((a, b) => a.startsAt - b.startsAt)) {
    const key = dateIn(item.startsAt, timeZone).toString();
    days.set(key, [...(days.get(key) ?? []), item]);
  }
  return days;
}

/* Rows. */

function GameBody({ row, zone }: { row: PlayerGameRow; zone: string }) {
  const status = gameStatus(row);
  const called = status === "cancelled" || status === "postponed";
  return (
    <>
      <TeamsLine row={row} />
      <p className="sched-meta">
        <span>{clock(row.startsAt, zone)}</span>
        {row.previousStartsAt ? (
          <s className="sched-was">{previousTime(row, zone)}</s>
        ) : null}
        {row.place ? <span> · {row.place}</span> : null}
        {row.state === "final" && row.result ? (
          <span> · {row.result.score}</span>
        ) : null}
      </p>
      {status ? (
        <p className="sched-flags">
          <GameStatusBadge row={row} />
        </p>
      ) : null}
      {row.guest && !called && row.state !== "final" ? (
        <GuestGame row={row} />
      ) : null}
    </>
  );
}

function IceBody({ session, zone }: { session: IceSession; zone: string }) {
  const countMotion = useChangeMotion<HTMLElement>(session.goingCount, "count");
  return (
    <>
      <p className="sched-title">
        {TYPE_LABELS[session.kind] ?? session.kindName}
      </p>
      <p className="sched-meta">
        <span>{clock(session.startsAt, zone)}</span>
        <span> · {session.rinkName}</span>
        {session.name ? <span> · {session.name}</span> : null}
      </p>
      <p className="sched-meta">
        <b ref={countMotion} className="sched-count">
          {session.goingCount}
        </b>{" "}
        going
        {session.state === "full" && !session.mine ? (
          <>
            {" "}
            <Badge>Full</Badge>
          </>
        ) : null}
      </p>
    </>
  );
}

function SharpeningBody({
  item,
  zone,
}: {
  item: Extract<ScheduleItem, { type: "sharpening" }>;
  zone: string;
}) {
  const { guild } = useWorkspace();
  return (
    <>
      <Link
        className="sched-title"
        to={playerPaths.sharpening}
        search={playerSearch(guild)}
      >
        Sharpening
      </Link>
      <p className="sched-meta">
        <span>{clock(item.startsAt, zone)}</span>
        <span> · Slot {item.slot}</span>
        <span> · {item.hollow}</span>
      </p>
    </>
  );
}

function EventBody({ event, zone }: { event: TeamEvent; zone: string }) {
  const counts = eventCountsWords(event.counts);
  const changed = useChangeMotion<HTMLParagraphElement>(
    counts || undefined,
    "count",
  );
  return (
    <>
      <p className="sched-title">{event.title}</p>
      <p className="sched-meta">
        <span>{clock(event.startsAt, zone)}</span>
        {event.place ? <span> · {event.place}</span> : null}
      </p>
      {event.note ? <p className="sched-meta">{event.note}</p> : null}
      {counts ? (
        <p className="sched-meta" ref={changed}>
          {counts}
        </p>
      ) : null}
      {event.cancelled ? (
        <p className="sched-flags">
          <Badge>Cancelled</Badge>
        </p>
      ) : null}
    </>
  );
}

function ItemRow({
  item,
  zone,
  day,
}: {
  item: ScheduleItem;
  zone: string;
  /** The day block, on the first row of a day; `null` leaves the column empty, `false` has no column. */
  day: ReactNode | false;
}) {
  const muted =
    (item.type === "game" &&
      (item.game.state === "cancelled" || item.game.state === "postponed")) ||
    (item.type === "event" && item.event.cancelled);
  return (
    <li
      className={`sched-row${day === false ? " sched-row--bare" : ""}${(item.type === "game" && needsAnswer(item.game)) || (item.type === "event" && needsAnswer(item.event)) ? " sched-row--rail" : ""}${muted ? " sched-row--muted" : ""}`}
    >
      {day === false ? null : <span className="sched-day">{day}</span>}
      <div className="sched-body">
        {item.type === "game" ? (
          <GameBody row={item.game} zone={zone} />
        ) : item.type === "ice" ? (
          <IceBody session={item.session} zone={zone} />
        ) : item.type === "sharpening" ? (
          <SharpeningBody item={item} zone={zone} />
        ) : (
          <EventBody event={item.event} zone={zone} />
        )}
      </div>
      <div className="sched-act">
        {item.type === "game" && <WaitlistLine row={item.game} />}
        {item.type === "game" &&
        !item.game.guest &&
        item.game.state === "scheduled" ? (
          item.game.reconfirm ? (
            <Reconfirm row={item.game} />
          ) : (
            <AnswerBlock
              row={item.game}
              label={`Your answer for ${matchupName(item.game.teamName, item.game)}, ${dateShort(item.game.startsAt, zone)}`}
            />
          )
        ) : item.type === "event" ? (
          <EventAnswerBlock event={item.event} />
        ) : item.type === "ice" ? (
          <IceGoing session={item.session} />
        ) : null}
      </div>
    </li>
  );
}

/* The filter: kinds and arenas, applied as they are picked. */

type FilterProps = {
  prefs: Prefs;
  counts: Record<string, number>;
  arenas: PlayerSchedule["arenas"];
  regions: PlayerSchedule["regions"];
  ice: boolean;
  change: (next: Partial<Prefs>) => void;
};

const toggle = (list: string[], value: string) =>
  list.includes(value) ? list.filter((one) => one !== value) : [...list, value];

function ArenaCheck({
  arena,
  prefs,
  change,
}: {
  arena: PlayerSchedule["arenas"][number];
  prefs: Prefs;
  change: FilterProps["change"];
}) {
  return (
    <label className="sched-check">
      <input
        type="checkbox"
        checked={prefs.arenas.includes(arena.rinkId)}
        onChange={() => change({ arenas: toggle(prefs.arenas, arena.rinkId) })}
      />
      <span>{arena.name}</span>
      <small>{arena.count}</small>
    </label>
  );
}

function FilterFields({
  prefs,
  counts,
  arenas,
  regions,
  ice,
  change,
}: FilterProps) {
  const types = [
    "game",
    ...(ice ? ICE_TYPES : []),
    "event",
    ...(counts.sharpening || prefs.types.includes("sharpening")
      ? ["sharpening"]
      : []),
  ];
  return (
    <div className="sched-fields">
      <fieldset className="sched-group">
        <legend>Type</legend>
        {types.map((type) => (
          <label key={type} className="sched-check">
            <input
              type="checkbox"
              checked={prefs.types.includes(type)}
              onChange={() => change({ types: toggle(prefs.types, type) })}
            />
            <span>{TYPE_LABELS[type]}</span>
            <small>{counts[type] ?? 0}</small>
          </label>
        ))}
      </fieldset>
      {ice && arenas.length ? (
        <fieldset className="sched-group">
          <legend>Arena</legend>
          {regions.length
            ? [
                ...regions.map((region) => ({
                  id: region.id,
                  name: region.name,
                  list: arenas.filter((arena) => arena.region === region.id),
                })),
                {
                  id: "",
                  name: "",
                  list: arenas.filter(
                    (arena) =>
                      !arena.region ||
                      !regions.some((region) => region.id === arena.region),
                  ),
                },
              ]
                .filter((section) => section.list.length)
                .map((section) => {
                  const rows = section.list.map((arena) => (
                    <ArenaCheck
                      key={arena.rinkId}
                      arena={arena}
                      prefs={prefs}
                      change={change}
                    />
                  ));
                  return section.name ? (
                    <fieldset key={section.id} className="sched-region-group">
                      <legend className="nav-heading sched-region">
                        {section.name}
                      </legend>
                      {rows}
                    </fieldset>
                  ) : (
                    <div key="none" className="sched-region-rest">
                      {rows}
                    </div>
                  );
                })
            : arenas.map((arena) => (
                <ArenaCheck
                  key={arena.rinkId}
                  arena={arena}
                  prefs={prefs}
                  change={change}
                />
              ))}
        </fieldset>
      ) : null}
    </div>
  );
}

const activeCount = (prefs: Prefs) => prefs.types.length + prefs.arenas.length;

function filterWords(prefs: Prefs, arenas: PlayerSchedule["arenas"]) {
  const types = prefs.types.map((type) => TYPE_LABELS[type] ?? type).join(", ");
  const named = prefs.arenas
    .map((id) => arenas.find((arena) => arena.rinkId === id)?.name ?? id)
    .join(", ");
  return [types, named].filter(Boolean).join(" · ");
}

const clear = { types: [], arenas: [] } satisfies Partial<Prefs>;

/* The month. */

function ArenaSite({ arena }: { arena: PlayerSchedule["arenas"][number] }) {
  const url = arena.urls["drop-in"] || arena.urls["stick-puck"];
  if (!url) return null;
  return (
    <a
      className="button button--secondary sched-site"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      Arena site
    </a>
  );
}

function NotOut({ arena }: { arena: PlayerSchedule["arenas"][number] }) {
  return (
    <li className="sched-row sched-row--bare sched-row--note">
      <div className="sched-body">
        <p className="sched-title">{arena.name} ice times not out yet</p>
      </div>
      <div className="sched-act">
        <ArenaSite arena={arena} />
      </div>
    </li>
  );
}

function MonthCell({
  date,
  items,
  today,
  selected,
  past,
  onPick,
}: {
  date: Temporal.PlainDate;
  items: ScheduleItem[];
  today: boolean;
  selected: boolean;
  past: boolean;
  onPick: () => void;
}) {
  const games = items.filter(
    (item): item is Extract<ScheduleItem, { type: "game" }> =>
      item.type === "game",
  );
  const live = games.find((item) => item.game.state !== "cancelled");
  const lead = live ?? games[0];
  const gone = games.length > 0 && !live;
  const others = items.length - (lead ? 1 : 0);
  let label = dateWords(date);
  if (lead) {
    label +=
      lead.game.kind === "practice"
        ? `, ${matchupName(lead.game.teamName, lead.game)}`
        : `, game against ${lead.game.opponent || OPPONENT_FALLBACK}`;
    if (gone) label += ", cancelled";
  }
  if (others > 0) label += `, ${others} more`;
  return (
    <button
      type="button"
      className={`sched-cell${past ? " sched-cell--past" : ""}${gone ? " sched-cell--gone" : ""}`}
      data-day={date.toString()}
      aria-pressed={selected}
      aria-current={today ? "date" : undefined}
      aria-label={label}
      tabIndex={selected ? 0 : -1}
      onClick={onPick}
    >
      <span className="sched-cell__n">{date.day}</span>
      {lead ? (
        <span className="sched-cell__crest">
          <Crest
            team={
              lead.game.kind === "practice"
                ? ownTeam(lead.game)
                : opponentTeam(lead.game)
            }
            size={22}
            decorative
          />
        </span>
      ) : others > 0 ? (
        <small>+{others}</small>
      ) : null}
    </button>
  );
}

function MonthView({
  month,
  setMonth,
  today,
  zone,
  items,
  arenas,
  loading,
}: {
  month: Temporal.PlainYearMonth;
  setMonth: (next: Temporal.PlainYearMonth) => void;
  today: Temporal.PlainDate;
  zone: string;
  items: ScheduleItem[];
  arenas: PlayerSchedule["arenas"];
  loading: boolean;
}) {
  const first = month.toPlainDate({ day: 1 });
  const byDay = useMemo(() => groupByDay(items, zone), [items, zone]);
  const [picked, setPicked] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new month starts from its own default day.
  useEffect(() => setPicked(null), [month.toString()]);
  const inMonth = (key: string) => key.startsWith(month.toString());
  const todayKey = today.toString();
  const gameDays = [...byDay.entries()]
    .filter(
      ([key, list]) => inMonth(key) && list.some((i) => i.type === "game"),
    )
    .map(([key]) => key);
  const fallback =
    (inMonth(todayKey)
      ? (gameDays.find((key) => key >= todayKey) ?? todayKey)
      : (gameDays[0] ?? [...byDay.keys()].find(inMonth))) ?? first.toString();
  const selected = picked ?? fallback;
  const chosen = Temporal.PlainDate.from(selected);
  const grid = useRef<HTMLDivElement>(null);

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = (
      { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<
        string,
        number
      >
    )[event.key];
    if (!step) return;
    const next = chosen.add({ days: step });
    if (!inMonth(next.toString())) return;
    event.preventDefault();
    setPicked(next.toString());
    requestAnimationFrame(() =>
      grid.current
        ?.querySelector<HTMLButtonElement>(`[data-day="${next.toString()}"]`)
        ?.focus(),
    );
  };

  const lead = first.dayOfWeek - 1;
  const cells: (Temporal.PlainDate | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: month.daysInMonth }, (_, n) =>
      first.add({ days: n }),
    ),
  ];
  const monthStart = first.toString();
  const behind = arenas.filter(
    (arena) => !arena.knownThrough || arena.knownThrough < monthStart,
  );
  const through = arenas
    .map((arena) => arena.knownThrough)
    .filter(
      (value): value is string =>
        !!value && value >= monthStart && inMonth(value),
    )
    .sort()
    .at(-1);
  const dayItems = byDay.get(selected) ?? [];
  const lateArenas = arenas.filter(
    (arena) =>
      arena.knownThrough &&
      arena.knownThrough >= monthStart &&
      arena.knownThrough < selected &&
      inMonth(selected),
  );

  const dayMotion = useChangeMotion<HTMLHeadingElement>(selected, "receipt");
  return (
    <div className="sched-month">
      <section className="sched-cal">
        <header className="sched-cal__head">
          <h2>
            {MONTHS[month.month - 1]} {month.year}
          </h2>
          <span className="sched-cal__nav">
            <IconButton
              variant="quiet"
              label="Previous month"
              onClick={() => setMonth(month.subtract({ months: 1 }))}
            >
              <ChevronLeft aria-hidden />
            </IconButton>
            <IconButton
              variant="quiet"
              label="Next month"
              onClick={() => setMonth(month.add({ months: 1 }))}
            >
              <ChevronRight aria-hidden />
            </IconButton>
          </span>
        </header>
        <div className="sched-cal__week" aria-hidden>
          {["M", "T", "W", "T", "F", "S", "S"].map((letter, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: seven fixed weekday letters
            <span key={n}>{letter}</span>
          ))}
        </div>
        <div
          key={month.toString()}
          className="sched-cal__grid"
          role="toolbar"
          aria-label={`Days of ${MONTHS[month.month - 1]}`}
          ref={grid}
          onKeyDown={move}
        >
          {cells.map((date, n) =>
            date ? (
              <MonthCell
                key={date.toString()}
                date={date}
                items={byDay.get(date.toString()) ?? []}
                today={date.equals(today)}
                past={Temporal.PlainDate.compare(date, today) < 0}
                selected={date.toString() === selected}
                onPick={() => setPicked(date.toString())}
              />
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: blanks before the first of the month
              <i key={`b${n}`} />
            ),
          )}
        </div>
        {through && !behind.length ? (
          <p className="sched-cal__foot">
            Ice times through {dayWords(Temporal.PlainDate.from(through))}
          </p>
        ) : null}
      </section>
      <section className="sched-daysec">
        <h2 ref={dayMotion} aria-live="polite">
          {dateWords(chosen)}
        </h2>
        {dayItems.length || lateArenas.length ? (
          <ul
            className={`sched-list${dayItems.length + lateArenas.length === 1 ? " sched-list--plain" : ""}`}
          >
            {dayItems.map((item) => (
              <ItemRow
                key={itemKey(item)}
                item={item}
                zone={zone}
                day={false}
              />
            ))}
            {lateArenas.map((arena) => (
              <NotOut key={arena.rinkId} arena={arena} />
            ))}
          </ul>
        ) : (
          <p className="sched-none">Nothing scheduled.</p>
        )}
      </section>
      {behind.length && !loading ? (
        <section className="sched-behind">
          <ul className="sched-list">
            {behind.map((arena) => (
              <NotOut key={arena.rinkId} arena={arena} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/* The agenda: the days that have something, one panel. */

function Agenda({
  groups,
  zone,
  today,
  label,
  more,
}: {
  groups: Map<string, ScheduleItem[]>;
  zone: string;
  today: Temporal.PlainDate;
  label: string;
  more: (() => void) | null;
}) {
  return (
    <ul className="sched-list sched-list--agenda" aria-label={label}>
      {[...groups.entries()].flatMap(([key, list]) => {
        const date = Temporal.PlainDate.from(key);
        return list.map((item, n) => (
          <ItemRow
            key={itemKey(item)}
            item={item}
            zone={zone}
            day={
              n === 0 ? (
                <DayBlock
                  weekday={WEEKDAYS[date.dayOfWeek - 1] ?? ""}
                  date={date.day}
                  today={date.equals(today)}
                />
              ) : null
            }
          />
        ));
      })}
      {more ? (
        <li className="sched-more">
          <Button variant="quiet" onClick={more}>
            Next {WEEK} days
          </Button>
        </li>
      ) : null}
    </ul>
  );
}

/* The page. */

function ScheduleBody({ base }: { base: Read<PlayerSchedule> }) {
  const { guild } = useWorkspace();
  const zone = base.timeZone;
  const [prefs, update] = usePrefs(guild);
  const wide = useWide();
  const [sheet, setSheet] = useState(false);
  const [days, setDays] = useState(WEEK);
  const now = useNow(base.serverClock, 60_000);
  const today = dateIn(now, zone);
  const [shown, setShown] = useState<Temporal.PlainYearMonth | null>(null);
  const month = shown ?? Temporal.PlainYearMonth.from(today);

  const from = Temporal.PlainDate.from(base.from);
  const to = from.add({ days: days - 1 });
  const extended = useQuery({
    ...scheduleQuery(guild, { from: base.from, to: to.toString() }),
    enabled: days > BASE_DAYS,
    placeholderData: keepPreviousData,
  });
  const monthRead = useQuery({
    ...scheduleQuery(guild, {
      from: month.toPlainDate({ day: 1 }).toString(),
      to: month.toPlainDate({ day: month.daysInMonth }).toString(),
    }),
    enabled: prefs.view === "month",
    placeholderData: keepPreviousData,
  });

  const read =
    (prefs.view === "month"
      ? monthRead.data
      : days > BASE_DAYS
        ? extended.data
        : undefined) ?? base;
  const windowStart =
    prefs.view === "month" ? month.toPlainDate({ day: 1 }) : from;
  const windowEnd =
    prefs.view === "month" ? month.toPlainDate({ day: month.daysInMonth }) : to;
  const windowed = useMemo(
    () =>
      read.items.filter((item) => {
        const day = dateIn(item.startsAt, zone);
        return (
          Temporal.PlainDate.compare(day, windowStart) >= 0 &&
          Temporal.PlainDate.compare(day, windowEnd) <= 0
        );
      }),
    [read.items, windowStart, windowEnd, zone],
  );
  const filterable = windowed.length > 0;
  const shownItems = useMemo(
    () => applyFilter(windowed, prefs),
    [windowed, prefs],
  );
  const counts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const item of windowed)
      out[typeOf(item)] = (out[typeOf(item)] ?? 0) + 1;
    return out;
  }, [windowed]);
  const ice = base.iceTimeZone !== null;
  const arenas = read.arenas.length ? read.arenas : base.arenas;
  const regions = (read.arenas.length ? read : base).regions ?? [];
  const visibleArenas = arenas.filter(
    (arena) =>
      !filterable ||
      !prefs.arenas.length ||
      prefs.arenas.includes(arena.rinkId),
  );
  const iceShown =
    ice &&
    (!filterable ||
      !prefs.types.length ||
      prefs.types.some((t) => ICE_TYPES.includes(t)));
  const active = activeCount(prefs);
  const filteredEmpty = filterable && active > 0 && shownItems.length === 0;
  const groups = useMemo(
    () => groupByDay(shownItems, zone),
    [shownItems, zone],
  );

  const currentRead =
    prefs.view === "month" ? monthRead : days > BASE_DAYS ? extended : null;
  const filterProps: FilterProps = {
    prefs,
    counts,
    arenas,
    regions,
    ice,
    change: update,
  };
  const label = `${dayWords(from)} to ${dayWords(to)}`;
  const canMore = days < MOST_DAYS;
  const more = canMore
    ? () => setDays((was) => Math.min(was + WEEK, MOST_DAYS))
    : null;

  return (
    <div className="sched">
      <div className="sched-tools">
        <div className="sched-bar">
          <Segmented label="View" hideLabel fill>
            {(
              [
                ["agenda", "Week"],
                ["month", "Month"],
              ] as const
            ).map(([view, words]) => (
              <Button
                key={view}
                aria-pressed={prefs.view === view}
                onClick={() => update({ view })}
              >
                {words}
              </Button>
            ))}
          </Segmented>
          {!wide && filterable ? (
            <Button
              className="sched-filter"
              variant={active ? "primary" : "secondary"}
              aria-pressed={active > 0}
              aria-haspopup="dialog"
              onClick={() => setSheet(true)}
            >
              <SlidersHorizontal aria-hidden />
              {active ? `Filter · ${active}` : "Filter"}
            </Button>
          ) : null}
        </div>
        {filterable && active > 0 && !wide && !filteredEmpty ? (
          <p className="sched-fline">
            <span>{filterWords(prefs, arenas)}</span>
            <Button variant="quiet" onClick={() => update(clear)}>
              Clear
            </Button>
          </p>
        ) : null}
        {wide && filterable ? (
          <aside className="sched-side" aria-label="Filter">
            <header>
              <h2>Filter</h2>
              {active > 0 && !filteredEmpty ? (
                <Button variant="quiet" onClick={() => update(clear)}>
                  Clear
                </Button>
              ) : null}
            </header>
            <FilterFields {...filterProps} />
          </aside>
        ) : null}
      </div>
      <GameClock value={read.serverClock}>
        <div className="sched-main" aria-busy={currentRead?.isFetching}>
          {prefs.view === "agenda" && groups.size > 0 ? (
            <h2 className="sched-range">{label}</h2>
          ) : null}
          {currentRead?.isError ? (
            <Failure
              error={currentRead.error}
              retry={() => void currentRead.refetch()}
            />
          ) : null}
          {filteredEmpty &&
          !currentRead?.isError &&
          !currentRead?.isPlaceholderData ? (
            <PlayerEmpty
              action={
                <Button onClick={() => update(clear)}>Clear filters</Button>
              }
            >
              Nothing matches the filter.
            </PlayerEmpty>
          ) : null}
          {prefs.view === "month" ? (
            <MonthView
              month={month}
              setMonth={setShown}
              today={today}
              zone={zone}
              items={shownItems}
              arenas={iceShown ? visibleArenas : []}
              loading={monthRead.isPlaceholderData || monthRead.isPending}
            />
          ) : groups.size ? (
            <Agenda
              groups={groups}
              zone={zone}
              today={today}
              label={label}
              more={more}
            />
          ) : !filteredEmpty && !currentRead?.isError ? (
            <PlayerEmpty
              action={
                more ? (
                  <Button onClick={more}>Next {WEEK} days</Button>
                ) : undefined
              }
            >
              Nothing scheduled for {label}.
            </PlayerEmpty>
          ) : null}
        </div>
      </GameClock>
      {sheet && !wide && filterable ? (
        <Sheet
          title="Filter"
          titleContent={
            <span className="sched-sheet-title">
              <span>Filter</span>
              {active ? (
                <Button variant="quiet" onClick={() => update(clear)}>
                  Clear
                </Button>
              ) : null}
            </span>
          }
          footer={
            <Button variant="primary" onClick={() => setSheet(false)}>
              Done
            </Button>
          }
          onClose={() => setSheet(false)}
        >
          <FilterFields {...filterProps} />
        </Sheet>
      ) : null}
    </div>
  );
}

export function SchedulePage() {
  const { guild } = useWorkspace();
  const base = useQuery(scheduleQuery(guild, {}));
  return (
    <PlayerApp title="Schedule">
      {base.isPending ? (
        <div className="sched-loading">
          <PlayerLoading rows={6} hero={false} />
        </div>
      ) : base.isError ? (
        <Failure error={base.error} retry={() => void base.refetch()} />
      ) : (
        <ScheduleBody key={guild} base={base.data} />
      )}
    </PlayerApp>
  );
}

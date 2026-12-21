import { Temporal } from "@js-temporal/polyfill";
import {
  useIsFetching,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  Beer,
  ChevronDown,
  ClipboardList,
  Clock,
  Cookie,
  Disc3,
  Droplet,
  type LucideIcon,
  WashingMachine,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  DUTY_NAMES,
  dropOutOfWords,
  HOLLOW_CHANGE_PASSES,
  LATE_CHOICES,
  lateMinutesWords,
  matchupName,
  NO_SHOW,
  NO_THANKS,
  ON_TIME,
  OPPONENT_FALLBACK,
  passesPerBlade,
  RUNNING_LATE,
  runningLateWords,
  STILL_IN,
  sameDayWords,
  TIME_CHANGED,
  UNOFFICIAL,
} from "../../../src/copy";
import { eventRinkGuide } from "../../../src/core/rink-guides";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { HERO_FROM_HOUR } from "../../../src/player/timing";
import {
  AnswerControl,
  type AnswerOption,
  Crest,
  type CrestTeam,
  DayBlock,
  LineDiagram,
  useChangeMotion,
} from "../../brand";
import { type Hollow, profileQuery } from "../../client";
import { RinkPlace } from "../../rinks/event";
import type { Search } from "../../router";
import {
  type ServerClock,
  serverNowMs,
  useSessionClock,
} from "../../session-clock";
import {
  Badge,
  Button,
  ConfirmDialog,
  clearToasts,
  Empty,
  Form,
  HollowSelect,
  Modal,
  Sheet,
  toast,
} from "../../ui";
import { useCurrentPage } from "../../use-current-page";
import { useTabletUp } from "../../use-tablet-up";
import { scopedSearch, useWorkspace } from "../../workspace";
import { calendarTime } from "../calendar/dates";
import {
  EventOverview,
  eventCountsWords,
  useEventOverview,
} from "../calendar/event-overview";
import { IceRow } from "../calendar/ice-pick";
import { CalendarRow, CalendarTime } from "../calendar/row";
import { useTripCheck } from "../device/trip-check";
import { BlockButton } from "../people-blocks";
import {
  type ActionName,
  type Actions,
  type AnswerStatus,
  gameQuery,
  type IceSession,
  type Outcome,
  type PlayerGameRow,
  type PlayerInvitation,
  type PlayerMe,
  playerKey,
  type SharpeningOffer,
  type StreamItem,
  sharpeningQuery,
  type TeamEvent,
  useAct,
} from "./api";
import { GameDetailsLink, gamePlaceLink, useGameBack } from "./game-link";

/** Retain only the embedded activity context and this club, never another game's filters. */
export const playerSearch = (guild: string) => (current: Search) =>
  scopedSearch(current, guild);

/** Roster identity may be available before the player has access to team games. */
export function profileTeams(me: PlayerMe): PlayerMe["teams"] {
  const memberships = me.registration.memberships;
  const teams = memberships?.length
    ? memberships.map((team) => {
        const row = me.teams.find((row) => row.id === team.id);
        return {
          ...team,
          logo: null,
          role: null,
          ...row,
          numeral: team.numeral || row?.numeral || me.registration.number,
        };
      })
    : me.teams;
  const listed = new Map(teams.map((team) => [team.id, team]));
  for (const request of me.accessAsks) {
    const team = listed.get(request.teamId);
    listed.set(request.teamId, {
      id: request.teamId,
      name: team?.name ?? request.teamName,
      logo: team?.logo ?? request.logo,
      color: team?.color ?? request.color,
      role: team?.role ?? null,
      numeral: team?.numeral ?? "",
    });
  }
  return [...listed.values()];
}

export function roleName(role: PlayerMe["teams"][number]["role"] | undefined) {
  if (role === "captain") return "Captain";
  if (role === "alternate") return "Alternate";
}

export function PlayerEmpty({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="player-empty">
      <Empty action={action}>{children}</Empty>
    </div>
  );
}

/* Time: always the payload's zone, never the browser's. */

const formatters = new Map<string, Intl.DateTimeFormat>();
function parts(
  seconds: number,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
) {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, ...options });
    formatters.set(key, format);
  }
  return format.formatToParts(seconds * 1000);
}
const pick = (
  seconds: number,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
  type: Intl.DateTimeFormatPartTypes,
) =>
  parts(seconds, timeZone, options).find((part) => part.type === type)?.value ??
  "";

/** "10:15 PM". */
export const clock = (seconds: number, timeZone: string) =>
  parts(seconds, timeZone, { hour: "numeric", minute: "2-digit" })
    .map((part) => part.value)
    .join("");
/** "Thu". */
export const weekday = (seconds: number, timeZone: string) =>
  pick(seconds, timeZone, { weekday: "short" }, "weekday");
/** "Thursday". */
export const weekdayLong = (seconds: number, timeZone: string) =>
  pick(seconds, timeZone, { weekday: "long" }, "weekday");
/** 10: the day of the month. */
export const dayNumber = (seconds: number, timeZone: string) =>
  Number(pick(seconds, timeZone, { day: "numeric" }, "day"));
export const monthName = (seconds: number, timeZone: string) =>
  pick(seconds, timeZone, { month: "short" }, "month");
/** "Dec 10". */
export const monthDay = (seconds: number, timeZone: string) =>
  `${monthName(seconds, timeZone)} ${dayNumber(seconds, timeZone)}`;
/** "Thu Dec 10". */
export const dateShort = (seconds: number, timeZone: string) =>
  `${weekday(seconds, timeZone)} ${monthDay(seconds, timeZone)}`;
/** A sortable key for the calendar day in the zone. */
export const dayKey = (seconds: number, timeZone: string) =>
  `${pick(seconds, timeZone, { year: "numeric" }, "year")}-${pick(seconds, timeZone, { month: "2-digit" }, "month")}-${pick(seconds, timeZone, { day: "2-digit" }, "day")}`;
export function previousTime(row: PlayerGameRow, zone = row.timeZone) {
  const before = row.previousStartsAt;
  if (!before) return "";
  const time = clock(before, zone);
  return dayKey(before, zone) === dayKey(row.startsAt, zone)
    ? time
    : `${dateShort(before, zone)} · ${time}`;
}

/** "Today", "Tomorrow", else "Thu Dec 10". */
export function relativeDay(seconds: number, now: number, timeZone: string) {
  const key = dayKey(seconds, timeZone);
  if (key === dayKey(now, timeZone)) return "Today";
  const tomorrow = Temporal.PlainDate.from(dayKey(now, timeZone)).add({
    days: 1,
  });
  if (key === tomorrow.toString()) return "Tomorrow";
  return dateShort(seconds, timeZone);
}
/** The same wall-clock moment `days` calendar days on in the zone, across a clock change. */
export const addDays = (seconds: number, timeZone: string, days: number) =>
  Math.floor(
    Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
      .toZonedDateTimeISO(timeZone)
      .add({ days }).epochMilliseconds / 1000,
  );

export const ordinal = (value: number) => {
  const rest = value % 100;
  if (rest >= 11 && rest <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
};
export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** Each screen keeps the clock sampled with its own read. */
export function useNow(sample: ServerClock | undefined, everyMs = 30_000) {
  return Math.floor(useSessionClock([], undefined, sample, everyMs / 1000));
}

/** "3:45" or "1:05:09" until puck drop. */
export function countdown(seconds: number) {
  const left = Math.max(0, seconds);
  const hours = Math.floor(left / 3600);
  const minutes = Math.floor((left % 3600) / 60);
  const rest = left % 60;
  const two = (value: number) => String(value).padStart(2, "0");
  return hours
    ? `${hours}:${two(minutes)}:${two(rest)}`
    : `${minutes}:${two(rest)}`;
}

/* Words. */

export type { AnswerStatus };
export const ANSWER_WORDS: Record<AnswerStatus, string> = {
  in: "In",
  maybe: "Maybe",
  out: "Out",
};
export const ANSWER_OPTIONS: readonly [
  AnswerOption,
  AnswerOption,
  AnswerOption,
] = [
  { value: "in", label: "In" },
  { value: "maybe", label: "Maybe" },
  { value: "out", label: "Out" },
];

function answerReceipt(
  status: AnswerStatus,
  startsAt: number,
  timeZone: string,
  waitlisted: number | null,
) {
  return waitlisted
    ? `${ordinal(waitlisted)} on the waitlist.`
    : `${ANSWER_WORDS[status]} for ${weekdayLong(startsAt, timeZone)}.`;
}

export const waitlistWords = (row: Pick<PlayerGameRow, "waitlist">) =>
  row.waitlist
    ? `${ordinal(row.waitlist.place)} on the ${row.waitlist.seat} waitlist`
    : null;

/** The answer stays In while this player is waiting for a seat. */
export function WaitlistLine({
  row,
  guide,
}: {
  guide?: boolean;
  row: Pick<PlayerGameRow, "waitlist">;
}) {
  const words = waitlistWords(row);
  const ref = useChangeMotion<HTMLElement>(words ?? undefined, "receipt");
  return words ? (
    <strong
      data-tour={guide ? "player-waiting" : undefined}
      className="player-waitlist"
      ref={ref}
      aria-live="polite"
    >
      {words}
    </strong>
  ) : null;
}

type Duty = keyof typeof DUTY_NAMES;
const DUTY_ICONS: Record<Duty, LucideIcon> = {
  beer: Beer,
  pucks: Disc3,
  water: Droplet,
  snacks: Cookie,
  laundry: WashingMachine,
  scorekeeper: ClipboardList,
};
const knownDuty = (duty: string): duty is Duty =>
  Object.hasOwn(DUTY_NAMES, duty);

export const dutyWords = (duty: string) =>
  `You're on ${(knownDuty(duty) ? DUTY_NAMES[duty] : duty).toLowerCase()}`;

export function DutyIcon({ duty }: { duty: string }) {
  if (!knownDuty(duty)) return null;
  const Icon = DUTY_ICONS[duty];
  return <Icon className="player-duty-icon" size={20} aria-hidden />;
}

/** A clash: the other game I am In for within three hours, and the button that answers Out there. */
export function ClashLine({ row }: { row: PlayerGameRow }) {
  const { busy, write } = useWrite();
  const [asking, setAsking] = useState(false);
  const other = row.clashWith;
  if (!other || row.state !== "scheduled") return null;
  const out = async (confirmed = false) => {
    await write("out-other", "answer", {
      gameId: other.id,
      status: "out",
      ...(confirmed ? { confirmed: true } : {}),
    }).then((outcome) => {
      if (!outcome.ok && outcome.kind === "confirm") setAsking(true);
    });
  };
  return (
    <div className="player-clash">
      <p>{sameDayWords(other.name, clock(other.startsAt, row.timeZone))}</p>
      <Button disabled={busy !== null} onClick={() => void out()}>
        {other.out}
      </Button>
      {asking ? (
        <ConfirmDialog
          title={dropOutOfWords(other.name)}
          confirm="Out"
          tone="danger"
          onClose={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            void out(true);
          }}
        />
      ) : null}
    </div>
  );
}

/** One duty line: its mark beside "You're on beer". */
export function DutyLine({
  duty,
  as: Tag = "p",
  className,
}: {
  duty: string;
  as?: "p" | "span";
  className?: string;
}) {
  return (
    <Tag className={`player-duty-line ${className ?? ""}`.trim()}>
      <DutyIcon duty={duty} />
      {dutyWords(duty)}
    </Tag>
  );
}

/** An assigned player can pass the same duty on Home or Game details. */
export function PlayerDuties({
  row,
  assignments,
  heading = "Duties",
  summary,
}: {
  row: PlayerGameRow;
  assignments: readonly {
    duty: string;
    mayPass: boolean;
    holder?: string | null;
    mine?: boolean;
  }[];
  heading?: string;
  summary?: string | null;
}) {
  const { busy, write } = useWrite();
  const started = useGameStarted(row);
  if (row.guest || !(assignments.length || summary)) return null;
  return (
    <section className="player-duties">
      <header>
        <h2>{heading}</h2>
        {summary && <span className="player-note">{summary}</span>}
      </header>
      {assignments.map(({ duty, mayPass, holder, mine }) => {
        const label = knownDuty(duty) ? DUTY_NAMES[duty] : duty;
        return (
          <div className="pgame-duty" key={duty}>
            {mine === false ? (
              <>
                <span>{label}</span>
                <span className="player-note">{holder || "Unassigned"}</span>
              </>
            ) : (
              <DutyLine duty={duty} as="span" />
            )}
            {mine !== false &&
              mayPass &&
              row.state === "scheduled" &&
              !started && (
                <Button
                  aria-label={
                    assignments.length > 1 ? `Can't do it, ${label}` : undefined
                  }
                  disabled={busy !== null}
                  onClick={async () => {
                    const outcome = await write(duty, "cant-do-it", {
                      gameId: row.id,
                      duty,
                    });
                    if (outcome.ok) outcome.notify(`${label} passed.`);
                  }}
                >
                  Can't do it
                </Button>
              )}
          </div>
        );
      })}
    </section>
  );
}

/* Teams. */

export const ownTeam = (row: PlayerGameRow): CrestTeam => ({
  name: row.teamName,
  logoUrl: row.teamLogo ?? null,
  colour: row.teamColor ?? null,
});
export const opponentTeam = (row: PlayerGameRow): CrestTeam => ({
  name: row.opponent || OPPONENT_FALLBACK,
  logoUrl: row.opponentTeamLogo ?? row.opponentLogo,
  colour: row.opponentColor ?? null,
});

/** My own line in a final game in words: "1 goal, 2 assists", "No points", "Shutout, 24 saves". */
export function myLineWords(line: PlayerGameRow["myLine"] | undefined) {
  if (!line) return null;
  if (line.goalie) {
    const saves = plural(line.saves, "save");
    return line.goalsAgainst === 0 && line.saves > 0
      ? `Shutout, ${saves}`
      : saves;
  }
  const parts = [
    line.goals > 0 ? plural(line.goals, "goal") : null,
    line.assists > 0 ? plural(line.assists, "assist") : null,
  ].filter((part) => part !== null);
  return parts.length ? parts.join(", ") : "No points";
}

/* A write keeps its control busy and refreshes this server’s Player views. */

export const answerScope = (guild: string, gameId: string) =>
  JSON.stringify(["player", guild, "answer", gameId]);

export const reservationScope = (guild: string, sessionId: string) =>
  JSON.stringify(["player", guild, "reserve", sessionId]);

// The control key tracks a pending click. The feedback belongs to the
// underlying decision, even if the retry uses a different button or view.
function feedbackScope(
  guild: string,
  key: string,
  action: ActionName,
  body: Actions[ActionName]["body"],
) {
  const scope = (...parts: string[]) =>
    JSON.stringify(["player", guild, ...parts]);
  if ("gameId" in body) {
    if (action === "answer" || action === "still-in")
      return answerScope(guild, body.gameId);
    if ("duty" in body) return scope(action, body.gameId, body.duty);
    return scope(action === "on-time" ? "running-late" : action, body.gameId);
  }
  if ("sessionId" in body)
    return action === "offer-decline"
      ? scope(action, body.sessionId)
      : reservationScope(guild, body.sessionId);
  if ("eventId" in body) return scope(action, body.eventId);
  if ("rinkId" in body)
    return scope(action, body.kind, body.rinkId, body.monday, body.key);
  if ("askId" in body) return scope(action, body.askId);
  if ("target" in body) return scope("claim", body.target);
  return scope(action, key);
}

type Notify = (message: string, tone?: "neutral" | "success" | "error") => void;

/** Private receipts belong to the subject and grant that opened the form. */
export function useProfileWrite() {
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return useWrite(active);
}

export function useWrite(active?: RefObject<boolean>) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const act = useAct(guild);
  // Every write in flight, by key: two at once never clear each other.
  const [flying, setFlying] = useState<string[]>([]);
  const reload = useCallback(
    () => queryClient.invalidateQueries({ queryKey: playerKey(guild) }),
    [guild, queryClient],
  );
  const write = useCallback(
    async <A extends ActionName>(
      key: string,
      action: A,
      body: Actions[A]["body"],
      options: {
        saysChanged?: boolean;
        waitForRead?: boolean;
        inlineFailure?: boolean;
        recheck?: boolean;
      } = {},
    ): Promise<Outcome<Actions[A]["result"]> & { notify: Notify }> => {
      const scope = feedbackScope(guild, key, action, body);
      const notify: Notify = (message, tone) => {
        if (active?.current !== false) toast(message, tone, scope);
      };
      setFlying((was) => [...was, key]);
      try {
        const outcome = await act(key, action, body, scope);
        if (outcome.ok) {
          if (action === "reserve" || action === "cancel-reservation")
            void queryClient.invalidateQueries({
              queryKey: profileQuery(guild).queryKey,
            });
          if (options.waitForRead) await reload();
          else void reload();
        } else if (outcome.kind === "changed") {
          // Somebody moved the answers: show what they are now. A caller that names the change says it itself.
          if (options.saysChanged) await reload();
          else {
            notify(outcome.message, "neutral");
            void reload();
          }
        } else if (outcome.kind === "failed") {
          if (options.recheck && outcome.status && outcome.status < 500)
            await reload();
          if (!options.inlineFailure) notify(outcome.message, "error");
        }
        return { ...outcome, notify };
      } finally {
        setFlying((was) => {
          const at = was.indexOf(key);
          return at < 0 ? was : was.filter((_, index) => index !== at);
        });
      }
    },
    [guild, reload, act, queryClient, active],
  );
  const isBusy = useCallback((key: string) => flying.includes(key), [flying]);
  // `busy` is the latest write still in flight, or null.
  return { busy: flying.at(-1) ?? null, isBusy, write, reload };
}

/** Answering one game: the server's answer is what shows, a lineup drop-out asks first, and the version rides along. */
export function useAnswerer(
  row: PlayerGameRow,
  feedback: "inline" | "toast" = "toast",
  savedAnswer?: () => void,
) {
  const { busy, isBusy, write } = useWrite();
  const trip = useTripCheck(row);
  const { guild } = useWorkspace();
  const fetching = useIsFetching({ queryKey: playerKey(guild) });
  const [changed, setChanged] = useState(false);
  const [saved, setSaved] = useState<{
    answer: NonNullable<Actions["answer"]["result"]["answer"]>;
    previous: number | null;
    startsAt: number;
    showReceipt: boolean;
  } | null>(null);
  // Match the shared success toast lifetime without losing the saved version
  // when a fresh read has not arrived yet.
  useEffect(() => {
    if (!saved?.showReceipt) return;
    const timer = setTimeout(() => {
      setSaved((latest) =>
        latest === saved ? { ...latest, showReceipt: false } : latest,
      );
    }, 5000);
    return () => clearTimeout(timer);
  }, [saved]);
  const version = row.mine?.version ?? null;
  const current =
    saved?.answer.gameId === row.id &&
    saved.startsAt === row.startsAt &&
    !row.reconfirm
      ? saved
      : null;
  // Bridge the save and the read. As soon as the answer or waitlist moves,
  // only the new value belongs on the screen.
  const ahead =
    current &&
    version === current.previous &&
    current.answer.version > (version ?? -1)
      ? current.answer
      : null;
  const answerNow = ahead ?? row.mine;
  const receipt =
    current?.showReceipt &&
    (ahead ||
      (current.answer.version === version &&
        current.answer.status === row.mine?.status &&
        current.answer.waitlisted === (row.waitlist?.place ?? null))) &&
    !row.waitlist
      ? answerReceipt(
          current.answer.status,
          row.startsAt,
          row.timeZone,
          current.answer.waitlisted,
        )
      : null;
  const seen: {
    gameId: string;
    expectedVersion: number | null;
    expectedStartsAt: number;
    expectedFixture?: string;
  } = {
    gameId: row.id,
    expectedVersion: answerNow?.version ?? null,
    expectedStartsAt: row.startsAt,
  };
  const [asking, setAsking] = useState<
    (typeof seen & { status: AnswerStatus }) | null
  >(null);

  useEffect(() => {
    if (!changed || fetching > 0) return;
    setChanged(false);
    const status = row.mine?.status;
    toast(
      row.reconfirm
        ? `Time changed. ${dateShort(row.startsAt, row.timeZone)} · ${clock(row.startsAt, row.timeZone)}.`
        : status
          ? `Answers changed. You're ${ANSWER_WORDS[status]} now.`
          : "Answers changed. You have no answer now.",
      "neutral",
      answerScope(guild, row.id),
    );
  }, [
    guild,
    row.id,
    changed,
    fetching,
    row.mine?.status,
    row.reconfirm,
    row.startsAt,
    row.timeZone,
  ]);

  const respond = async (
    choice: typeof seen & { status: AnswerStatus },
    confirmed = false,
    keep = false,
  ) => {
    const options = { saysChanged: !row.reconfirm };
    const outcome = keep
      ? await write(
          "still-in",
          "still-in",
          {
            ...seen,
            ...(choice.expectedFixture && {
              expectedFixture: choice.expectedFixture,
            }),
          },
          options,
        )
      : await write(
          choice.status,
          "answer",
          { ...choice, ...(confirmed ? { confirmed: true } : {}) },
          options,
        );
    if (outcome.ok) {
      const reply = outcome.data.answer;
      if (!reply) return;
      setSaved({
        answer: reply,
        previous: choice.expectedVersion,
        startsAt: choice.expectedStartsAt,
        showReceipt: feedback === "inline",
      });
      savedAnswer?.();
      if (feedback === "toast")
        outcome.notify(
          answerReceipt(
            reply.status,
            choice.expectedStartsAt,
            row.timeZone,
            reply.waitlisted,
          ),
        );
    } else if (outcome.kind === "confirm") setAsking(choice);
    else if (outcome.kind === "changed" && options.saysChanged) {
      setSaved(null);
      setChanged(true);
    }
  };
  const review = (
    status: AnswerStatus,
    keep = false,
    expectedFixture?: string,
  ) => {
    const send = (checked?: string) =>
      respond(
        {
          ...seen,
          status,
          ...((expectedFixture || checked) && {
            expectedFixture: expectedFixture ?? checked,
          }),
        },
        false,
        keep,
      );
    return status === "in" ? trip.check(send) : send();
  };
  const answer = (status: AnswerStatus) => review(status);
  const stillIn = () =>
    review(row.mine?.status === "maybe" ? "maybe" : "in", true);
  const runningLate = async (minutes?: number) => {
    const outcome = await write("running-late", "running-late", {
      ...seen,
      ...(minutes === undefined ? {} : { minutes }),
    });
    if (outcome.ok) outcome.notify(`${runningLateWords(minutes ?? null)}.`);
    return outcome.ok;
  };
  const onTime = async () => {
    const outcome = await write("running-late", "on-time", seen);
    if (outcome.ok) outcome.notify(`${ON_TIME}.`);
    return outcome.ok;
  };
  const dialog = asking ? (
    <ConfirmDialog
      title="Drop out of the lineup?"
      confirm={ANSWER_WORDS[asking.status]}
      tone="danger"
      onClose={() => setAsking(null)}
      onConfirm={() => {
        setAsking(null);
        void respond(asking, true);
      }}
    />
  ) : (
    trip.dialog
  );
  return {
    value: answerNow?.status ?? null,
    busy: trip.checking ? "in" : busy,
    isBusy,
    receipt,
    answer,
    fromAlert: (status: AnswerStatus, expectedFixture: string) =>
      review(
        status,
        row.reconfirm && row.mine?.status === status && status !== "out",
        expectedFixture,
      ),
    stillIn,
    runningLate,
    onTime,
    dialog,
  };
}

/** Running late: one button that says how late once set; it opens the choices, and On time takes it back. */
export function LateControl({
  row,
  busy,
  runningLate,
  onTime,
}: {
  row: PlayerGameRow;
  busy: boolean;
  runningLate: (minutes?: number) => Promise<boolean>;
  onTime: () => Promise<boolean>;
}) {
  const [choosing, setChoosing] = useState(false);
  const minutes = row.mine?.runningLate?.minutes ?? null;
  const set = row.mine?.runningLate != null;
  return (
    <>
      <Button
        className="player-late"
        data-tour="player-late"
        variant="secondary"
        data-late={set || undefined}
        disabled={busy}
        aria-haspopup="dialog"
        onClick={() => setChoosing(true)}
      >
        <Clock size={19} aria-hidden />
        <span
          className="player-late__label"
          data-longest={runningLateWords(LATE_CHOICES.at(-1))}
        >
          <span>{set ? runningLateWords(minutes) : RUNNING_LATE}</span>
        </span>
      </Button>
      {choosing ? (
        <Sheet
          title={RUNNING_LATE}
          busy={busy}
          onClose={() => setChoosing(false)}
        >
          <fieldset className="player-late__choices">
            <legend className="sr-only">How late</legend>
            {LATE_CHOICES.map((choice) => (
              <Button
                key={choice}
                variant={set && minutes === choice ? "primary" : "secondary"}
                aria-label={lateMinutesWords(choice)}
                aria-pressed={set && minutes === choice}
                disabled={busy}
                onClick={async () => {
                  if (await runningLate(choice)) setChoosing(false);
                }}
              >
                {choice === 30 ? "30+" : choice} min
              </Button>
            ))}
            {set && (
              <Button
                variant="ink"
                disabled={busy}
                onClick={async () => {
                  if (await onTime()) setChoosing(false);
                }}
              >
                {ON_TIME}
              </Button>
            )}
          </fieldset>
        </Sheet>
      ) : null}
    </>
  );
}

/** Keep the selected radio focused through a save. Native disabled fieldsets
 * discard focus on the first arrow press. */
export function GameAnswer({
  guide,
  label = "Your answer",
  value,
  busy,
  answer,
}: Pick<ReturnType<typeof useAnswerer>, "value" | "busy" | "answer"> & {
  label?: string;
  guide?: "open" | "full";
}) {
  const pending = busy !== null;
  return (
    <fieldset
      className="player-answer"
      data-tour-control={
        guide === "open"
          ? "label:has(input[value=maybe])"
          : guide === "full"
            ? "label:has(input[value=in])"
            : undefined
      }
      data-tour={
        guide === "open"
          ? "player-answer"
          : guide === "full"
            ? "player-full"
            : undefined
      }
      aria-disabled={pending}
      aria-busy={pending}
      onClickCapture={(event) => {
        if (pending) event.preventDefault();
      }}
      onKeyDownCapture={(event) => {
        if (pending && (event.key.startsWith("Arrow") || event.key === " "))
          event.preventDefault();
      }}
    >
      <AnswerControl
        label={label}
        options={ANSWER_OPTIONS}
        value={value}
        pending={busy}
        onChange={(next) => {
          if (!pending) void answer(next as AnswerStatus);
        }}
      />
    </fieldset>
  );
}

/** The In / Maybe / Out control for a game; only the control in flight is disabled. */
export function AnswerBlock({
  row,
  label = "Your answer",
}: {
  row: PlayerGameRow;
  label?: string;
}) {
  const { value, busy, answer, dialog } = useAnswerer(row);
  if (useGameStarted(row)) return null;
  return (
    <>
      <GameAnswer label={label} value={value} busy={busy} answer={answer} />
      {dialog}
    </>
  );
}

/** Keep the confirmed version between the write and the following read. */
export function useEventAnswerer(event: TeamEvent, saved?: () => void) {
  const { isBusy, write, reload } = useWrite();
  const key = `event-${event.id}`;
  const [latest, setLatest] = useState<Actions["event-answer"]["result"]>();
  const ahead =
    !event.cancelled &&
    latest?.answer.eventId === event.id &&
    latest.answer.version > (event.myAnswerVersion ?? -1)
      ? latest
      : undefined;
  const answer = async (status: AnswerStatus) => {
    const outcome = await write(
      key,
      "event-answer",
      {
        eventId: event.id,
        answer: status,
        expectedVersion: ahead?.answer.version ?? event.myAnswerVersion,
      },
      { waitForRead: true },
    );
    if (!outcome.ok) {
      if (outcome.kind === "changed") setLatest(undefined);
      // A closed event or lost membership can invalidate the entire page.
      // A transport error keeps the same reply available for an exact retry.
      if (
        outcome.kind === "failed" &&
        outcome.status &&
        [400, 401, 403, 404].includes(outcome.status)
      )
        void reload();
      return;
    }
    setLatest(outcome.data);
    outcome.notify(
      `${ANSWER_WORDS[outcome.data.answer.status]} for ${event.title}${event.teamName ? ` · ${event.teamName}` : ""}.`,
    );
    saved?.();
  };
  return {
    value: ahead?.answer.status ?? event.myAnswer,
    counts: ahead?.counts ?? event.counts,
    busy: isBusy(key),
    answer,
  };
}

export function ReplyButton({
  text,
  label,
  late,
  open,
}: {
  text: string;
  label: string;
  late?: boolean;
  open: () => void;
}) {
  return (
    <Button
      aria-haspopup="dialog"
      aria-label={`${text}, ${label}`}
      variant="secondary"
      data-reply={text === "Reply" || undefined}
      data-late={late || undefined}
      onClick={open}
    >
      {text}
      {text !== "Reply" && !late && <ChevronDown size={14} aria-hidden />}
    </Button>
  );
}

/** A button group allows keyboard readers to inspect every option before
 * committing. An arrow key on a radio must never submit and close the sheet. */
export function ReplyChoices({
  value,
  busy,
  answer,
  reconfirm,
}: {
  value: AnswerStatus | null;
  busy: boolean;
  answer: (status: AnswerStatus) => void;
  reconfirm?: boolean;
}) {
  return (
    <fieldset className="player-pair">
      <legend className="sr-only">Your answer</legend>
      {(["in", "maybe", "out"] as const).map((status) => {
        const keep = reconfirm && value === status && status !== "out";
        return (
          <Button
            key={status}
            disabled={busy}
            aria-pressed={reconfirm ? undefined : value === status}
            data-choice={value === status ? status : undefined}
            variant={value === status ? "primary" : "secondary"}
            onClick={() => answer(status)}
          >
            {keep
              ? status === "in"
                ? STILL_IN
                : "Still maybe"
              : ANSWER_WORDS[status]}
          </Button>
        );
      })}
    </fieldset>
  );
}

export function TeamEventRow({
  event,
  timeZone,
  now,
  origin,
}: {
  event: TeamEvent;
  timeZone: string;
  now?: number;
  origin?: "home" | "schedule";
}) {
  const detail = useEventOverview(event.id);
  // The game's own list already belongs to that game. Do not claim an
  // event URL for a repeated row on the game page.
  const [local, setLocal] = useState(false);
  const show = origin ? detail.open : () => setLocal(true);
  const dismiss = origin ? detail.close : () => setLocal(false);
  const { value, busy, answer, counts } = useEventAnswerer(event, dismiss);
  const words = eventCountsWords(counts);
  const motion = useChangeMotion<HTMLSpanElement>(words || undefined, "count");
  const zone = event.timeZone ?? timeZone;
  const tick = useSessionClock([event], zone, useContext(GameClock));
  const date = dateShort(event.startsAt, zone);
  const team = event.teamName;
  const subject = [event.title, team, date].filter(Boolean).join(", ");
  const game = event.game?.id === event.gameId ? event.game : null;
  const canReply = event.canAnswer && !event.cancelled && tick < event.endsAt;
  const open = origin ? detail.selected : local && canReply;
  // Extending an event after it closed must not bring back a dismissed sheet.
  useEffect(() => {
    if (!canReply) setLocal(false);
  }, [canReply]);
  const clock = {
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    timeZone: zone,
  };
  return (
    <CalendarRow
      {...clock}
      now={now}
      title={event.title}
      team={team}
      link={origin ? detail.title : undefined}
      place={event.place}
      placeAction={
        event.place &&
        eventRinkGuide(event.place) && (
          <RinkPlace rink={event.place}>{event.place}</RinkPlace>
        )
      }
      action={
        canReply ? (
          <ReplyButton
            text={value ? ANSWER_WORDS[value] : "Reply"}
            label={subject}
            open={show}
          />
        ) : null
      }
    >
      {event.cancelled && (
        <span>
          <Badge>Cancelled</Badge>
        </span>
      )}
      {!event.cancelled && tick >= event.endsAt && <span>Ended</span>}
      {event.note && <span>{event.note}</span>}
      {game && origin && (
        <GameDetailsLink
          origin={origin}
          gameId={game.id}
          className="calendar-related"
        >
          {game.kind === "practice"
            ? "Practice"
            : game.opponent || OPPONENT_FALLBACK}
          {` · ${dateShort(game.startsAt, game.timeZone)}`}
          {game.status === "cancelled"
            ? " · Cancelled"
            : game.status === "postponed"
              ? " · Postponed"
              : game.startsAt !== game.linkedStartsAt
                ? " · Time changed"
                : null}
        </GameDetailsLink>
      )}
      {words && <span ref={motion}>{words}</span>}
      {open && (
        <EventOverview
          event={{ ...event, counts }}
          team={team}
          zone={zone}
          now={tick}
          busy={busy}
          close={dismiss}
          answer={!canReply && value ? ANSWER_WORDS[value] : undefined}
          footer={
            canReply && (
              <ReplyChoices value={value} busy={busy} answer={answer} />
            )
          }
          link={
            game && origin
              ? (contents) => (
                  <GameDetailsLink
                    origin={origin}
                    gameId={game.id}
                    className="calendar-next"
                  >
                    {contents}
                  </GameDetailsLink>
                )
              : undefined
          }
        />
      )}
    </CalendarRow>
  );
}

/* Badges: exceptions and outcomes only. */

export const TimeChangedBadge = () => (
  <Badge fill="warning">{TIME_CHANGED}</Badge>
);
export const NoShowBadge = () => (
  <Badge tone="error" fill="danger">
    {NO_SHOW}
  </Badge>
);

export type GameStatus = "cancelled" | "postponed" | "no-show" | "time-changed";

/** The one status a game row carries, or null for a default state: every surface reads it from here. */
export function gameStatus(
  row: Pick<PlayerGameRow, "state" | "mark" | "reconfirm">,
): GameStatus | null {
  if (row.state === "cancelled") return "cancelled";
  if (row.state === "postponed") return "postponed";
  if (row.state === "final" && row.mark) return "no-show";
  if (row.reconfirm) return "time-changed";
  return null;
}

/** The badge for `gameStatus`; nothing for a default state. */
export function GameStatusBadge({
  row,
}: {
  row: Pick<PlayerGameRow, "state" | "mark" | "reconfirm">;
}) {
  switch (gameStatus(row)) {
    case "cancelled":
      return <Badge>Cancelled</Badge>;
    case "postponed":
      return <Badge>Postponed</Badge>;
    case "no-show":
      return <NoShowBadge />;
    case "time-changed":
      return <TimeChangedBadge />;
    default:
      return null;
  }
}

/* Rows. */

/** The one rule for the action stripe: this game waits on my answer (unanswered, or a changed time awaiting Still in or Out), or this event can be answered and I have not. */
export function needsAnswer(
  row:
    | Pick<PlayerGameRow, "state" | "mine" | "reconfirm" | "guest">
    | Pick<TeamEvent, "canAnswer" | "myAnswer">,
): boolean {
  if ("canAnswer" in row) return row.canAnswer && row.myAnswer === null;
  return (
    row.state === "scheduled" &&
    (row.guest ? row.guest.state === "asked" : !row.mine || row.reconfirm)
  );
}

export function Row({
  day,
  leading,
  rail,
  muted,
  children,
  action,
  className = "",
}: {
  day?: { startsAt: number; timeZone: string; now?: number } | null;
  leading?: ReactNode;
  rail?: boolean;
  muted?: boolean;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <li
      className={`player-row${rail ? " player-row--rail" : ""}${muted ? " player-row--muted" : ""}${action ? "" : " player-row--stack"} ${className}`}
    >
      {day ? (
        <DayBlock
          weekday={weekday(day.startsAt, day.timeZone)}
          date={dayNumber(day.startsAt, day.timeZone)}
          today={
            day.now !== undefined &&
            dayKey(day.startsAt, day.timeZone) === dayKey(day.now, day.timeZone)
          }
        />
      ) : (
        (leading ?? <span />)
      )}
      <div className="player-row__body">{children}</div>
      {action ? <div className="player-row__action">{action}</div> : null}
    </li>
  );
}

/** "[R] Red Team vs Ice Hogs [H]"; it opens the game. */
export function TeamsLine({
  row,
  origin = "schedule",
}: {
  row: PlayerGameRow;
  origin?: "schedule" | "home";
}) {
  return (
    <GameDetailsLink className="player-teams" origin={origin} gameId={row.id}>
      <b>{matchupName(row.teamName, row)}</b>
    </GameDetailsLink>
  );
}

/** One fact in a row's line; an icon only where a caller asks for one. */
export function Fact({
  icon: Icon,
  children,
}: {
  icon?: typeof Clock;
  children: ReactNode;
}) {
  return (
    <span className="player-fact">
      {Icon ? <Icon aria-hidden /> : null}
      {children}
    </span>
  );
}

/** Time, with the old time struck through while a move is recent, and the place. */
export function GameFacts({
  row,
  place = true,
}: {
  row: PlayerGameRow;
  place?: boolean;
}) {
  return (
    <p className="player-facts">
      <Fact>{dateShort(row.startsAt, row.timeZone)}</Fact>
      <Fact>
        <b>{clock(row.startsAt, row.timeZone)}</b>
        {row.previousStartsAt ? (
          <s className="player-was">was {previousTime(row)}</s>
        ) : null}
      </Fact>
      {place && row.place ? (
        <Fact>{gamePlaceLink(row, "home") ?? row.place}</Fact>
      ) : null}
    </p>
  );
}

/** A Maybe remains a Maybe when confirmed, just as on the reminder. */
export function Reconfirm({
  row,
  guide,
}: {
  row: PlayerGameRow;
  guide?: boolean;
}) {
  const { busy, stillIn, answer, dialog } = useAnswerer(row);
  const previous = row.mine?.status;
  if (useGameStarted(row) || row.state !== "scheduled") return null;
  return (
    <div
      className="player-pair"
      data-tour-control={guide ? "button" : undefined}
      data-tour={guide ? "player-reconfirm" : undefined}
    >
      <Button
        disabled={busy !== null}
        onClick={() => void (previous === "in" ? stillIn() : answer("in"))}
      >
        {previous === "in" ? STILL_IN : "In"}
      </Button>
      <Button
        disabled={busy !== null}
        onClick={() =>
          void (previous === "maybe" ? stillIn() : answer("maybe"))
        }
      >
        {previous === "maybe" ? "Still maybe" : "Maybe"}
      </Button>
      <Button disabled={busy !== null} onClick={() => void answer("out")}>
        {previous === "out" ? "Still out" : "Out"}
      </Button>
      {dialog}
    </div>
  );
}

/** My answer as one light button that opens the three-way control. */
export function AnswerChip({ row }: { row: PlayerGameRow }) {
  const { value, busy, answer, dialog } = useAnswerer(row);
  const [open, setOpen] = useState(false);
  const choices = useRef<HTMLFieldSetElement>(null);
  const started = useGameStarted(row);
  useEffect(() => {
    if (open) choices.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  if (started) return null;
  return (
    <>
      <Button
        className="player-chip"
        variant={value === "in" ? "primary" : "secondary"}
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        disabled={busy !== null}
      >
        {value ? ANSWER_WORDS[value] : "Answer"}
      </Button>
      {open ? (
        <fieldset
          ref={choices}
          className="player-answer player-answer--open"
          disabled={busy !== null}
        >
          <AnswerControl
            label="Your answer"
            options={ANSWER_OPTIONS}
            value={value}
            onChange={(next) => {
              setOpen(false);
              void answer(next as AnswerStatus);
            }}
          />
        </fieldset>
      ) : null}
      {dialog}
    </>
  );
}

/** The matchup, day and place lead to the game. The answer remains a separate target. */
function GameStreamRow({ row }: { row: PlayerGameRow }) {
  const unanswered = !row.guest && !row.mine && row.state === "scheduled";
  const reconfirm = row.reconfirm;
  return (
    <Row
      leading={
        <Crest
          team={row.kind === "practice" ? ownTeam(row) : opponentTeam(row)}
          size={32}
          decorative
        />
      }
      rail={needsAnswer(row)}
      action={
        !row.guest && !unanswered && !reconfirm && row.state === "scheduled" ? (
          <AnswerChip row={row} />
        ) : undefined
      }
    >
      <GameStatusBadge row={row} />
      <WaitlistLine row={row} />
      <GameDetailsLink className="player-fixture" origin="home" gameId={row.id}>
        <b>{matchupName(row.teamName, row)}</b>
      </GameDetailsLink>
      <GameFacts row={row} />
      {row.duties.map((duty) => (
        <DutyLine className="player-row__note" duty={duty} key={duty} />
      ))}
      {row.guest ? (
        <GuestGame row={row} />
      ) : reconfirm ? (
        <Reconfirm row={row} />
      ) : null}
      {unanswered && !reconfirm ? <AnswerBlock row={row} /> : null}
    </Row>
  );
}

/** The instant the server read this screen, shared by its time-sensitive controls. */
export const GameClock = createContext<ServerClock | undefined>(undefined);

/** Refresh on the game's local morning and remove actions at puck drop even
 * while a fresh read is in flight. Use the server clock, including on return. */
export function useGameStarted(row: PlayerGameRow, watchMorning = false) {
  const { guild } = useWorkspace();
  const client = useQueryClient();
  const sample = useContext(GameClock);
  const [ended, setEnded] = useState<number | null>(null);
  const { startsAt, timeZone, state } = row;
  useEffect(() => {
    if (state !== "scheduled") return;
    const at = () => serverNowMs(sample);
    if (ended === startsAt) {
      if (at() >= startsAt * 1000) return;
      // The device clock changed before a fresh read confirmed time remains.
      setEnded(null);
    }
    const morning = watchMorning
      ? Temporal.Instant.fromEpochMilliseconds(startsAt * 1000)
          .toZonedDateTimeISO(timeZone)
          .with({ hour: HERO_FROM_HOUR, minute: 0, second: 0 })
          .epochMilliseconds
      : 0;
    let next =
      morning > at() && morning < startsAt * 1000 ? morning : startsAt * 1000;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      if (at() >= next) {
        const started = at() >= startsAt * 1000;
        if (started) setEnded(startsAt);
        void client.invalidateQueries({ queryKey: playerKey(guild) });
        if (started) return;
        next = startsAt * 1000;
      }
      timer = setTimeout(
        check,
        Math.min(2_000_000_000, Math.max(0, next - at())),
      );
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [client, guild, startsAt, timeZone, state, sample, watchMorning, ended]);
  return state === "started" || ended === startsAt;
}

const subSeat = ({
  seat,
  position,
}: Pick<PlayerInvitation, "seat" | "position">) => {
  if (seat === "goalie") return "Goalie";
  if (position === "C") return "Center";
  if (position === "W") return "Wing";
  if (position === "D") return "Defense";
  return position || "Skater";
};

export function GuestGame({ row }: { row: PlayerGameRow }) {
  const guest = row.guest;
  if (!guest) return null;
  if (guest.state === "asked") return <SubReply row={row} ask={guest} />;
  if (guest.state === "closed")
    return <p className="player-note">Invitation closed.</p>;
  return (
    <p className="player-guest" role="status">
      <b>Subbing</b> · {row.spot ?? subSeat(guest)}
    </p>
  );
}

/** Both buttons decide one invitation, even if the player opens another screen
 * while a reply is in flight. Only the returned decision says who won the seat. */
export function SubReply({
  row,
  ask,
  showGame = false,
}: {
  row: PlayerGameRow;
  ask: PlayerInvitation;
  showGame?: boolean;
}) {
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const back = useGameBack();
  const isCurrent = useCurrentPage();
  const client = useQueryClient();
  const act = useAct(guild);
  const mutationKey = [...playerKey(guild), "sub-reply", ask.askId];
  const busy = useIsMutating({ mutationKey }) > 0;
  const sample = useContext(GameClock);
  const now = useNow(sample, 1000);
  const refresh = useCallback(
    () => client.invalidateQueries({ queryKey: playerKey(guild) }),
    [client, guild],
  );
  const passed = now >= ask.until;
  const deadlineMotion = useChangeMotion<HTMLSpanElement>(ask.until, "count");
  useEffect(() => {
    if (passed) void refresh();
  }, [passed, refresh]);
  const decision = useMutation({
    mutationKey,
    retry: false,
    mutationFn: async (reply: "accept" | "decline") => {
      const body = { askId: ask.askId, reply };
      const scope = feedbackScope(guild, ask.askId, "sub-reply", body);
      const outcome = await act(ask.askId, "sub-reply", body, scope);
      if (!outcome.ok) {
        toast(outcome.message, "error", scope);
        return;
      }
      const { state } = outcome.data;
      const day = weekdayLong(row.startsAt, row.timeZone);
      const words = {
        subbing: `Subbing ${day}.`,
        passed: `Passed on ${day}.`,
        taken: "Spot already filled.",
        closed: "Invitation closed.",
      };
      toast(
        words[state],
        state === "subbing" || state === "passed" ? "success" : "neutral",
        scope,
      );
      // A declined or lost invitation no longer grants access. Leave the detail
      // before invalidating it, and don't move someone who already navigated away.
      if (state === "passed" || state === "taken") {
        const queryKey = gameQuery(guild, row.id).queryKey;
        const detail = client.getQueryCache().find({ queryKey });
        if (detail?.isActive() && isCurrent())
          await navigate({
            to: back.to,
            params: back.params,
            search: back.search,
            replace: true,
          });
        // Clear a departing page without re-reading the revoked game. Removing
        // a subscribed query leaves the old invitation active or recreates it.
        if (detail?.isActive()) {
          detail.reset();
          await client.invalidateQueries({
            queryKey: playerKey(guild),
            predicate: (query) => query !== detail,
          });
          return;
        }
        client.removeQueries({ queryKey, exact: true });
      }
      await refresh();
    },
  });
  const respond = (reply: "accept" | "decline") => {
    if (!passed && !client.isMutating({ mutationKey })) decision.mutate(reply);
  };
  if (passed)
    return (
      <p className="player-note">
        {now >= ask.closesAt ? "Invitation closed." : "Your turn ended."}
      </p>
    );
  const position =
    ask.seat === "goalie"
      ? "G"
      : ask.position === "C" || ask.position === "D" || ask.position === "W"
        ? ask.position
        : null;
  const turn = ask.until < ask.closesAt;
  const until = calendarTime({ startsAt: ask.until, timeZone: row.timeZone });
  const showDay =
    !turn ||
    !!until.visitor ||
    dayKey(ask.until, row.timeZone) !== dayKey(now, row.timeZone);
  const game =
    showGame &&
    calendarTime({ startsAt: row.startsAt, timeZone: row.timeZone });
  const venue = game && gamePlaceLink(row, "home");
  return (
    <div className="player-ask">
      <div className="player-ask__heading">
        <h2>Can you sub?</h2>
        <span
          ref={deadlineMotion}
          data-tour={
            showGame ? undefined : turn ? "player-turn" : "player-deadline"
          }
        >
          {turn ? "Your turn until" : "Answer by"}{" "}
          {showDay && `${weekday(ask.until, row.timeZone)} `}
          {until.local}
          {until.visitor && (
            <span className="calendar-visitor">{until.visitor}</span>
          )}
        </span>
      </div>
      {game ? (
        <div className="player-ask__details">
          <GameDetailsLink
            className="player-ask__game"
            origin="home"
            gameId={row.id}
          >
            <Crest team={ownTeam(row)} size={32} decorative />
            <span>
              <b>{matchupName(row.teamName, row)}</b>
              <span>
                {dateShort(row.startsAt, row.timeZone)} · {game.local} ·{" "}
                {subSeat(ask)}
              </span>
              {game.visitor && <span>{game.visitor}</span>}
              {!venue && row.place && <span>{row.place}</span>}
            </span>
          </GameDetailsLink>
          {venue && <div className="player-ask__venue">{venue}</div>}
        </div>
      ) : (
        <div className="player-ask__position" data-tour="player-position">
          <LineDiagram position={position} />
          {subSeat(ask)}
        </div>
      )}
      {ask.turnEnded && (
        <p className="player-note">Turn ended · Spot still open</p>
      )}
      <div
        className="player-pair"
        data-tour={showGame ? undefined : "player-invite"}
      >
        <Button variant="ink" disabled={busy} onClick={() => respond("accept")}>
          I'm in
        </Button>
        <Button disabled={busy} onClick={() => respond("decline")}>
          Can't play
        </Button>
      </div>
      <BlockButton
        guild={guild}
        target={{ source: "ask", askId: ask.askId }}
        onBlocked={() => {
          if (!showGame && isCurrent())
            void navigate({
              to: back.to,
              params: back.params,
              search: back.search,
              replace: true,
            });
        }}
      />
    </div>
  );
}

export function IceStreamRow({
  session,
  now,
  timeZone,
}: {
  session: IceSession;
  now: number;
  timeZone: string;
}) {
  const serverClock = useContext(GameClock);
  return (
    <IceRow
      session={session}
      now={now}
      timeZone={timeZone}
      serverClock={serverClock}
    />
  );
}

/* Reserving: choose a hollow, see what a change costs, then submit; only the submit reserves. */

export type ReserveTarget = {
  sessionId: string;
  startsAt: number;
  /** Existing arrival and hollow when editing a booking. */
  at?: number;
  hollow?: string;
};

/** Radii: a smaller number cuts deeper. Fire rings have no depth to draw. */
function radiusOf(hollow: Hollow | undefined) {
  if (hollow?.kind !== "Radius") return null;
  const [whole = "0", fraction] = hollow.label.replace('"', "").split("-");
  const part = (text: string) => {
    const [top = 0, bottom = 0] = text.split("/").map(Number);
    return bottom ? top / bottom : top;
  };
  return fraction ? Number(whole) + part(fraction) : part(whole);
}

function Blade({ radius }: { radius: number }) {
  const depth = Math.min(14, 3.6 / radius);
  return (
    <svg viewBox="0 0 96 28" aria-hidden className="player-sharp__blade">
      <path
        d={`M4 3H92V25H62Q48 ${25 - 2 * depth} 34 25H4Z`}
        fill="currentColor"
      />
    </svg>
  );
}

function HollowChange({ from, to }: { from: Hollow; to: Hollow }) {
  const a = radiusOf(from);
  const b = radiusOf(to);
  const sense = a && b ? (b > a ? "shallower" : "deeper") : null;
  const fromSense = a && b ? (b > a ? "deeper" : "shallower") : null;
  return (
    <div className="player-sharp__change">
      {a && b ? (
        <div
          className="player-sharp__blades"
          role="img"
          aria-label={`Hollow changes from ${from.label}, ${fromSense}, to ${to.label}, ${sense}`}
        >
          <figure>
            <Blade radius={a} />
            <figcaption>
              {from.label} {fromSense}
            </figcaption>
          </figure>
          <ArrowRight aria-hidden />
          <figure>
            <Blade radius={b} />
            <figcaption>
              <b>
                {to.label} {sense}
              </b>
            </figcaption>
          </figure>
        </div>
      ) : (
        <p className="player-sharp__shift">
          <b>{from.label}</b> <ArrowRight aria-hidden /> <b>{to.label}</b>
        </p>
      )}
      <p className="player-sharp__rule">
        {passesPerBlade(HOLLOW_CHANGE_PASSES)}
      </p>
    </div>
  );
}

export { useTabletUp } from "../../use-tablet-up";

/** Choose a hollow, see what a change costs, then submit: only the submit reserves. */
export function ReserveLayer({
  target,
  available,
  saved,
  onSkates,
  timeZone,
  onClose,
}: {
  target: ReserveTarget;
  available: Hollow[];
  saved: string;
  onSkates: string | null;
  timeZone: string;
  onClose: () => void;
}) {
  const wide = useTabletUp();
  const { busy, write } = useWrite();
  const [hollow, setHollow] = useState(
    available.some((entry) => entry.id === saved) ? saved : "",
  );
  const [current, setCurrent] = useState(onSkates ?? "");
  const form = "player-reserve";
  const editing = target.at != null;
  const title = editing ? "Change reservation" : "Reserve slot";
  const from = HOLLOW_CATALOG.find((entry) => entry.id === current);
  const to = available.find((entry) => entry.id === hollow);
  const change = Boolean(from && to && from.id !== to.id);
  const working = busy !== null;
  const footer = (
    <>
      <Button onClick={onClose} disabled={working}>
        Go back
      </Button>
      <Button type="submit" form={form} variant="primary" disabled={working}>
        {editing ? "Save changes" : "Confirm reservation"}
      </Button>
    </>
  );
  const body = (
    <Form
      id={form}
      className="player-form"
      onSubmit={async (event) => {
        event.preventDefault();
        const outcome = await write("reserve", "reserve", {
          sessionId: target.sessionId,
          hollow,
          ...(onSkates ? {} : { currentHollow: current }),
          changeConfirmed: change,
        });
        if (!outcome.ok) return;
        // Older replay receipts predate the slot timestamp. Never substitute
        // the session start for a confirmed arrival.
        const at = outcome.data.reserved.at;
        const receipt = editing ? "Reservation updated" : "Reserved";
        const when =
          at == null
            ? ""
            : `${editing ? " for" : ""} ${weekday(at, timeZone)} ${calendarTime({ startsAt: at, timeZone }).local}`;
        outcome.notify(`${receipt}${when}.`);
        onClose();
      }}
    >
      <p
        className="player-sharp__session"
        data-tour={!editing ? "player-slot-time" : undefined}
      >
        <CalendarTime
          startsAt={change ? target.startsAt : (target.at ?? target.startsAt)}
          timeZone={timeZone}
          showDate
        />
      </p>
      <div data-tour={!editing ? "player-slot-hollow" : undefined}>
        <HollowSelect
          label="Hollow"
          catalog={available}
          value={hollow}
          onChange={setHollow}
          required
        />
      </div>
      <HollowSelect
        label="Hollow on skates"
        catalog={HOLLOW_CATALOG}
        value={current}
        onChange={setCurrent}
        disabled={onSkates !== null}
        required
      />
      {change && from && to ? (
        <div key={`${from.id}-${to.id}`}>
          <HollowChange from={from} to={to} />
        </div>
      ) : null}
    </Form>
  );
  return wide ? (
    <Modal title={title} onClose={onClose} busy={working} footer={footer}>
      {body}
    </Modal>
  ) : (
    <Sheet title={title} onClose={onClose} busy={working} footer={footer}>
      {body}
    </Sheet>
  );
}

/** Reserve opens the reserve layer with my current hollow and only the hollows that are available. */
export function ReserveButton({ offer }: { offer: SharpeningOffer }) {
  const { guild } = useWorkspace();
  const [open, setOpen] = useState(false);
  const read = useQuery({ ...sharpeningQuery(guild), enabled: open });
  const data = read.data;
  const failed = open && read.isError && !data && !read.isFetching;
  const readScope = JSON.stringify(["player", guild, "sharpening-times"]);
  // A failed read is said out loud and closes, so Reserve can be pressed again to retry.
  useEffect(() => {
    if (open && data) clearToasts(readScope);
    if (!failed) return;
    toast("Couldn’t load sharpening times.", "error", readScope);
    setOpen(false);
  }, [open, data, failed, readScope]);
  const available = data
    ? HOLLOW_CATALOG.filter((hollow) =>
        data.hollows.some((entry) => entry.id === hollow.id && entry.available),
      )
    : [];
  return (
    <>
      <Button
        disabled={open && read.isPending}
        onClick={() => {
          if (read.isError) void read.refetch();
          setOpen(true);
        }}
      >
        Reserve
      </Button>
      {open && data ? (
        <ReserveLayer
          target={{ sessionId: offer.sessionId, startsAt: offer.startsAt }}
          available={[...available]}
          saved={offer.hollowId ?? data.saved?.id ?? data.current?.id ?? ""}
          onSkates={data.current?.id ?? null}
          timeZone={data.timeZone}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** The refreshed list owns removal. Never hold a stale offer for animation. */
function DeclineButton({ offer }: { offer: SharpeningOffer }) {
  const { isBusy, write, reload } = useWrite();
  const key = `decline:${offer.sessionId}`;
  return (
    <Button
      variant="secondary"
      disabled={isBusy(key)}
      onClick={async () => {
        const outcome = await write(
          key,
          "offer-decline",
          {
            sessionId: offer.sessionId,
          },
          { waitForRead: true },
        );
        // An offer that already ended leaves the list too.
        if (!outcome.ok) void reload();
      }}
    >
      {NO_THANKS}
    </Button>
  );
}

/** A cached player read can outlive the server's offer. */
export function currentOffer(
  offer: SharpeningOffer | null,
  now: number,
): offer is SharpeningOffer {
  return !!offer && offer.expiresAt > now;
}

export function OfferRow({
  offer,
  now,
  timeZone,
}: {
  offer: SharpeningOffer;
  now: number;
  timeZone: string;
}) {
  return (
    <Row
      day={{ startsAt: offer.startsAt, timeZone, now }}
      action={
        <div className="player-row__buttons">
          <DeclineButton offer={offer} />
          <ReserveButton offer={offer} />
        </div>
      }
    >
      <p className="player-row__title">Sharpen before puck drop?</p>
      <CalendarTime
        className="player-row__note"
        startsAt={offer.startsAt}
        timeZone={timeZone}
      />
    </Row>
  );
}

export function OfferRows({
  offers,
  now,
  timeZone,
}: {
  offers: SharpeningOffer[];
  now: number;
  timeZone: string;
}) {
  return offers.map((offer) => (
    <OfferRow
      key={offer.sessionId}
      offer={offer}
      now={now}
      timeZone={timeZone}
    />
  ));
}

export function GameResult({ row }: { row: PlayerGameRow }) {
  const result = row.result;
  const score = useChangeMotion<HTMLSpanElement>(
    result?.score ?? undefined,
    "count",
  );
  const gf = result?.goalsFor;
  const ga = result?.goalsAgainst;
  const outcome =
    gf == null || ga == null || gf === ga ? "" : gf > ga ? "win" : "loss";
  return (
    <span
      ref={score}
      className={`player-result ${outcome ? `player-result--${outcome}` : ""}`}
    >
      {row.kind === "practice"
        ? "Ended"
        : result?.score ||
          (result?.forfeit ? "Forfeit" : "Final · No score reported")}
      {result?.unofficial && ` · ${UNOFFICIAL}`}
    </span>
  );
}

/** Last game: the final and its score line. */
export function LastGameRow({ row, now }: { row: PlayerGameRow; now: number }) {
  const line = myLineWords(row.myLine);
  const venue = gamePlaceLink(row, "home");
  return (
    <Row day={{ ...row, now }}>
      <p className="player-row__note">Last game</p>
      <TeamsLine row={row} origin="home" />
      <p className="player-facts">
        <Fact>
          <GameResult row={row} />
        </Fact>
        {line ? <Fact>{line}</Fact> : null}
        {venue && <Fact>{venue}</Fact>}
        <GameStatusBadge row={row} />
      </p>
    </Row>
  );
}

/** One stream item as its row. */
export function StreamRow({
  item,
  now,
  timeZone,
}: {
  item: StreamItem;
  now: number;
  timeZone: string;
}) {
  switch (item.kind) {
    case "ask":
      return (
        <li className="player-row player-row--rail player-row--ask">
          <SubReply row={item.ask.game} ask={item.ask} showGame />
        </li>
      );
    case "time-changed":
    case "unanswered":
    case "game":
      return <GameStreamRow row={item.game} />;
    case "ice":
      return (
        <IceStreamRow session={item.session} now={now} timeZone={timeZone} />
      );
    case "event":
      return (
        <TeamEventRow
          event={item.event}
          timeZone={timeZone}
          now={now}
          origin="home"
        />
      );
  }
}

/* Loading holds the room the page will fill, so nothing jumps. */

export function PlayerLoading({
  rows = 4,
  hero = true,
}: {
  rows?: number;
  /** False for a page whose first block is a list. */
  hero?: boolean;
}) {
  return (
    <div className="player-loading" aria-busy="true" role="status">
      <span className="sr-only">Loading</span>
      {hero ? <div className="player-loading__hero" /> : null}
      <div className="player-loading__list">
        {Array.from({ length: rows }, (_, row) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
          <div className="player-loading__row" key={row} />
        ))}
      </div>
    </div>
  );
}

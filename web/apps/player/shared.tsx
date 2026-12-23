import { Temporal } from "@js-temporal/polyfill";
import {
  notifyManager,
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
  type Clock,
  Cookie,
  Disc3,
  DoorOpen,
  Droplet,
  type LucideIcon,
  MapPin,
  User,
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
import { Facts } from "../../../packages/ui/src";
import {
  DUTY_NAMES,
  HOLLOW_CHANGE_PASSES,
  matchupName,
  NO_SHOW,
  NO_THANKS,
  ON_TIME,
  OPPONENT_FALLBACK,
  passesPerBlade,
  runningLateWords,
  STILL_IN,
  TIME_CHANGED,
} from "../../../src/copy";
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
import type { Search } from "../../router";
import {
  type ServerClock,
  serverNowMs,
  useSessionClock,
} from "../../session-clock";
import { BlockButton } from "../../shell/account/block";
import { saidIn } from "../../themes/wear";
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
import { CalendarTime } from "../calendar/row";
import { useTripCheck } from "../device/trip-check";
import { eventShown, useWaiting } from "./answers";
import {
  type ActionName,
  type Actions,
  type AnswerStatus,
  gameQuery,
  type Outcome,
  type PlayerGameRow,
  type PlayerInvitation,
  type PlayerMe,
  playerKey,
  type SharpeningOffer,
  sharpeningQuery,
  type TeamEvent,
  useAct,
} from "./api";
import { GameDetailsLink, gamePlaceLink, useGameBack } from "./game-link";
import { askedWho, placeFacts } from "./next/parts";
import { subDeadline } from "./next/sub-words";
import { useTripOf } from "./trip";

/** `symbol` makes TypeScript refuse a spread: a spread function adds nothing to a link. */
export type ClubSearch = ((current: Search) => Search) & symbol;

/** Retain only the embedded activity context and this club, never another game's filters. */
export const clubSearch = (guild: string, extra?: Search) =>
  ((current: Search) =>
    scopedSearch(current, guild, extra)) as unknown as ClubSearch;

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

/** Waiting is no yes yet: every answer control marks itself with this, and In is not painted as In. */
export const answerWaits = (row: Pick<PlayerGameRow, "waitlist">) =>
  row.waitlist ? true : undefined;

/** What has to happen for a player on the waitlist to play. */
export const waitlistPromise = ({
  place,
  seat,
}: NonNullable<PlayerGameRow["waitlist"]>) =>
  place === 1
    ? "In with the next spot"
    : `In when ${plural(place, seat)} drop out`;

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
export const knownDuty = (duty: string): duty is Duty =>
  Object.hasOwn(DUTY_NAMES, duty);

export const dutyWords = (duty: string) =>
  `You’re on ${(knownDuty(duty) ? DUTY_NAMES[duty] : duty).toLowerCase()}`;

export function DutyIcon({ duty }: { duty: string }) {
  if (!knownDuty(duty)) return null;
  const Icon = DUTY_ICONS[duty];
  return <Icon className="player-duty-icon" size={20} aria-hidden />;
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
          if (options.saysChanged) {
            await reload();
            // Readers hear of a read a turn after it lands. What says the change waits for them.
            await new Promise<void>((heard) => notifyManager.schedule(heard));
          } else {
            notify(outcome.message, "neutral");
            void reload();
          }
        } else if (outcome.kind === "failed") {
          if (options.recheck && outcome.status && outcome.status < 500)
            await reload();
          if (!options.inlineFailure) notify(outcome.message, "error");
        } else if (outcome.kind === "waits") notify(outcome.message, "neutral");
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
  read: PlayerGameRow,
  feedback: "inline" | "toast" = "toast",
  savedAnswer?: () => void,
) {
  const { row, pending } = useWaiting(read);
  const { busy, isBusy, write } = useWrite();
  const trip = useTripCheck(row);
  const { guild } = useWorkspace();
  const fetching = useIsFetching({ queryKey: playerKey(guild) });
  // The puck drop the person answered to, while a refused answer waits to be explained.
  const [changed, setChanged] = useState<number | null>(null);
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
    if (changed === null || fetching > 0) return;
    setChanged(null);
    const status = row.mine?.status;
    toast(
      row.reconfirm || row.startsAt !== changed
        ? `Time changed. ${dateShort(row.startsAt, row.timeZone)} · ${clock(row.startsAt, row.timeZone)}.`
        : status
          ? `Answers changed. You’re ${ANSWER_WORDS[status]} now.`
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
      if (reply.status === "in" && !reply.waitlisted) saidIn();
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
      setChanged(choice.expectedStartsAt);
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
  /** `sure` when the person was already asked about leaving the lineup. */
  const answer = (status: AnswerStatus, sure = false) =>
    sure ? respond({ ...seen, status }, true) : review(status);
  const stillIn = () =>
    review(row.mine?.status === "maybe" ? "maybe" : "in", true);
  const runningLate = async (minutes?: number) => {
    const outcome = await write("running-late", "running-late", {
      ...seen,
      ...(minutes === undefined ? {} : { minutes }),
    });
    if (outcome.ok) outcome.notify(`${runningLateWords(minutes ?? null)}.`);
    return outcome.ok || outcome.kind === "waits";
  };
  const onTime = async () => {
    const outcome = await write("running-late", "on-time", seen);
    if (outcome.ok) outcome.notify(`${ON_TIME}.`);
    return outcome.ok || outcome.kind === "waits";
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
    /** The game with what still waits for a signal. */
    row,
    pending,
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

/** Keep the selected radio focused through a save. Native disabled fieldsets
 * discard focus on the first arrow press. */
export function GameAnswer({
  guide,
  label = "Your answer",
  value,
  busy,
  answer,
  waits,
}: Pick<ReturnType<typeof useAnswerer>, "value" | "busy" | "answer"> & {
  waits?: boolean;
  label?: string;
  guide?: "open" | "full";
}) {
  const pending = busy !== null;
  return (
    <fieldset
      className="player-answer"
      data-waiting={waits}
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
  const { value, busy, answer, dialog, row: latest } = useAnswerer(row);
  if (useGameStarted(row)) return null;
  return (
    <>
      <GameAnswer
        label={label}
        value={value}
        busy={busy}
        answer={answer}
        waits={answerWaits(latest)}
      />
      {dialog}
    </>
  );
}

/** Keep the confirmed version between the write and the following read. */
export function useEventAnswerer(event: TeamEvent, saved?: () => void) {
  const { isBusy, write, reload } = useWrite();
  const key = `event-${event.id}`;
  const [latest, setLatest] = useState<Actions["event-answer"]["result"]>();
  const shown = eventShown(event, latest);
  const answer = async (status: AnswerStatus) => {
    const outcome = await write(
      key,
      "event-answer",
      {
        eventId: event.id,
        answer: status,
        expectedVersion: shown.version,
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
    value: shown.value,
    counts: shown.counts,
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

export const subSeat = ({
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

/** A declined or lost invitation no longer grants access. Leave the detail
 * before invalidating it, and don't move someone who already navigated away.
 * True when the game's page was open, so the caller reads nothing else again. */
export function useLeaveGame(id: string) {
  const { guild } = useWorkspace();
  const navigate = useNavigate();
  const back = useGameBack();
  const isCurrent = useCurrentPage();
  const client = useQueryClient();
  return async () => {
    const queryKey = gameQuery(guild, id).queryKey;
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
    if (!detail?.isActive()) {
      client.removeQueries({ queryKey, exact: true });
      return false;
    }
    detail.reset();
    await client.invalidateQueries({
      queryKey: playerKey(guild),
      predicate: (query) => query !== detail,
    });
    return true;
  };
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
  const leave = useLeaveGame(row.id);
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
  const trip = useTripOf()(row);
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
      if ((state === "passed" || state === "taken") && (await leave())) return;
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
  const bring = [
    ...(ask.asker ? [{ icon: User, text: `${ask.asker} asks` }] : []),
    // The row over this says the day, the time and the rink already.
    ...placeFacts({ game: row }, { arrive: trip?.arrive }).filter(
      ({ icon }) => icon !== MapPin && icon !== DoorOpen,
    ),
    ...askedWho(ask),
  ];
  const game =
    showGame &&
    calendarTime({ startsAt: row.startsAt, timeZone: row.timeZone });
  const venue = game && gamePlaceLink(row);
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
          {subDeadline(ask, now, row.timeZone, true)}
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
      <Facts items={bring} />
      {ask.turnEnded && (
        <p className="player-note">Turn ended · Spot still open</p>
      )}
      <div
        className="player-pair"
        data-tour={showGame ? undefined : "player-invite"}
      >
        <Button variant="ink" disabled={busy} onClick={() => respond("accept")}>
          I’m in
        </Button>
        <Button disabled={busy} onClick={() => respond("decline")}>
          Can’t play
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
  onReserved,
  onClose,
}: {
  target: ReserveTarget;
  available: Hollow[];
  saved: string;
  onSkates: string | null;
  timeZone: string;
  onReserved?: (slot: { slot: number | null; at: number | null }) => void;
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
        const { slot } = outcome.data.reserved;
        onReserved?.({ slot, at: at ?? null });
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

/** "5–3", or why there is no score. */
export const finalScore = ({ result }: PlayerGameRow) =>
  result?.forfeit
    ? "Forfeit"
    : result?.goalsFor != null && result.goalsAgainst != null
      ? `${result.goalsFor}–${result.goalsAgainst}`
      : "Final";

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

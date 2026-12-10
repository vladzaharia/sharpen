import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Calendar, Clock, Goal, MapPin, Shirt, Trophy } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  DUTY_NAMES,
  NO_SHOW,
  RUNNING_LATE,
  STILL_IN,
  TIME_CHANGED,
} from "../../../src/copy";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import {
  AnswerControl,
  type AnswerOption,
  Crest,
  type CrestTeam,
  DayBlock,
  motionClass,
} from "../../brand";
import {
  Badge,
  Button,
  ConfirmDialog,
  Form,
  HollowSelect,
  Modal,
  toast,
} from "../../ui";
import "./css/shared.css";
import { playerPaths } from "../../routes";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  type ActionName,
  type Actions,
  type AnswerStatus,
  act,
  type IceSession,
  type Outcome,
  type PlayerGameRow,
  playerKey,
  type SharpeningOffer,
  type StreamItem,
} from "./api";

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
/** "Dec 10". */
export const monthDay = (seconds: number, timeZone: string) =>
  `${pick(seconds, timeZone, { month: "short" }, "month")} ${dayNumber(seconds, timeZone)}`;
/** "Thu Dec 10". */
export const dateShort = (seconds: number, timeZone: string) =>
  `${weekday(seconds, timeZone)} ${monthDay(seconds, timeZone)}`;
/** A sortable key for the calendar day in the zone. */
export const dayKey = (seconds: number, timeZone: string) =>
  `${pick(seconds, timeZone, { year: "numeric" }, "year")}-${pick(seconds, timeZone, { month: "2-digit" }, "month")}-${pick(seconds, timeZone, { day: "2-digit" }, "day")}`;
/** "Today", "Tomorrow", else "Thu Dec 10". */
export function relativeDay(seconds: number, now: number, timeZone: string) {
  const key = dayKey(seconds, timeZone);
  if (key === dayKey(now, timeZone)) return "Today";
  if (key === dayKey(now + 86400, timeZone)) return "Tomorrow";
  return dateShort(seconds, timeZone);
}
/** "Wed 10:10 AM" for a deadline. */
export const deadline = (seconds: number, timeZone: string) =>
  `${weekday(seconds, timeZone)} ${clock(seconds, timeZone)}`;

export const ordinal = (value: number) => {
  const rest = value % 100;
  if (rest >= 11 && rest <= 13) return `${value}th`;
  return `${value}${["th", "st", "nd", "rd"][value % 10] ?? "th"}`;
};
const NUMBER_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
];
export const numberWord = (value: number) =>
  NUMBER_WORDS[value] ?? String(value);
export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** The wall clock now, moved by how far the server's clock was from this device's when the page loaded. */
export function useNow(serverNow: number | undefined, everyMs = 30_000) {
  const offset = useRef(0);
  const [now, setNow] = useState(
    () => serverNow ?? Math.floor(Date.now() / 1000),
  );
  useEffect(() => {
    if (serverNow === undefined) return;
    offset.current = serverNow - Math.floor(Date.now() / 1000);
    setNow(serverNow);
  }, [serverNow]);
  useEffect(() => {
    const tick = () => setNow(Math.floor(Date.now() / 1000) + offset.current);
    const timer = setInterval(tick, everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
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

const RECEIPT_CHIRP: Record<AnswerStatus, string> = {
  in: "Tape the twig.",
  maybe: "On the bubble.",
  out: "Rest the legs.",
};
/** The receipt of a saved answer: the fact first, then the one chirp. */
export function answerReceipt(
  status: AnswerStatus,
  startsAt: number,
  timeZone: string,
  waitlisted = false,
) {
  const day = weekdayLong(startsAt, timeZone);
  if (waitlisted)
    return { fact: "On the waitlist.", chirp: "Bag by the door." };
  return {
    fact: `${ANSWER_WORDS[status]} for ${day}.`,
    chirp: RECEIPT_CHIRP[status],
  };
}

export const waitlistWords = (row: Pick<PlayerGameRow, "waitlist">) =>
  row.waitlist
    ? `${ordinal(row.waitlist.place)} on the ${row.waitlist.seat} waitlist`
    : null;

const dutyWords = (duty: string) =>
  `You're on ${(DUTY_NAMES[duty as keyof typeof DUTY_NAMES] ?? duty).toLowerCase()}`;

export { dutyWords };

/* Teams. */

export const ownTeam = (row: PlayerGameRow): CrestTeam => ({
  name: row.teamName,
  logoUrl: row.teamLogo ?? null,
  colour: row.teamColor ?? null,
});
export const opponentTeam = (row: PlayerGameRow): CrestTeam => ({
  name: row.opponent,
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

/* One write: a fresh request id, the control in flight disabled, the server's answer applied. */

export function useWrite() {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const reload = useCallback(
    () => queryClient.invalidateQueries({ queryKey: playerKey(guild) }),
    [guild, queryClient],
  );
  const write = useCallback(
    async <A extends ActionName>(
      key: string,
      action: A,
      body: Actions[A]["body"],
    ): Promise<Outcome<Actions[A]["result"]>> => {
      setBusy(key);
      try {
        const outcome = await act(guild, action, body);
        if (outcome.ok) void reload();
        else if (outcome.kind === "changed") {
          // Somebody moved the answers: show what they are now.
          toast("Answers changed.", "neutral");
          void reload();
        } else if (outcome.kind === "failed") toast(outcome.message, "error");
        return outcome;
      } finally {
        setBusy(null);
      }
    },
    [reload, guild],
  );
  return { busy, write, reload };
}

/** Answering one game: the server's answer is what shows, a lineup drop-out asks first, and the version rides along. */
export function useAnswerer(row: PlayerGameRow) {
  const { busy, write } = useWrite();
  const [applied, setApplied] = useState<AnswerStatus | null>(null);
  const [receipt, setReceipt] = useState<{
    fact: string;
    chirp: string;
  } | null>(null);
  const [asking, setAsking] = useState<AnswerStatus | null>(null);
  const version = useRef<number | null>(row.mine?.version ?? null);
  const serverVersion = row.mine?.version ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a newer read replaces what this page kept.
  useEffect(() => {
    version.current = serverVersion;
    setApplied(null);
  }, [serverVersion, row.mine?.status]);

  const saved = (status: AnswerStatus, data: Actions["answer"]["result"]) => {
    if (data.answer) {
      version.current = data.answer.version;
      setApplied(data.answer.status);
    }
    const next = answerReceipt(
      data.answer?.status ?? status,
      row.startsAt,
      row.timeZone,
      data.answer?.waitlisted,
    );
    setReceipt(next);
    toast(`${next.fact} ${next.chirp}`);
  };
  const answer = async (status: AnswerStatus, confirmed = false) => {
    const outcome = await write(status, "answer", {
      gameId: row.id,
      status,
      expectedVersion: version.current,
      ...(confirmed ? { confirmed: true } : {}),
    });
    if (outcome.ok) saved(status, outcome.data);
    else if (outcome.kind === "confirm") setAsking(status);
  };
  const stillIn = async () => {
    const outcome = await write("still-in", "still-in", { gameId: row.id });
    if (outcome.ok) {
      const next = {
        fact: `${STILL_IN} for ${clock(row.startsAt, row.timeZone)}.`,
        chirp: "Later puck drop, same barn.",
      };
      setReceipt(next);
      toast(`${next.fact} ${next.chirp}`);
    }
  };
  const runningLate = async () => {
    const outcome = await write("running-late", "running-late", {
      gameId: row.id,
    });
    if (outcome.ok) toast(`${RUNNING_LATE}.`);
  };
  const dialog = asking ? (
    <ConfirmDialog
      title="Drop out of the lineup?"
      confirm={ANSWER_WORDS[asking]}
      tone="danger"
      onClose={() => setAsking(null)}
      onConfirm={() => {
        const status = asking;
        setAsking(null);
        void answer(status, true);
      }}
    />
  ) : null;
  return {
    value: applied ?? row.mine?.status ?? null,
    busy,
    receipt,
    answer,
    stillIn,
    runningLate,
    dialog,
  };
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
  return (
    <>
      <fieldset className="player-answer" disabled={busy !== null}>
        <AnswerControl
          label={label}
          options={ANSWER_OPTIONS}
          value={value}
          onChange={(next) => void answer(next as AnswerStatus)}
        />
      </fieldset>
      {dialog}
    </>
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

/* Rows. */

export function Row({
  day,
  rail,
  muted,
  children,
  action,
  className = "",
}: {
  day?: { startsAt: number; timeZone: string; now?: number } | null;
  rail?: boolean;
  muted?: boolean;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <li
      className={`player-row${rail ? " player-row--rail" : ""}${muted ? " player-row--muted" : ""} ${className}`}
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
        <span />
      )}
      <div className="player-row__body">{children}</div>
      {action ? <div className="player-row__action">{action}</div> : null}
    </li>
  );
}

/** "[R] Red Team vs Ice Hogs [H]"; it opens the game. */
export function TeamsLine({ row }: { row: PlayerGameRow }) {
  const { guild } = useWorkspace();
  return (
    <Link
      className="player-teams"
      to={playerPaths.game}
      params={{ gameId: row.id }}
      search={scopedSearch({}, guild)}
    >
      <Crest team={ownTeam(row)} size={22} decorative />
      <b>
        {row.teamName} vs {row.opponent}
      </b>
      <Crest team={opponentTeam(row)} size={22} decorative />
    </Link>
  );
}

export function Fact({
  icon: Icon,
  children,
}: {
  icon: typeof Clock;
  children: ReactNode;
}) {
  return (
    <span className="player-fact">
      <Icon aria-hidden />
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
      <Fact icon={Clock}>
        <b>{clock(row.startsAt, row.timeZone)}</b>
        {row.previousStartsAt ? (
          <s className="player-was">
            was {clock(row.previousStartsAt, row.timeZone)}
          </s>
        ) : null}
      </Fact>
      {place && row.place ? <Fact icon={MapPin}>{row.place}</Fact> : null}
    </p>
  );
}

/** Still in / Out for a game whose time moved. */
export function Reconfirm({ row }: { row: PlayerGameRow }) {
  const { busy, stillIn, answer, dialog } = useAnswerer(row);
  return (
    <div className="player-pair">
      <Button disabled={busy === "still-in"} onClick={() => void stillIn()}>
        {STILL_IN}
      </Button>
      <Button disabled={busy === "out"} onClick={() => void answer("out")}>
        Out
      </Button>
      {dialog}
    </div>
  );
}

/** My answer as one light button that opens the three-way control. */
export function AnswerChip({ row }: { row: PlayerGameRow }) {
  const { value, busy, answer, dialog } = useAnswerer(row);
  const [open, setOpen] = useState(false);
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

/** A game of mine as a stream row: what needs me first, then the quiet kinds. */
export function GameStreamRow({
  row,
  now,
  title,
  rail,
}: {
  row: PlayerGameRow;
  now: number;
  title?: string;
  rail?: boolean;
}) {
  const unanswered = !row.mine && row.state === "scheduled";
  const reconfirm = row.reconfirm;
  const waitlist = waitlistWords(row);
  return (
    <Row
      day={row}
      rail={rail ?? (unanswered || reconfirm)}
      className={unanswered || reconfirm ? "player-row--stack" : ""}
      action={
        !unanswered && !reconfirm && row.state === "scheduled" ? (
          <AnswerChip row={row} />
        ) : undefined
      }
    >
      {reconfirm ? <TimeChangedBadge /> : null}
      {title ? <p className="player-row__title">{title}</p> : null}
      {waitlist ? <p className="player-row__note">{waitlist}</p> : null}
      <TeamsLine row={row} />
      <GameFacts row={row} />
      {row.duties.map((duty) => (
        <p className="player-row__note" key={duty}>
          {dutyWords(duty)}
        </p>
      ))}
      {reconfirm ? <Reconfirm row={row} /> : null}
      {unanswered && !reconfirm ? <AnswerBlock row={row} /> : null}
      <span hidden data-now={now} />
    </Row>
  );
}

/** Sub ask: I'm in or Can't, from Home. */
export function SubAskRow({
  askId,
  game,
  seat,
  position,
  until,
  now,
}: {
  askId: string;
  game: PlayerGameRow;
  seat: "skater" | "goalie";
  position: string | null;
  until: number;
  now: number;
}) {
  const { busy, write } = useWrite();
  const reply = async (answer: "accept" | "decline") => {
    const outcome = await write(answer, "sub-reply", { askId, reply: answer });
    if (outcome.ok)
      toast(
        answer === "accept"
          ? `Subbing ${weekdayLong(game.startsAt, game.timeZone)}. Bench is whole again.`
          : `Passed on ${weekdayLong(game.startsAt, game.timeZone)}. The ${game.teamName} ask the next sub.`,
      );
  };
  return (
    <Row day={{ ...game, now }} rail className="player-row--stack">
      <p className="player-row__title">Can you sub?</p>
      <TeamsLine row={game} />
      <p className="player-facts">
        <Fact icon={Calendar}>
          {weekday(game.startsAt, game.timeZone)}{" "}
          {clock(game.startsAt, game.timeZone)}
        </Fact>
        <Fact icon={Shirt}>
          {position ?? (seat === "goalie" ? "Goalie" : "Skater")}
        </Fact>
        <Fact icon={Clock}>Answer by {deadline(until, game.timeZone)}</Fact>
      </p>
      <div className="player-pair">
        <Button
          className="player-accept"
          disabled={busy === "accept"}
          onClick={() => void reply("accept")}
        >
          I'm in
        </Button>
        <Button
          disabled={busy === "decline"}
          onClick={() => void reply("decline")}
        >
          Can't
        </Button>
      </div>
    </Row>
  );
}

/** Going on one ice time; a Drop in asks Skater or Goalie first, a Stick and Puck is one tap. */
export function IceGoing({ session }: { session: IceSession }) {
  const { busy, write } = useWrite();
  const [choosing, setChoosing] = useState(false);
  const send = async (going: boolean, as?: "skater" | "goalie") => {
    setChoosing(false);
    const outcome = await write("ice", "ice-pick", {
      kind: session.kind,
      monday: session.monday,
      rinkId: session.rinkId,
      key: session.key,
      going,
      ...(as ? { as } : {}),
    });
    if (outcome.ok && !going)
      toast("Off the list. The pucks will manage.", "neutral");
  };
  if (!session.canGo && !session.mine) return null;
  if (choosing)
    return (
      <div className="player-pair player-pair--compact">
        {session.goingAs.map((as) => (
          <Button
            key={as}
            disabled={busy !== null}
            onClick={() => void send(true, as)}
          >
            {as === "skater" ? "Skater" : "Goalie"}
          </Button>
        ))}
      </div>
    );
  return (
    <Button
      variant={session.mine ? "primary" : "secondary"}
      aria-pressed={session.mine}
      disabled={busy !== null}
      onClick={() => {
        if (session.mine) return void send(false);
        if (session.goingAs.length > 1) return setChoosing(true);
        void send(true, session.goingAs[0]);
      }}
    >
      {session.state === "full" && !session.mine ? "Waitlist" : "Going"}
    </Button>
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
  return (
    <Row
      day={{ startsAt: session.startsAt, timeZone, now }}
      action={<IceGoing session={session} />}
    >
      <p className="player-row__title">{session.title}</p>
      <p className="player-facts">
        <Fact icon={Clock}>
          <b>{clock(session.startsAt, timeZone)}</b>
        </Fact>
        <Fact icon={MapPin}>
          {session.name
            ? `${session.rinkName} · ${session.name}`
            : session.rinkName}
        </Fact>
      </p>
    </Row>
  );
}

/** Reserve opens the hollow modal; only its submit reserves. */
export function ReserveButton({ offer }: { offer: SharpeningOffer }) {
  const { busy, write } = useWrite();
  const [open, setOpen] = useState(false);
  const saved =
    HOLLOW_CATALOG.find((hollow) => hollow.label === offer.hollow)?.id ?? "";
  const [hollow, setHollow] = useState(saved);
  return (
    <>
      <Button disabled={busy !== null} onClick={() => setOpen(true)}>
        Reserve
      </Button>
      {open ? (
        <Modal
          title="Reserve"
          onClose={() => setOpen(false)}
          busy={busy !== null}
          footer={
            <>
              <Button onClick={() => setOpen(false)} disabled={busy !== null}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="player-reserve"
                variant="primary"
                disabled={busy !== null}
              >
                Reserve
              </Button>
            </>
          }
        >
          <Form
            id="player-reserve"
            onSubmit={async (event) => {
              event.preventDefault();
              const outcome = await write("reserve", "reserve", {
                sessionId: offer.sessionId,
                hollow,
              });
              if (outcome.ok) {
                setOpen(false);
                toast("Reserved. Fresh edges.");
              }
            }}
          >
            <HollowSelect
              label="Hollow"
              catalog={[...HOLLOW_CATALOG] as never}
              value={hollow}
              onChange={setHollow}
              required
            />
          </Form>
        </Modal>
      ) : null}
    </>
  );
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
      action={<ReserveButton offer={offer} />}
    >
      <p className="player-row__title">Sharpen before puck drop?</p>
      <p className="player-facts">
        <Fact icon={Clock}>
          <b>{clock(offer.startsAt, timeZone)}</b>
        </Fact>
      </p>
    </Row>
  );
}

/** Last game: the final and its score line. */
export function LastGameRow({ row, now }: { row: PlayerGameRow; now: number }) {
  const result = row.result;
  const score =
    result && result.goalsFor !== null && result.goalsAgainst !== null
      ? `${result.goalsFor}–${result.goalsAgainst}`
      : null;
  const line = myLineWords(row.myLine);
  return (
    <Row day={{ ...row, now }}>
      <p className="player-row__note">Last game</p>
      <TeamsLine row={row} />
      <p className="player-facts">
        {score ? <Fact icon={Trophy}>Final {score}</Fact> : null}
        {line ? <Fact icon={Goal}>{line}</Fact> : null}
        {row.mark ? <NoShowBadge /> : null}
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
        <SubAskRow
          askId={item.ask.askId}
          game={item.ask.game}
          seat={item.ask.seat}
          position={item.ask.position}
          until={item.ask.until}
          now={now}
        />
      );
    case "time-changed":
    case "unanswered":
    case "game":
      return <GameStreamRow row={item.game} now={now} />;
    case "ice":
      return (
        <IceStreamRow session={item.session} now={now} timeZone={timeZone} />
      );
    case "event":
      return (
        <Row
          day={{ startsAt: item.event.startsAt, timeZone, now }}
          muted={item.event.cancelled}
        >
          <p className="player-row__title">{item.event.title}</p>
          <p className="player-facts">
            <Fact icon={Clock}>
              <b>{clock(item.event.startsAt, timeZone)}</b>
            </Fact>
            {item.event.place ? (
              <Fact icon={MapPin}>{item.event.place}</Fact>
            ) : null}
            {item.event.cancelled ? <Badge>Cancelled</Badge> : null}
          </p>
        </Row>
      );
  }
}

/* Loading holds the room the page will fill, so nothing jumps. */

export function PlayerLoading({ rows = 4 }: { rows?: number }) {
  return (
    <div className="player-loading" aria-busy="true" role="status">
      <span className="sr-only">Loading</span>
      <div className="player-loading__hero" />
      <div className="player-loading__list">
        {Array.from({ length: rows }, (_, row) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity
          <div className="player-loading__row" key={row} />
        ))}
      </div>
    </div>
  );
}

export { motionClass };

import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import {
  Calendar,
  ChevronDown,
  DoorOpen,
  ListOrdered,
  Shirt,
} from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import {
  assistsOf,
  counted,
  DUTY_NAMES,
  goalsOf,
  NO_GOALIE,
  pointsOf,
  TIMING_CHOICES,
  WAITLIST,
} from "../../../src/copy";
import {
  AnswerControl,
  CapacityTicks,
  countRoll,
  FactsRow,
  GameHero,
  IceSheet,
  JerseyDisc,
  play,
  SegmentScore,
  SegmentTime,
} from "../../brand";
import {
  type Headcount,
  headcountLegend,
  headcountSegments,
} from "../../brand/headcount-bar";
import { playerPaths } from "../../routes";
import {
  Badge,
  Button,
  Empty,
  Failure,
  Field,
  Form,
  Modal,
  SelectField,
  toast,
} from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  type AnswerStatus,
  gameQuery,
  meQuery,
  type PlayerGame,
  type PlayerGameRow,
  type Timing,
} from "./api";
import { PlayerApp } from "./app";
import {
  ANSWER_OPTIONS,
  ClashLine,
  clock,
  DutyLine,
  dateShort,
  dayKey,
  GameStatusBadge,
  gameStatus,
  LateControl,
  OfferRow,
  opponentTeam,
  ordinal,
  ownTeam,
  PlayerLoading,
  PuckDrop,
  plural,
  RESULT_CHIRP,
  Reconfirm,
  relativeDay,
  SubAskRow,
  splitClock,
  TimeChangedBadge,
  useAnswerer,
  useNow,
  useWrite,
  waitlistWords,
} from "./shared";
import "./css/game.css";

type WhosIn = PlayerGame["whoIsIn"];
type WhosInRow = WhosIn["groups"][number]["rows"][number];

const SKATER_GROUPS = ["C", "W", "D", "any"] as const;
const GROUP_WORDS: Record<string, string> = {
  C: "Centers",
  W: "Wings",
  D: "Defense",
  any: "Skaters",
};
const dutyName = (duty: string) =>
  DUTY_NAMES[duty as keyof typeof DUTY_NAMES] ?? duty;

/** "In 9 days" for a game too far out to be today or tomorrow. */
function daysAway(startsAt: number, now: number, timeZone: string) {
  const days = Math.round(
    (Date.parse(dayKey(startsAt, timeZone)) -
      Date.parse(dayKey(now, timeZone))) /
      86_400_000,
  );
  return `In ${plural(days, "day")}`;
}

/** A number that rolls to its new value; the first paint is the value itself. */
function Rolling({ value }: { value: number }) {
  const node = useRef<HTMLElement>(null);
  const last = useRef(value);
  useEffect(() => {
    if (node.current) countRoll(node.current, value, last.current);
    last.current = value;
  }, [value]);
  return <b ref={node} />;
}

/** A stable key per item, with a suffix only where two share one. */
function uniqueKeys<T extends object>(
  items: readonly T[],
  base: (item: T) => string,
): Map<T, string> {
  const seen = new Map<string, number>();
  const keys = new Map<T, string>();
  for (const item of items) {
    const key = base(item);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    keys.set(item, n === 0 ? key : `${key}#${n}`);
  }
  return keys;
}

const allRows = (who: WhosIn) => who.groups.flatMap((group) => group.rows);
const rowsOf = (who: WhosIn, ...keys: string[]) =>
  who.groups.filter((group) => keys.includes(group.key)).flatMap((g) => g.rows);

/** The server's counts where it gives them (In and the waitlist); the rest are the rows it sent. */
function headcountOf(data: PlayerGame): Headcount {
  const who = data.whoIsIn;
  const server = data.hero.counts;
  const count = (...keys: string[]) => rowsOf(who, ...keys).length;
  return {
    in: server
      ? server.skaters.in + server.goalies.in
      : who.header.skaters.in + who.header.goalies,
    waitlist: server
      ? server.waitlist.skaters + server.waitlist.goalies
      : count("waitlist", "goalieWaitlist"),
    maybe: count("maybe"),
    out: count("out"),
    noReply: count("none"),
  };
}

/* Hero */

function HeroBlock({
  data,
  now,
  serverNow,
}: {
  data: PlayerGame;
  now: number;
  serverNow: number | undefined;
}) {
  const row = data.game;
  const zone = row.timeZone;
  const stage = data.hero.stage;
  const final = row.state === "final" || stage === "final";
  const called = gameStatus(row) === "cancelled" || row.state === "postponed";
  const result = row.result;
  const { time, period } = splitClock(clock(row.startsAt, zone));
  const day = relativeDay(row.startsAt, now, zone);
  const top = final
    ? { text: "Final" }
    : called
      ? { text: dateShort(row.startsAt, zone), icon: Calendar }
      : stage === "started"
        ? { text: "Started" }
        : {
            text:
              day === dateShort(row.startsAt, zone)
                ? daysAway(row.startsAt, now, zone)
                : day,
            icon: Calendar,
          };
  const score = useRef<HTMLDivElement>(null);
  const final5 =
    final && result?.goalsFor != null && result.goalsAgainst != null;
  useEffect(() => {
    if (final5 && score.current) play(score.current, "pop");
  }, [final5]);
  const moved = row.previousStartsAt ? (
    <span className="pgame-moved">
      <TimeChangedBadge />
      <s>was {clock(row.previousStartsAt, zone)}</s>
    </span>
  ) : null;
  const countdown =
    !final && !called && stage === "day" && row.state === "scheduled" ? (
      <PuckDrop startsAt={row.startsAt} serverNow={serverNow} />
    ) : null;
  return (
    <GameHero
      left={ownTeam(row)}
      right={opponentTeam(row)}
      top={top}
      under={
        final ? undefined : called ? (
          <GameStatusBadge row={row} />
        ) : (
          (moved ?? countdown ?? undefined)
        )
      }
      rink={data.rink || undefined}
    >
      {final5 ? (
        <div className="pgame-score" ref={score}>
          <SegmentScore
            home={result?.goalsFor ?? 0}
            away={result?.goalsAgainst ?? 0}
          />
        </div>
      ) : called ? (
        <s className="pgame-struck">
          {time} {period}
        </s>
      ) : final ? null : (
        <SegmentTime time={time} period={period} />
      )}
    </GameHero>
  );
}

/* My bar: answer, note, running late, duties */

const timingOf = (late: boolean, early: boolean): Timing =>
  late ? (early ? "late_early" : "late") : early ? "early" : "on_time";

function NoteModal({
  row,
  onClose,
}: {
  row: PlayerGameRow;
  onClose: () => void;
}) {
  const { busy, write } = useWrite();
  const [note, setNote] = useState(row.mine?.note ?? "");
  // The timing the sheet opened with: it is sent only when the player changes it here.
  const [first] = useState<Timing>(
    timingOf(row.mine?.late ?? false, row.mine?.leavesEarly ?? false),
  );
  const [timing, setTiming] = useState<Timing>(first);
  const timed = row.mine?.status !== "out";
  return (
    <Modal
      title="Add note"
      onClose={onClose}
      busy={busy !== null}
      footer={
        <>
          <Button onClick={onClose} disabled={busy !== null}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="pgame-note"
            variant="primary"
            disabled={busy !== null}
          >
            Save
          </Button>
        </>
      }
    >
      <Form
        id="pgame-note"
        className="player-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const outcome = await write("note", "note", {
            gameId: row.id,
            note: note.trim(),
            ...(timed && timing !== first ? { timing } : {}),
          });
          if (outcome.ok) {
            onClose();
            toast("Note saved. Captains will see it.");
          }
        }}
      >
        {timed ? (
          <SelectField
            label="Timing"
            value={timing}
            onValueChange={(next) => setTiming(next as Timing)}
            options={TIMING_CHOICES.map(([value, label]) => ({ value, label }))}
          />
        ) : null}
        <Field label="Note">
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        <p className="pgame-who-sees">Captains and Alternates see it.</p>
      </Form>
    </Modal>
  );
}

function WaitlistLine({ row }: { row: PlayerGameRow }) {
  const words = waitlistWords(row);
  const node = useRef<HTMLParagraphElement>(null);
  const place = row.waitlist?.place;
  const last = useRef(place);
  useEffect(() => {
    if (node.current && last.current !== place) play(node.current, "pop");
    last.current = place;
  }, [place]);
  if (!words || !row.waitlist) return null;
  const chirp =
    row.waitlist.place === 1
      ? "Next one out, you're in."
      : row.waitlist.place === 2
        ? "Bag by the door."
        : "Stay loose.";
  return (
    <p className="pgame-line" ref={node}>
      <b>{words}.</b> {chirp}
    </p>
  );
}

function MyBar({ data }: { data: PlayerGame }) {
  const row = data.game;
  const { value, busy, receipt, answer, runningLate, onTime, dialog } =
    useAnswerer(row);
  const { busy: dutyBusy, write } = useWrite();
  const [noting, setNoting] = useState(false);
  const receiptNode = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (receipt && receiptNode.current) play(receiptNode.current, "receipt");
  }, [receipt]);
  const open = row.state === "scheduled" || row.state === "started";
  const started = row.state === "started" || data.hero.stage === "started";
  const mine = data.duties.filter((duty) => duty.mine);
  const late = data.runningLate;
  const answered = value !== null;
  const noteButton = (
    <Button
      disabled={busy !== null || !answered}
      onClick={() => setNoting(true)}
    >
      {row.mine?.note ? "Edit note" : "Add note"}
    </Button>
  );
  return (
    <section className="pgame-mine" aria-label="Your answer">
      {open && !started ? (
        row.reconfirm ? (
          <Reconfirm row={row} />
        ) : (
          <div className="pgame-mine__bar">
            <fieldset className="player-answer" disabled={busy !== null}>
              <AnswerControl
                label="Your answer"
                options={ANSWER_OPTIONS}
                value={value}
                onChange={(next) => void answer(next as AnswerStatus)}
              />
            </fieldset>
            {late ? null : noteButton}
            {late ? (
              <div className="pgame-mine__acts">
                {noteButton}
                <LateControl
                  row={row}
                  busy={busy === "running-late"}
                  runningLate={runningLate}
                  onTime={onTime}
                />
              </div>
            ) : null}
          </div>
        )
      ) : null}
      {open && !started ? (
        <div className="pgame-mine__status">
          {receipt ? (
            <p className="pgame-line" ref={receiptNode} aria-live="polite">
              <b>{receipt.fact}</b> {receipt.chirp}
            </p>
          ) : (
            <WaitlistLine row={row} />
          )}
        </div>
      ) : null}
      {open && !started ? <ClashLine row={row} /> : null}
      {mine.map((duty) => (
        <p className="pgame-duty" key={duty.duty}>
          <DutyLine duty={duty.duty} as="span" />
          {duty.mayPass ? (
            <Button
              disabled={dutyBusy === duty.duty}
              onClick={async () => {
                const outcome = await write(duty.duty, "cant-do-it", {
                  gameId: row.id,
                  duty: duty.duty,
                });
                if (outcome.ok) toast(`${dutyName(duty.duty)} passed.`);
              }}
            >
              Can't do it
            </Button>
          ) : null}
        </p>
      ))}
      {noting ? <NoteModal row={row} onClose={() => setNoting(false)} /> : null}
      {dialog}
    </section>
  );
}

/* Sub ask */

function SubAsk({ data, now }: { data: PlayerGame; now: number }) {
  const ask = data.ask;
  if (!ask) return null;
  return (
    <ul className="player-rows pgame-bare" aria-label="Sub ask">
      <SubAskRow
        askId={ask.askId}
        game={ask.game}
        seat={ask.seat}
        position={ask.position}
        until={ask.until}
        now={now}
      />
    </ul>
  );
}

/* Who's in */

function Headcounts({ counts }: { counts: Headcount }) {
  return (
    <div className="nr-headcount pgame-headcount">
      <div className="nr-headcount__bar" aria-hidden="true">
        {headcountSegments(counts).map((segment) => (
          <i
            key={segment.key}
            className={`nr-headcount__${segment.tone}`}
            style={{ flexGrow: segment.count, minInlineSize: "4px" }}
          />
        ))}
      </div>
      <ul className="nr-headcount__legend">
        {headcountLegend(counts).map((entry) => (
          <li key={entry.key}>
            <i className={`nr-headcount__${entry.tone}`} aria-hidden="true" />
            {entry.label} <Rolling value={entry.count} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Person({
  row,
  meId,
  size = 32,
  place,
  position = false,
  fresh,
}: {
  row: WhosInRow;
  meId: string | undefined;
  size?: 24 | 32 | 40;
  place?: number;
  position?: boolean;
  fresh?: boolean;
}) {
  const { guild } = useWorkspace();
  const me = row.personId === meId;
  const facts = [
    ...(row.duties ?? []).map(dutyName),
    row.sub ? "Sub" : "",
    row.late ? "Late" : "",
    row.leavesEarly ? "Leaves early" : "",
  ].filter(Boolean);
  return (
    <li
      className={`pgame-person${me ? " pgame-person--me" : ""}`}
      data-fresh={fresh && me ? "" : undefined}
    >
      {place ? (
        <span className="pgame-person__place">{ordinal(place)}</span>
      ) : null}
      <Link
        className="pgame-person__who"
        to={playerPaths.person}
        params={{ personId: row.personId }}
        search={scopedSearch({}, guild)}
      >
        <JerseyDisc
          number={row.numeral || row.name.slice(0, 1).toUpperCase()}
          size={size}
          variant={me ? "me" : "default"}
        />
        <span className="pgame-person__text">
          <b>{row.name}</b>
          {position && row.position !== "S" ? <i>{row.position}</i> : null}
          {facts.length ? <small>{facts.join(" · ")}</small> : null}
        </span>
      </Link>
    </li>
  );
}

function Goalies({
  data,
  meId,
  fresh,
}: {
  data: PlayerGame;
  meId: string | undefined;
  fresh: boolean;
}) {
  const who = data.whoIsIn;
  const goalies = rowsOf(who, "goalies");
  const counts = data.hero.counts?.goalies;
  const gap = who.gap;
  const maybe = gap?.maybe
    ? allRows(who).find((row) => row.personId === gap.maybe)
    : null;
  return (
    <div
      className={`pgame-group pgame-group--goalies${gap ? " pgame-group--gap" : ""}`}
    >
      <h3>
        Goalies{" "}
        <span>
          {counts?.max ? `${counts.in} of ${counts.max}` : goalies.length}
        </span>
      </h3>
      <ul className="pgame-people">
        {goalies.map((row) => (
          <Person key={row.personId} row={row} meId={meId} fresh={fresh} />
        ))}
        {gap ? (
          <li className="pgame-gap">
            <JerseyDisc number="" size={32} variant="gap" />
            <Badge fill="warning" tone="warning">
              {NO_GOALIE}
            </Badge>
            {gap?.maybeName ? (
              <span>
                Maybe{" "}
                <b>
                  {maybe?.numeral} {gap.maybeName}
                </b>
              </span>
            ) : null}
          </li>
        ) : null}
      </ul>
    </div>
  );
}

type LineupData = NonNullable<PlayerGame["lineup"]>;
type LineupSlot = LineupData["goalies"][number];

function LineupCell({
  slot,
  position,
}: {
  slot: LineupSlot;
  position: boolean;
}) {
  const { guild } = useWorkspace();
  return (
    <Link
      className="pgame-lineup__slot"
      to={playerPaths.person}
      params={{ personId: slot.personId }}
      search={scopedSearch({}, guild)}
      aria-current={slot.mine ? "true" : undefined}
    >
      <JerseyDisc
        number={slot.numeral || slot.name.slice(0, 1).toUpperCase()}
        size={32}
        variant={slot.mine ? "me" : "default"}
      />
      <b className="pgame-lineup__name">{slot.name}</b>
      {position && slot.position ? (
        <i className="pgame-lineup__pos">{slot.position}</i>
      ) : null}
    </Link>
  );
}

/** The lineup as the players were told it: the goalies, then each line and pair; my own place marked. */
function Lineup({ lineup }: { lineup: LineupData }) {
  const rows = [
    ...(lineup.goalies.length
      ? [{ label: "Goalie", slots: lineup.goalies, pair: false }]
      : []),
    ...lineup.lines.map((line) => ({
      ...line,
      pair: line.label.startsWith("D"),
    })),
  ];
  return (
    <section className="pgame-lineup" aria-label="Lineup">
      {rows.map(({ label, slots, pair }, index) => {
        const mine = slots.some((slot) => slot.mine);
        return (
          <div
            className={`pgame-lineup__row${mine ? " pgame-lineup__row--me" : ""}`}
            key={label}
            style={{ "--k": index } as CSSProperties}
          >
            <h3>
              {label}
              {mine ? <span>You</span> : null}
            </h3>
            <div
              className={`pgame-lineup__slots${pair ? " pgame-lineup__slots--pair" : ""}${label === "Goalie" ? " pgame-lineup__slots--goalie" : ""}`}
            >
              {slots.map((slot) => (
                <LineupCell
                  key={slot.personId}
                  slot={slot}
                  position={!pair && label !== "Goalie"}
                />
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function Sheet({
  data,
  meId,
  fresh,
}: {
  data: PlayerGame;
  meId: string | undefined;
  fresh: boolean;
}) {
  const who = data.whoIsIn;
  const counts = data.hero.counts?.skaters ?? who.header.skaters;
  const goalieCount = data.hero.counts?.goalies.in ?? who.header.goalies;
  const ticks = useRef<HTMLDivElement>(null);
  const last = useRef(counts.in);
  useEffect(() => {
    if (counts.in > last.current && ticks.current) {
      const tick = ticks.current.querySelectorAll(".nr-capacity__ticks i")[
        Math.min(counts.in, counts.max ?? counts.in) - 1
      ];
      if (tick) play(tick, "pop");
    }
    last.current = counts.in;
  }, [counts.in, counts.max]);
  const full = counts.max != null && counts.max > 0 && counts.in >= counts.max;
  const groups = SKATER_GROUPS.flatMap((key) => {
    const rows = rowsOf(who, key);
    return rows.length ? [{ key, rows }] : [];
  });
  return (
    <IceSheet className="pgame-sheet">
      <div className="pgame-sheet__head" ref={ticks}>
        {counts.max ? (
          <CapacityTicks
            label="Skaters"
            filled={counts.in}
            capacity={counts.max}
          />
        ) : (
          <p className="pgame-line">
            Skaters <b>{counts.in}</b>
          </p>
        )}
        {who.viewerIsSub ? (
          <p className="pgame-line">{plural(goalieCount, "goalie")}</p>
        ) : null}
        {full ? (
          <p className="pgame-line">
            <b>Full bench.</b> Shifts will be short.
          </p>
        ) : null}
      </div>
      {who.viewerIsSub ? null : data.lineup ? (
        <Lineup lineup={data.lineup} />
      ) : (
        <>
          <Goalies data={data} meId={meId} fresh={fresh} />
          <div className="pgame-skaters">
            {groups.map(({ key, rows }) => (
              <div className="pgame-group" key={key}>
                <h3>
                  {GROUP_WORDS[key]} <span>{rows.length}</span>
                </h3>
                <ul className="pgame-people">
                  {rows.map((row) => (
                    <Person
                      key={row.personId}
                      row={row}
                      meId={meId}
                      fresh={fresh}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}
    </IceSheet>
  );
}

function Bench({ who, meId }: { who: WhosIn; meId: string | undefined }) {
  const [showOut, setShowOut] = useState(false);
  const waitlist = who.groups
    .filter((g) => g.key === "waitlist" || g.key === "goalieWaitlist")
    .flatMap((g) =>
      g.rows.map((row) => ({ row, goalie: g.key === "goalieWaitlist" })),
    );
  const maybe = rowsOf(who, "maybe");
  const none = rowsOf(who, "none");
  const out = rowsOf(who, "out");
  if (!waitlist.length && !maybe.length && !none.length && !out.length)
    return null;
  return (
    <div className="pgame-bench panel">
      {waitlist.length ? (
        <div className="pgame-group">
          <h3>
            {WAITLIST} <span>{waitlist.length}</span>
          </h3>
          <ul className="pgame-people pgame-people--list">
            {waitlist.map(({ row }) => (
              <Person
                key={row.personId}
                row={row}
                meId={meId}
                place={row.place}
                position
                fresh
              />
            ))}
          </ul>
        </div>
      ) : null}
      {maybe.length ? (
        <div className="pgame-group">
          <h3>
            Maybe <span>{maybe.length}</span>
          </h3>
          <ul className="pgame-people pgame-people--inline">
            {maybe.map((row) => (
              <Person
                key={row.personId}
                row={row}
                meId={meId}
                size={24}
                position
              />
            ))}
          </ul>
        </div>
      ) : null}
      {none.length ? (
        <div className="pgame-group">
          <h3>
            No reply <span>{none.length}</span>
          </h3>
          <ul className="pgame-people pgame-people--list">
            {none.map((row) => (
              <Person key={row.personId} row={row} meId={meId} position />
            ))}
          </ul>
        </div>
      ) : null}
      {out.length ? (
        <div className="pgame-group pgame-group--out">
          <button
            type="button"
            className="pgame-out"
            aria-expanded={showOut}
            onClick={() => setShowOut((was) => !was)}
          >
            <span className="pgame-out__title">
              Out <span>{out.length}</span>
            </span>
            {showOut ? null : (
              <span className="pgame-out__names">
                {out
                  .map((row) => `${row.numeral} ${row.name}`.trim())
                  .join(", ")}
              </span>
            )}
            <ChevronDown aria-hidden />
          </button>
          {showOut ? (
            <ul className="pgame-people pgame-people--list">
              {out.map((row) => (
                <Person key={row.personId} row={row} meId={meId} position />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* Final */

function Final({ data, meId }: { data: PlayerGame; meId: string | undefined }) {
  const { guild } = useWorkspace();
  const played = data.played;
  const result = data.game.result;
  const mine = played?.skaters.find((skater) => skater.personId === meId);
  const outcome =
    result && result.goalsFor != null && result.goalsAgainst != null
      ? result.goalsFor > result.goalsAgainst
        ? "win"
        : result.goalsFor < result.goalsAgainst
          ? "loss"
          : "tie"
      : null;
  const mineWords = mine
    ? mine.p === 0
      ? "No points"
      : [
          mine.g ? plural(mine.g, "goal") : "",
          mine.a ? plural(mine.a, "assist") : "",
        ]
          .filter(Boolean)
          .join(", ")
    : null;
  const skaters = [...(played?.skaters ?? [])].sort(
    (a, b) => b.p - a.p || b.g - a.g || a.name.localeCompare(b.name),
  );
  const goalieKeys = uniqueKeys(
    played?.goalies ?? [],
    (goalie) => `g-${goalie.personId ?? goalie.name}`,
  );
  const skaterKeys = uniqueKeys(
    skaters,
    (skater) => `s-${skater.personId ?? skater.name}`,
  );
  return (
    <>
      {result?.mvp || mineWords ? (
        <div className="pgame-duo">
          {result?.mvp ? (
            <div>
              <JerseyDisc
                number={result.mvpNumeral || result.mvp.slice(0, 1)}
                size={48}
              />
              <p>
                <small>MVP</small>
                <b>{result.mvp}</b>
              </p>
            </div>
          ) : null}
          {mineWords ? (
            <div>
              <JerseyDisc
                number={mine?.numeral || "You"}
                size={48}
                variant="me"
              />
              <p>
                <small>You</small>
                <b>{mineWords}</b>
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
      {outcome ? <p className="pgame-line">{RESULT_CHIRP[outcome]}</p> : null}
      {played?.goalRows?.length ? (
        <GoalTimeline
          goals={played.goalRows}
          numerals={
            new Map(
              [...played.skaters, ...played.goalies].map((p) => [
                p.name,
                p.numeral,
              ]),
            )
          }
        />
      ) : played?.goals.length ? (
        <section className="panel pgame-goals" aria-label="Goals">
          <h2>Goals</h2>
          <ul>
            {played.goals.map((goal) => (
              <li key={goal}>{goal}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {played ? (
        <IceSheet className="pgame-sheet pgame-played">
          <div className="pgame-played__head">
            <h2>
              Who played{" "}
              <span>{played.goalies.length + played.skaters.length}</span>
            </h2>
            <span className="pgame-gap3" aria-hidden="true">
              <span>G</span>
              <span>A</span>
              <span>P</span>
            </span>
          </div>
          <ul className="pgame-played__rows">
            {played.goalies.map((goalie) => {
              return (
                <li className="pgame-played__row" key={goalieKeys.get(goalie)}>
                  <PlayedWho
                    guild={guild}
                    personId={goalie.personId}
                    name={goalie.name}
                    numeral={goalie.numeral}
                    position={goalie.position}
                    me={goalie.personId === meId}
                  />
                  <span className="pgame-played__stat">
                    {plural(goalie.saves, "save")}
                    {goalie.savePct ? ` · ${goalie.savePct}` : ""}
                  </span>
                </li>
              );
            })}
            {skaters.map((skater) => {
              return (
                <li
                  className={`pgame-played__row${skater.personId === meId ? " pgame-played__row--me" : ""}`}
                  key={skaterKeys.get(skater)}
                >
                  <PlayedWho
                    guild={guild}
                    personId={skater.personId}
                    name={skater.name}
                    numeral={skater.numeral}
                    position={skater.position}
                    me={skater.personId === meId}
                  />
                  <StatFigures g={skater.g} a={skater.a} p={skater.p} />
                </li>
              );
            })}
          </ul>
        </IceSheet>
      ) : null}
    </>
  );
}

type GoalRow = NonNullable<
  NonNullable<PlayerGame["played"]>["goalRows"]
>[number];
const PERIOD_WORDS: Record<number, string> = { 1: "1st", 2: "2nd", 3: "3rd" };

/** Our goals by period, in the order they went in; a scorer is a jersey disc, name and clock. */
function GoalTimeline({
  goals,
  numerals,
}: {
  goals: GoalRow[];
  numerals: Map<string, string | null | undefined>;
}) {
  const goalKeys = uniqueKeys(goals, (goal) => `${goal.time}-${goal.scorer}`);
  const periods = [...new Set(goals.map((goal) => goal.period))].sort(
    (a, b) => (a ?? 99) - (b ?? 99),
  );
  return (
    <section className="panel pgame-timeline" aria-label="Goals by period">
      <h2>Goals</h2>
      <div className="pgame-timeline__periods">
        {periods.map((period, column) => (
          <div key={period ?? "ot"} style={{ "--k": column } as CSSProperties}>
            <h3>{period === null ? "OT" : (PERIOD_WORDS[period] ?? period)}</h3>
            <ol>
              {goals
                .filter((goal) => goal.period === period)
                .map((goal) => (
                  <li className="pgame-timeline__goal" key={goalKeys.get(goal)}>
                    <JerseyDisc
                      number={
                        numerals.get(goal.scorer) ||
                        goal.scorer.slice(0, 1).toUpperCase()
                      }
                      size={24}
                    />
                    <b className="pgame-timeline__name">{goal.scorer}</b>
                    {goal.time ? (
                      <small className="pgame-timeline__time">
                        {goal.time}
                      </small>
                    ) : null}
                    {goal.assists.length ? (
                      <small className="pgame-timeline__time">
                        {goal.assists.join(", ")}
                      </small>
                    ) : null}
                  </li>
                ))}
            </ol>
          </div>
        ))}
      </div>
    </section>
  );
}

function PlayedWho({
  guild,
  personId,
  name,
  numeral,
  position,
  me,
}: {
  guild: string;
  personId: string | null;
  name: string;
  numeral?: string | null;
  position?: string | null;
  me: boolean;
}) {
  const inner = (
    <>
      <JerseyDisc
        number={numeral || name.slice(0, 1).toUpperCase()}
        size={32}
        variant={me ? "me" : "default"}
      />
      <span className="pgame-person__text">
        <b>{name}</b>
        {position && position !== "S" ? <i>{position}</i> : null}
      </span>
    </>
  );
  return personId ? (
    <Link
      className="pgame-person__who"
      to={playerPaths.person}
      params={{ personId }}
      search={scopedSearch({}, guild)}
    >
      {inner}
    </Link>
  ) : (
    <span className="pgame-person__who">{inner}</span>
  );
}

/* The page */

/** A skater's figures: the columns stay as drawn, each figure is announced with its meaning. */
function StatFigures({
  g,
  a,
  p,
  games,
}: {
  g: number;
  a: number;
  p: number;
  games?: number;
}) {
  return (
    <span className={`pgame-gap3${games === undefined ? "" : " pgame-gap4"}`}>
      <span role="img" aria-label={goalsOf(g)}>
        {g}
      </span>
      <span role="img" aria-label={assistsOf(a)}>
        {a}
      </span>
      <b role="img" aria-label={pointsOf(p)}>
        {p}
      </b>
      {games === undefined ? null : (
        <span role="img" aria-label={counted(games, "game")}>
          {games}
        </span>
      )}
    </span>
  );
}

/** The opponent's published league lines; nothing at all when there are none. */
function OpponentLines({ opponent }: { opponent: PlayerGame["opponent"] }) {
  if (!opponent?.skaters.length) return null;
  const keys = uniqueKeys(opponent.skaters, (s) => `o-${s.name}`);
  return (
    <IceSheet className="pgame-sheet pgame-played pgame-opponent">
      <div className="pgame-played__head">
        <h2>{opponent.name}</h2>
        <span className="pgame-gap3 pgame-gap4" aria-hidden="true">
          <span>G</span>
          <span>A</span>
          <span>P</span>
          <span>GP</span>
        </span>
      </div>
      <ul className="pgame-played__rows">
        {opponent.skaters.map((skater) => (
          <li className="pgame-played__row" key={keys.get(skater)}>
            <span className="pgame-person__who pgame-opponent__name">
              {skater.name}
            </span>
            <StatFigures
              g={skater.goals}
              a={skater.assists}
              p={skater.points}
              games={skater.games}
            />
          </li>
        ))}
      </ul>
    </IceSheet>
  );
}

function Offer({ data, now }: { data: PlayerGame; now: number }) {
  const offer = data.sharpening;
  if (!offer) return null;
  return (
    <ul className="player-rows pgame-bare" aria-label="Sharpening">
      <OfferRow offer={offer} now={now} timeZone={data.game.timeZone} />
    </ul>
  );
}

function GameBody({ data }: { data: PlayerGame }) {
  const { guild } = useWorkspace();
  const me = useQuery({ ...meQuery(guild), retry: false });
  const meId = me.data?.personId ?? undefined;
  // The server's instant when the read has one; the device clock only moves it on.
  const serverNow = data.now;
  const now = useNow(serverNow);
  const row = data.game;
  const final = row.state === "final" && data.played !== null;
  const cancelled = row.state === "cancelled" || row.state === "postponed";
  const who = data.whoIsIn;
  const counts = headcountOf(data);
  const hasOffer = Boolean(data.sharpening);
  const facts = [
    data.lockerRoom ? { icon: DoorOpen, text: data.lockerRoom } : null,
    data.jersey
      ? {
          icon: Shirt,
          text: `${data.jersey === "dark" ? "Dark" : "Light"} jersey`,
        }
      : null,
    row.spot ? { icon: ListOrdered, text: row.spot } : null,
  ].filter((fact) => fact !== null);

  // A move up the waitlist, or onto the bench, is said once and the row lights.
  const place = row.waitlist?.place ?? null;
  const lastPlace = useRef(place);
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    const before = lastPlace.current;
    lastPlace.current = place;
    if (before === null || before === place) return;
    if (place === null && row.mine?.status === "in") {
      toast("Moved in. Onto the bench.");
      setFresh(true);
    } else if (place !== null && place < before)
      toast(`${ordinal(place)} on the waitlist. Stay loose.`);
  }, [place, row.mine?.status]);
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(false), 2400);
    return () => clearTimeout(timer);
  }, [fresh]);

  return (
    <div
      className={`pgame${final ? " pgame--final" : ""}${hasOffer ? "" : " pgame--bare"}${who.viewerIsSub ? " pgame--sub" : ""}`}
    >
      <div className="pgame__head">
        <HeroBlock data={data} now={now} serverNow={serverNow} />
        {facts.length ? <FactsRow items={facts} /> : null}
        {data.ask ? (
          <SubAsk data={data} now={now} />
        ) : who.viewerIsSub || final || cancelled ? null : (
          <MyBar data={data} />
        )}
      </div>
      {final ? (
        <div className="pgame__final">
          <Final data={data} meId={meId} />
        </div>
      ) : cancelled ? null : (
        <>
          <div className="pgame__who">
            <h2>Who's in</h2>
            {who.viewerIsSub ? null : <Headcounts counts={counts} />}
          </div>
          <div className="pgame__sheet">
            <Sheet data={data} meId={meId} fresh={fresh} />
          </div>
          {who.viewerIsSub ? null : (
            <div className="pgame__bench">
              <Bench who={who} meId={meId} />
              <OpponentLines opponent={data.opponent} />
            </div>
          )}
        </>
      )}
      {hasOffer ? (
        <div className="pgame__offer">
          <Offer data={data} now={now} />
        </div>
      ) : null}
    </div>
  );
}

export function GamePage() {
  const { guild } = useWorkspace();
  const { gameId } = useParams({ strict: false }) as { gameId?: string };
  const game = useQuery({
    ...gameQuery(guild, gameId ?? ""),
    enabled: Boolean(gameId),
    refetchInterval: 20_000,
  });
  const title = game.data
    ? dateShort(game.data.game.startsAt, game.data.game.timeZone)
    : "Game";
  return (
    <PlayerApp title={title}>
      {!gameId ? (
        <Empty>No game here.</Empty>
      ) : game.isPending ? (
        <PlayerLoading />
      ) : game.isError ? (
        <Failure error={game.error} retry={() => void game.refetch()} />
      ) : (
        <GameBody data={game.data} />
      )}
    </PlayerApp>
  );
}

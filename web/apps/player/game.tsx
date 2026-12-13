import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  NotebookPen,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  DUTY_NAMES,
  NO_GOALIE,
  runningLateWords,
  TIMING_CHOICES,
  WAITLIST,
} from "../../../src/copy";
import { slotTitle } from "../../../src/team/lineup-slots";
import { JerseyDisc, play, rinkPositionForSlot } from "../../brand";
import { GameFigures } from "../../brand/game-figures";
import {
  PublishedRink,
  type PublishedSlot,
} from "../../brand/published-lineup";
import { rinkPositionName } from "../../brand/rink";
import { ApiError } from "../../client";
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
  Sheet,
  toast,
} from "../../ui";
import { useWorkspace } from "../../workspace";
import {
  gameQuery,
  type PlayerGame,
  type PlayerGameRow,
  type Read,
  type Timing,
} from "./api";
import { PlayerApp, usePlayerIdentity } from "./app";
import { useGameBack } from "./game-link";
import { GameReport, OpponentLines } from "./game-report";
import { MatchContent, Matchup, PlayerPlace } from "./matchup";
import {
  answerScope,
  ClashLine,
  GameAnswer,
  GameClock,
  GuestGame,
  LateControl,
  OfferRow,
  ordinal,
  PlayerDuties,
  PlayerLoading,
  playerSearch,
  plural,
  Reconfirm,
  SubReply,
  useAnswerer,
  useGameStarted,
  useNow,
  useWrite,
  WaitlistLine,
} from "./shared";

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

const allRows = (who: WhosIn) => who.groups.flatMap((group) => group.rows);
const rowsOf = (who: WhosIn, ...keys: string[]) =>
  who.groups.filter((group) => keys.includes(group.key)).flatMap((g) => g.rows);

/* My answer, note and running late */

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
  const [seen] = useState({
    gameId: row.id,
    expectedVersion: row.mine?.version ?? null,
    expectedStartsAt: row.startsAt,
  });
  // The timing the sheet opened with: it is sent only when the player changes it here.
  const [first] = useState<Timing>(
    timingOf(row.mine?.late ?? false, row.mine?.leavesEarly ?? false),
  );
  const [timing, setTiming] = useState<Timing>(first);
  const timed = row.mine?.status !== "out";
  return (
    <Modal
      title={row.mine?.note ? "Edit note" : "Add note"}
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
            ...seen,
            note: note.trim(),
            ...(timed && timing !== first ? { timing } : {}),
          });
          if (outcome.ok) {
            onClose();
            outcome.notify("Note saved.");
          } else if (outcome.kind === "changed") onClose();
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
            maxLength={60}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        <p className="pgame-who-sees">Captains and Alternates see it.</p>
      </Form>
    </Modal>
  );
}

function MyBar({ data }: { data: PlayerGame }) {
  const row = data.game;
  const { value, busy, receipt, answer, runningLate, onTime, dialog } =
    useAnswerer(row, "inline");
  const [noting, setNoting] = useState(false);
  const receiptNode = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (receipt && receiptNode.current) play(receiptNode.current, "receipt");
  }, [receipt]);
  const open = row.state === "scheduled" || row.state === "started";
  const started = useGameStarted(row, true) || data.hero.stage === "started";
  const late = data.runningLate;
  const answered = value !== null;
  const noteButton = (
    <Button
      variant="quiet"
      aria-haspopup="dialog"
      disabled={busy !== null || !answered}
      onClick={() => setNoting(true)}
    >
      <NotebookPen size={17} aria-hidden />{" "}
      {row.mine?.note ? "Edit note" : "Add note"}
    </Button>
  );
  return (
    <section className="pgame-mine" aria-label="Your answer">
      <PlayerPlace row={row} lineup={data.hero.lineup}>
        {!started && late && !row.reconfirm && value === "in" && (
          <LateControl
            row={row}
            busy={busy === "running-late"}
            runningLate={runningLate}
            onTime={onTime}
          />
        )}
      </PlayerPlace>
      {open && !started && <WaitlistLine row={row} />}
      {open && !started ? (
        row.reconfirm ? (
          <Reconfirm row={row} />
        ) : (
          <div className="pgame-mine__bar">
            <GameAnswer value={value} busy={busy} answer={answer} />
            {noteButton}
          </div>
        )
      ) : null}
      {open && !started ? <ClashLine row={row} /> : null}
      {row.mine?.note && <p className="pgame-line">{row.mine.note}</p>}
      {open && !started && receipt ? (
        <p className="pgame-line" ref={receiptNode} aria-live="polite">
          <b>{receipt}</b>
        </p>
      ) : null}
      {noting && open && !started ? (
        <NoteModal row={row} onClose={() => setNoting(false)} />
      ) : null}
      {!started && open ? dialog : null}
    </section>
  );
}

/* Who's in */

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
    row.reconfirm ? "Awaiting confirmation" : "",
    row.late ? runningLateWords(row.lateMinutes) : "",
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
        search={playerSearch(guild)}
      >
        <JerseyDisc
          number={row.numeral}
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
  summary = false,
}: ReplyListProps & { summary?: boolean }) {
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
      {!(summary && gap) && (
        <h3>
          Goalies{" "}
          <span>
            {counts?.max ? `${counts.in} of ${counts.max}` : goalies.length}
          </span>
        </h3>
      )}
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
  const exact = slot.slot && rinkPositionForSlot(slot.slot);
  const place = exact
    ? exact === "G"
      ? slot.slot === "G1"
        ? "Starter"
        : "Backup"
      : rinkPositionName(exact)
    : position && slot.position;
  return (
    <Link
      className="pgame-lineup__slot"
      to={playerPaths.person}
      params={{ personId: slot.personId }}
      search={playerSearch(guild)}
      aria-current={slot.mine ? "true" : undefined}
    >
      <JerseyDisc
        number={slot.numeral}
        size={32}
        variant={slot.mine ? "me" : "default"}
      />
      <b className="pgame-lineup__name">{slot.name}</b>
      {place ? <i className="pgame-lineup__pos">{place}</i> : null}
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
    <div className="pgame-lineup">
      {rows.map(({ label, slots, pair }) => {
        const mine = slots.some((slot) => slot.mine);
        return (
          <div
            className={`pgame-lineup__row${mine ? " pgame-lineup__row--me" : ""}`}
            key={label}
          >
            <h3>
              {slots[0]?.slot ? slotTitle(slots[0].slot) : label}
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
    </div>
  );
}

type ReplyListProps = {
  data: PlayerGame;
  meId?: string;
  fresh: boolean;
};

function GameLineup({ lineup, who }: { lineup: LineupData; who: WhosIn }) {
  const [open, setOpen] = useState(false);
  const people = new Map(allRows(who).map((row) => [row.personId, row]));
  const players = [
    ...lineup.goalies,
    ...lineup.lines.flatMap((line) => line.slots),
  ];
  if (!players.length) return null;
  // Older responses know only the unit. Do not infer left and right from array order.
  const slots = players.flatMap((row): PublishedSlot[] => {
    if (!row.slot || !rinkPositionForSlot(row.slot)) return [];
    const person = people.get(row.personId);
    return [
      {
        slot: row.slot,
        name: row.name,
        number: row.numeral,
        mine: row.mine,
        runningLate: person?.late,
        lateMinutes: person?.lateMinutes,
      },
    ];
  });
  return (
    <section className="pgame-published" aria-label="Lineup">
      <div className="pgame-head">
        <h2>Lineup</h2>
        <span>Published</span>
      </div>
      {slots.length === players.length ? (
        <>
          <PublishedRink slots={slots} openGoal={!!who.gap} />
          <div className="pgame-head">
            <span>{plural(who.header.skaters.in, "skater")}</span>
            <Button
              variant="quiet"
              aria-haspopup="dialog"
              onClick={() => setOpen(true)}
            >
              Full lineup <ArrowUpRight aria-hidden />
            </Button>
          </div>
          {open && (
            <Sheet title="Full lineup" onClose={() => setOpen(false)}>
              <Lineup lineup={lineup} />
            </Sheet>
          )}
        </>
      ) : (
        <Lineup lineup={lineup} />
      )}
    </section>
  );
}

function ReplyList({ data, meId, fresh }: ReplyListProps) {
  const who = data.whoIsIn;
  return (
    <div className="pgame-sheet">
      <Goalies data={data} meId={meId} fresh={fresh} />
      {SKATER_GROUPS.map((key) => {
        const rows = rowsOf(who, key);
        return rows.length ? (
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
        ) : null;
      })}
      <Bench who={who} meId={meId} />
    </div>
  );
}

function Replies({
  data,
  meId,
  fresh,
  team,
}: ReplyListProps & { team: boolean }) {
  const [open, setOpen] = useState(false);
  const who = data.whoIsIn;
  const counts = data.hero.counts;
  const skaters = counts?.skaters ?? who.header.skaters;
  const goalies = counts?.goalies.in ?? who.header.goalies;
  const waitlist = counts
    ? counts.waitlist.skaters + counts.waitlist.goalies
    : rowsOf(who, "waitlist", "goalieWaitlist").length;
  const noReply = rowsOf(who, "none").length;
  const capacity =
    skaters.max && skaters.max > 0
      ? skaters.in >= skaters.max
        ? "Full bench"
        : `${plural(skaters.max - skaters.in, "skater spot")} open`
      : "";
  const facts = [
    capacity,
    team && waitlist && `${waitlist} on the waitlist`,
    team && noReply && `${noReply} with no reply`,
  ].filter(Boolean);
  const names = team && allRows(who).length > 0;
  const rinkHasGap =
    !!who.gap &&
    data.lineup?.lines.some((line) => line.slots.some((row) => row.slot));
  return (
    <section className="pgame-replies">
      <div className="pgame-head">
        <h2>Who's in</h2>
        {names && (
          <Button
            variant="quiet"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            All replies <ArrowUpRight aria-hidden />
          </Button>
        )}
      </div>
      <GameFigures
        items={[
          { label: "Skaters", value: skaters.in },
          { label: "Goalies", value: goalies },
          ...(team
            ? [
                { label: "Maybe", value: rowsOf(who, "maybe").length },
                { label: "Out", value: rowsOf(who, "out").length },
              ]
            : []),
        ]}
      />
      {!!facts.length && <p className="pgame-line">{facts.join(" · ")}</p>}
      {team &&
        !data.lineup?.goalies.length &&
        !rinkHasGap &&
        (who.gap || goalies > 0) && (
          <Goalies summary data={data} meId={meId} fresh={fresh} />
        )}
      {names && open && (
        <Sheet title="All replies" onClose={() => setOpen(false)}>
          <ReplyList data={data} meId={meId} fresh={fresh} />
        </Sheet>
      )}
    </section>
  );
}

function Bench({ who, meId }: { who: WhosIn; meId: string | undefined }) {
  const [showOut, setShowOut] = useState(false);
  const waitlist = who.groups.filter(
    (group) =>
      (group.key === "waitlist" || group.key === "goalieWaitlist") &&
      group.rows.length,
  );
  const maybe = rowsOf(who, "maybe");
  const none = rowsOf(who, "none");
  const out = rowsOf(who, "out");
  if (!waitlist.length && !maybe.length && !none.length && !out.length)
    return null;
  return (
    <div className="pgame-bench">
      {waitlist.map(({ key, rows }) => (
        <div className="pgame-group" key={key}>
          <h3>
            {key === "goalieWaitlist"
              ? "Goalie waitlist"
              : waitlist.length > 1
                ? "Skater waitlist"
                : WAITLIST}{" "}
            <span>{rows.length}</span>
          </h3>
          <ul className="pgame-people">
            {rows.map((row) => (
              <Person
                key={row.personId}
                row={row}
                meId={meId}
                place={row.place}
                position
              />
            ))}
          </ul>
        </div>
      ))}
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

function Offer({ data, now }: { data: PlayerGame; now: number }) {
  const offer = data.sharpening;
  if (!offer) return null;
  return (
    <ul className="player-rows pgame-bare" aria-label="Sharpening">
      <OfferRow offer={offer} now={now} timeZone={data.game.timeZone} />
    </ul>
  );
}

function GameBody({
  data,
  back,
}: {
  data: Read<PlayerGame>;
  back: ReturnType<typeof useGameBack>;
}) {
  const { guild } = useWorkspace();
  const me = usePlayerIdentity();
  const meId = me.data?.personId ?? undefined;
  useEffect(() => {
    if (document.activeElement === document.body)
      document.getElementById("player-matchup")?.focus({ preventScroll: true });
  }, []);
  // The server's instant when the read has one; the device clock only moves it on.
  const now = useNow(data.serverClock);
  const row = data.game;
  const final = row.state === "final";
  const cancelled = row.state === "cancelled" || row.state === "postponed";
  const who = data.whoIsIn;
  const team = !row.guest && !who.viewerIsSub && !data.ask;
  const lineup =
    team &&
    data.lineup &&
    (data.lineup.goalies.length || data.lineup.lines.length)
      ? data.lineup
      : null;
  // Without a published lineup, put replies in its place when the other column has content.
  const repliesFirst =
    team &&
    !lineup &&
    !!(data.opponent?.skaters.length || data.duties.length || data.sharpening);
  // A move up the waitlist, or onto the bench, is said once and the row lights.
  const place = row.waitlist?.place ?? null;
  const lastPlace = useRef(place);
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    const before = lastPlace.current;
    lastPlace.current = place;
    if (before === null || before === place) return;
    if (place === null && row.mine?.status === "in") {
      toast("Moved in.", "success", answerScope(guild, row.id));
      setFresh(true);
    } else if (place !== null && place < before)
      toast(
        `${ordinal(place)} on the waitlist.`,
        "success",
        answerScope(guild, row.id),
      );
  }, [place, row.mine?.status, row.id, guild]);
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(false), 2400);
    return () => clearTimeout(timer);
  }, [fresh]);

  const replies = <Replies data={data} meId={meId} fresh={fresh} team={team} />;
  return (
    <div className="pgame">
      <Matchup
        headingId="player-matchup"
        row={row}
        stage={data.hero.stage}
        lockerRoom={data.lockerRoom}
        jersey={data.jersey}
        rink={data.rink}
        showEnd
      />
      {!cancelled && (
        <MatchContent className="player-columns" personal={team}>
          {final ? (
            team && <GameReport data={data} me={me.data} />
          ) : (
            <>
              <div className="pgame-stack">
                {data.ask ? (
                  <SubReply row={row} ask={data.ask} />
                ) : row.guest ? (
                  <GuestGame row={row} />
                ) : (
                  team && <MyBar data={data} />
                )}
                {lineup && <GameLineup lineup={lineup} who={who} />}
                {repliesFirst && replies}
              </div>
              <div className="pgame-stack">
                {team && <OpponentLines data={data} />}
                {!repliesFirst && replies}
                {team && <PlayerDuties row={row} assignments={data.duties} />}
                {data.sharpening && <Offer data={data} now={now} />}
              </div>
            </>
          )}
        </MatchContent>
      )}
      {(final || cancelled) && (
        <div className="app-content pgame-return">
          <Link
            className="button button--quiet"
            to={back.to}
            params={back.params}
            search={back.search}
            replace
            aria-label={`Return to ${back.label}`}
          >
            {back.label} <ArrowRight size={18} aria-hidden />
          </Link>
        </div>
      )}
    </div>
  );
}

export function GamePage() {
  const { guild } = useWorkspace();
  const { gameId } = useParams({ strict: false }) as { gameId?: string };
  const back = useGameBack(gameId);
  const game = useQuery({
    ...gameQuery(guild, gameId ?? ""),
    enabled: Boolean(gameId),
    refetchInterval: 20_000,
  });
  return (
    <PlayerApp
      title="Game details"
      back={back}
      fullBleed={game.isSuccess}
      teamLoading={game.isLoading}
      themeTeamId={
        game.isSuccess && game.data.guildId === guild && !game.data.game.guest
          ? game.data.game.teamId
          : null
      }
      team={
        game.data && !game.data.game.guest
          ? {
              name: game.data.game.teamName,
              logo: game.data.game.teamLogo,
              color: game.data.game.teamColor,
            }
          : undefined
      }
    >
      {!gameId ? (
        <Empty>No game here.</Empty>
      ) : game.isPending ? (
        <PlayerLoading />
      ) : game.isError &&
        game.error instanceof ApiError &&
        game.error.status === 404 ? (
        <Empty
          action={
            <Link
              className="button button--primary"
              to={back.to}
              search={back.search}
              params={back.params}
              replace
            >
              Back to {back.label}
            </Link>
          }
        >
          This game is no longer available.
        </Empty>
      ) : game.isError ? (
        <Failure error={game.error} retry={() => void game.refetch()} />
      ) : (
        <GameClock value={game.data.serverClock}>
          <GameBody key={game.data.game.id} data={game.data} back={back} />
        </GameClock>
      )}
    </PlayerApp>
  );
}

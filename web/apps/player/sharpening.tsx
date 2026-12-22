import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { WALK_IN } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { Crest, SegmentTime, useChangeMotion } from "../../brand";
import type { Hollow } from "../../client";
import { playerPaths } from "../../routes";
import { zoneLabel } from "../../team/format";
import { useTourPlan } from "../../tour/context";
import {
  Badge,
  Button,
  ConfirmDialog,
  clearToasts,
  Failure,
  Field,
  Form,
  Modal,
  Panel,
  RingImage,
  SelectField,
  Sheet,
} from "../../ui";
import { useWorkspace } from "../../workspace";
import { calendarDay, calendarTime } from "../calendar/dates";
import { CalendarTime } from "../calendar/row";
import { useTeamText } from "../team-text";
import {
  type PlayerSharpening,
  type Read,
  type SharpeningHistoryRow,
  type SharpeningRequest,
  type SharpeningReservation,
  type SharpeningSession,
  sharpeningQuery,
} from "./api";
import { PlayerPage } from "./app";
import { GameDetailsLink } from "./game-link";
import {
  clock,
  dateShort,
  Fact,
  PlayerEmpty,
  PlayerLoading,
  playerSearch,
  plural,
  ReserveLayer,
  type ReserveTarget,
  Row,
  reservationScope,
  useNow,
  useTabletUp,
  useWrite,
  weekday,
  weekdayLong,
} from "./shared";
import { SkateLogSection } from "./skate-log-rows";

const NOTE_LIMIT = 200;

const catalogOf = (ids: string[]): Hollow[] =>
  HOLLOW_CATALOG.filter((hollow) => ids.includes(hollow.id));

function NextSlot({
  mine,
  timeZone,
  onChange,
  onCancel,
}: {
  mine: SharpeningReservation | undefined;
  timeZone: string;
  onChange: (target: ReserveTarget) => void;
  onCancel: (reservation: SharpeningReservation) => void;
}) {
  const slot = useChangeMotion<HTMLDivElement>(
    mine ? `${mine.sessionId}:${mine.slot}:${mine.hollowId}` : undefined,
    "receipt",
  );
  if (!mine) return null;
  return (
    <section className="player-sharp__next" aria-label="My next slot">
      <div className="player-sharp__when" ref={slot}>
        <div>
          <h2>Slot {mine.slot}</h2>
          <p>{dateShort(mine.at, timeZone)}</p>
        </div>
        <div className="player-sharp__clock">
          <span>
            <SegmentTime
              time={clock(mine.at, timeZone)}
              dateTime={new Date(mine.at * 1000).toISOString()}
            />{" "}
            {zoneLabel(timeZone, calendarDay(mine.at, timeZone))}
          </span>
          <CalendarTime startsAt={mine.at} timeZone={timeZone} visitorOnly />
        </div>
      </div>
      <ul className="player-sharp__facts">
        <li>
          Hollow <b>{mine.hollow}</b>
        </li>
        {mine.change ? <li>Hollow change, sharpened last</li> : null}
      </ul>
      <SlotButtons
        next
        reservation={mine}
        onChange={onChange}
        onCancel={onCancel}
      />
    </section>
  );
}

/** My other bookings. A lone one is a plain row; two or more share a panel. */
function AlsoBooked({
  rows,
  zone,
  now,
  onChange,
  onCancel,
}: {
  rows: SharpeningReservation[];
  zone: string;
  now: number;
  onChange: (target: ReserveTarget) => void;
  onCancel: (reservation: SharpeningReservation) => void;
}) {
  const list = (
    <ul className="player-rows">
      {rows.map((row) => (
        <Row
          key={`${row.sessionId}:${row.slot}`}
          day={{ startsAt: row.at, timeZone: zone, now }}
        >
          <CalendarTime
            className="player-row__title"
            startsAt={row.at}
            timeZone={zone}
          />
          <p className="player-facts">
            <Fact>Slot {row.slot}</Fact>
            <Fact>Hollow {row.hollow}</Fact>
          </p>
          <SlotButtons
            reservation={row}
            onChange={onChange}
            onCancel={onCancel}
          />
        </Row>
      ))}
    </ul>
  );
  if (rows.length === 1) return list;
  return (
    <Panel title="Also booked" className="player-sharp__panel">
      {list}
    </Panel>
  );
}

function SlotButtons({
  next,
  reservation,
  onChange,
  onCancel,
}: {
  next?: boolean;
  reservation: SharpeningReservation;
  onChange: (target: ReserveTarget) => void;
  onCancel: (reservation: SharpeningReservation) => void;
}) {
  if (!reservation.canChange && !reservation.canCancel) return null;
  return (
    <div
      className="player-actions"
      data-tour={
        next
          ? reservation.canChange && reservation.canCancel
            ? "player-reservation"
            : reservation.canChange
              ? "player-change-only"
              : "player-cancel-only"
          : undefined
      }
    >
      {reservation.canChange ? (
        <Button
          variant="ink"
          onClick={() =>
            onChange({
              sessionId: reservation.sessionId,
              startsAt: reservation.startsAt,
              at: reservation.at,
              hollow: reservation.hollowId,
            })
          }
        >
          Change
        </Button>
      ) : null}
      {reservation.canCancel ? (
        <Button onClick={() => onCancel(reservation)}>Cancel</Button>
      ) : null}
    </div>
  );
}

function bookable(session: SharpeningSession, now: number) {
  return (
    !session.closed &&
    !session.full &&
    (session.opensAt === null || session.opensAt <= now)
  );
}

function SessionRow({
  highlight,
  session,
  now,
  timeZone,
  registered,
  onReserve,
}: {
  highlight: boolean;
  session: SharpeningSession;
  now: number;
  timeZone: string;
  registered: boolean;
  onReserve: (target: ReserveTarget) => void;
}) {
  const waiting = session.opensAt !== null && session.opensAt > now;
  const blocked = !bookable(session, now) || !registered;
  const game = moduleOn(useWorkspace(), "team") ? session.game : null;
  const description =
    session.description === weekday(session.startsAt, timeZone) ||
    session.description === weekdayLong(session.startsAt, timeZone)
      ? null
      : session.description;
  return (
    <Row
      day={{ startsAt: session.startsAt, timeZone, now }}
      className="player-sharp__opening"
      muted={blocked}
      action={
        <Button
          variant="ink"
          data-tour={highlight ? "player-reserve" : undefined}
          disabled={blocked}
          onClick={() =>
            onReserve({
              sessionId: session.id,
              startsAt: session.startsAt,
            })
          }
        >
          Reserve
        </Button>
      }
    >
      {game ? (
        <GameDetailsLink
          className="player-teams"
          origin="sharpening"
          gameId={game.id}
        >
          <Crest
            team={{
              name: game.teamName,
              logoUrl: game.teamLogo,
              colour: game.teamColor,
            }}
            size={22}
            decorative
          />
          <b>{game.name}</b>
          {game.opponent ? (
            <Crest
              team={{
                name: game.opponent,
                logoUrl: game.opponentLogo,
                colour: game.opponentColor,
              }}
              size={22}
              decorative
            />
          ) : null}
        </GameDetailsLink>
      ) : null}
      <CalendarTime
        className={game ? "player-row__note" : "player-row__title"}
        startsAt={session.startsAt}
        timeZone={timeZone}
      />
      <p className="player-facts">
        {description && <Fact>{description}</Fact>}
        {waiting && session.opensAt ? (
          <Fact>
            <span>
              Opens {weekday(session.opensAt, timeZone)}{" "}
              {calendarTime({ startsAt: session.opensAt, timeZone }).local}
              <CalendarTime
                startsAt={session.opensAt}
                timeZone={timeZone}
                visitorOnly
              />
            </span>
          </Fact>
        ) : session.closed || session.full ? (
          <Fact>
            <Badge>{session.closed ? "Closed" : "Full"}</Badge>
          </Fact>
        ) : (
          <Fact>{plural(session.free, "slot")} left</Fact>
        )}
      </p>
    </Row>
  );
}

function HistoryRow({
  row,
  timeZone,
}: {
  row: SharpeningHistoryRow;
  timeZone: string;
}) {
  const sharpened = row.outcome === "sharpened";
  return (
    <Row
      day={{ startsAt: row.at, timeZone }}
      action={
        <Badge tone={sharpened ? "success" : "neutral"}>
          {sharpened ? "Sharpened" : "Not sharpened"}
        </Badge>
      }
    >
      <p className="player-row__title">{row.hollow}</p>
      <p className="player-facts">
        {[
          row.sessionId.startsWith("manual:") ? WALK_IN : null,
          clock(row.at, timeZone),
          row.passes ? plural(row.passes, "pass", "passes") : null,
        ]
          .filter((fact): fact is string => Boolean(fact))
          .map((fact) => (
            <Fact key={fact}>{fact}</Fact>
          ))}
      </p>
    </Row>
  );
}

function RequestRow({
  request,
  timeZone,
  busy,
  onWithdraw,
}: {
  request: SharpeningRequest;
  timeZone: string;
  busy: string | null;
  onWithdraw: (request: SharpeningRequest) => void;
}) {
  const key = `withdraw:${request.hollowId}`;
  return (
    <li className="player-sharp__request">
      <div>
        <p className="player-row__title">Requested {request.hollow}</p>
        <p className="player-facts">
          {[request.note, dateShort(request.createdAt, timeZone)]
            .filter((fact): fact is string => Boolean(fact))
            .map((fact) => (
              <Fact key={fact}>{fact}</Fact>
            ))}
        </p>
      </div>
      <Button disabled={busy === key} onClick={() => onWithdraw(request)}>
        Withdraw
      </Button>
    </li>
  );
}

/** Ask for a hollow that is not stocked. The note goes to the Sharpeners. */
function RequestLayer({
  options,
  onClose,
}: {
  options: PlayerSharpening["hollows"];
  onClose: () => void;
}) {
  const wide = useTabletUp();
  const { busy, write } = useWrite();
  const [hollow, setHollow] = useState("");
  const [note, setNote] = useState("");
  const sharing = useTeamText();
  const form = "player-request";
  const working = busy !== null;
  const footer = (
    <>
      <Button onClick={onClose} disabled={working}>
        Go back
      </Button>
      <Button type="submit" form={form} variant="primary" disabled={working}>
        Request hollow
      </Button>
    </>
  );
  const body = (
    <Form
      id={form}
      className="player-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!(await sharing.allow(note))) return;
        const outcome = await write("request", "request-hollow", {
          hollow,
          note: note.trim(),
        });
        if (!outcome.ok) return;
        outcome.notify(
          `Requested ${options.find((entry) => entry.id === hollow)?.label ?? hollow}.`,
        );
        onClose();
      }}
    >
      <SelectField
        label="Hollow"
        options={options.map((entry) => ({
          value: entry.id,
          label: entry.label,
        }))}
        value={hollow}
        onValueChange={setHollow}
        empty="Choose hollow"
        required
      />
      <Field label="Note" suffix={`${note.length}/${NOTE_LIMIT}`}>
        <textarea
          name="note"
          rows={3}
          maxLength={NOTE_LIMIT}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>
      <p className="player-sharp__session">Sharpeners see your note.</p>
      {sharing.dialog}
    </Form>
  );
  return wide ? (
    <Modal
      title="Request hollow"
      onClose={onClose}
      busy={working}
      footer={footer}
    >
      {body}
    </Modal>
  ) : (
    <Sheet
      title="Request hollow"
      onClose={onClose}
      busy={working}
      footer={footer}
    >
      {body}
    </Sheet>
  );
}

function Body({ data }: { data: Read<PlayerSharpening> }) {
  const now = useNow(data.serverClock, 30_000);
  const zone = data.timeZone;
  const { guild } = useWorkspace();
  const { busy, write } = useWrite();
  const [target, setTarget] = useState<ReserveTarget | null>(null);
  const [cancelling, setCancelling] = useState<SharpeningReservation | null>(
    null,
  );
  const [requesting, setRequesting] = useState(false);
  const [refusal, setRefusal] = useState<Error | null>(null);
  const reservations = [...data.reservations].sort((a, b) => a.at - b.at);
  const [mine, ...later] = reservations;
  const booked = new Set(reservations.map((row) => row.sessionId));
  const sessions = data.sessions
    .filter((session) => !booked.has(session.id) && !session.mine)
    .sort((a, b) => a.startsAt - b.startsAt);
  const split =
    data.registered &&
    (sessions.length > 0 || (mine && data.history.length > 0));
  const requested = new Set(data.requests.map((row) => row.hollowId));
  const requestable = data.hollows.filter(
    (hollow) => !hollow.available && !requested.has(hollow.id),
  );
  const available = catalogOf(
    data.hollows.filter((hollow) => hollow.available).map((h) => h.id),
  );
  const existing =
    mine && (mine.canChange || mine.canCancel) ? mine : undefined;
  const opening =
    !existing && available.length
      ? sessions.find((session) => bookable(session, now))
      : undefined;
  useTourPlan(
    "strideSlot",
    !data.registered
      ? { steps: [] }
      : existing
        ? {
            subject: existing.sessionId,
            steps: [
              existing.canChange && existing.canCancel
                ? "player-reservation"
                : existing.canChange
                  ? "player-change-only"
                  : "player-cancel-only",
            ],
          }
        : opening && (!target || target.sessionId === opening.id)
          ? {
              subject: opening.id,
              steps: [
                "player-reserve",
                "player-slot-time",
                "player-slot-hollow",
              ],
            }
          : { steps: [] },
  );
  const saved = data.saved?.id ?? data.current?.id ?? "";
  const skates = [
    {
      label: data.saved || !data.current ? "Hollow" : "On skates",
      value: data.saved ?? data.current,
    },
  ];
  if (data.saved && data.current && data.current.id !== data.saved.id)
    skates.push({ label: "On skates", value: data.current });

  function openReservation(row: ReserveTarget) {
    clearToasts(reservationScope(guild, row.sessionId));
    setTarget(row);
  }

  function openCancellation(row: SharpeningReservation) {
    clearToasts(reservationScope(guild, row.sessionId));
    setRefusal(null);
    setCancelling(row);
  }

  async function cancel(reservation: SharpeningReservation) {
    const outcome = await write("cancel", "cancel-reservation", {
      sessionId: reservation.sessionId,
      slot: reservation.slot,
    });
    if (!outcome.ok) {
      if (outcome.kind === "failed") setRefusal(new Error(outcome.message));
      else setCancelling(null);
      return;
    }
    setCancelling(null);
    outcome.notify(
      `Cancelled slot ${reservation.slot}, ${dateShort(reservation.at, zone)}.`,
    );
  }

  async function withdraw(request: SharpeningRequest) {
    const outcome = await write(
      `withdraw:${request.hollowId}`,
      "withdraw-request",
      { hollow: request.hollowId },
    );
    if (outcome.ok) outcome.notify(`Withdrew ${request.hollow}.`);
  }

  return (
    <div
      className={split ? "player-sharp player-sharp--split" : "player-sharp"}
    >
      <div className="player-sharp__side">
        {data.registered ? (
          <NextSlot
            mine={mine}
            timeZone={zone}
            onChange={openReservation}
            onCancel={openCancellation}
          />
        ) : (
          <PlayerEmpty
            action={
              <Link
                className="button button--primary"
                to={playerPaths.profile}
                search={playerSearch(guild)}
              >
                Register
              </Link>
            }
          >
            You’re not registered yet.
          </PlayerEmpty>
        )}
        {later.length ? (
          <AlsoBooked
            rows={later}
            zone={zone}
            now={now}
            onChange={openReservation}
            onCancel={openCancellation}
          />
        ) : null}
        {data.registered ? (
          <>
            <Panel
              title="My skates"
              className="player-sharp__panel player-sharp__skates"
            >
              <ul className="player-rows">
                {skates.map(({ label, value }) => {
                  const ring = HOLLOW_CATALOG.find(
                    (entry) => entry.id === value?.id,
                  );
                  return (
                    <li className="player-sharp__hollow" key={label}>
                      <span>{label}</span>
                      {value ? (
                        <b>
                          {ring && <RingImage ring={ring} size={30} />}
                          {value.label}
                        </b>
                      ) : (
                        <span className="player-sharp__unknown">Not set</span>
                      )}
                    </li>
                  );
                })}
                {data.requests.map((request) => (
                  <RequestRow
                    key={request.hollowId}
                    request={request}
                    timeZone={zone}
                    busy={busy}
                    onWithdraw={withdraw}
                  />
                ))}
              </ul>
              {requestable.length > 0 && (
                <Button
                  variant="quiet"
                  aria-haspopup="dialog"
                  onClick={() => setRequesting(true)}
                >
                  <Plus size={17} aria-hidden />
                  Request hollow
                </Button>
              )}
            </Panel>
            <SkateLogSection data={data} />
          </>
        ) : null}
      </div>
      <div className="player-sharp__main">
        {sessions.length ? (
          <Panel title="Sessions" className="player-sharp__panel">
            <ul className="player-rows">
              {sessions.map((session) => (
                <SessionRow
                  key={session.id}
                  highlight={opening === session}
                  session={session}
                  now={now}
                  timeZone={zone}
                  registered={data.registered}
                  onReserve={openReservation}
                />
              ))}
            </ul>
          </Panel>
        ) : data.registered && !mine ? (
          <PlayerEmpty>No sessions open.</PlayerEmpty>
        ) : null}
        {data.history.length ? (
          <Panel
            title="History"
            className="player-sharp__panel player-sharp__history"
          >
            <ul className="player-rows">
              {data.history.slice(0, 12).map((row) => (
                <HistoryRow
                  key={`${row.sessionId}:${row.at}`}
                  row={row}
                  timeZone={zone}
                />
              ))}
            </ul>
          </Panel>
        ) : null}
      </div>
      {target ? (
        <ReserveLayer
          target={target}
          available={available}
          saved={target.hollow ?? saved}
          onSkates={data.current?.id ?? null}
          timeZone={zone}
          onClose={() => setTarget(null)}
        />
      ) : null}
      {cancelling ? (
        <ConfirmDialog
          title={`Cancel slot ${cancelling.slot}?`}
          confirm="Cancel slot"
          cancel="Keep slot"
          tone="danger"
          busy={busy === "cancel"}
          error={refusal}
          onClose={() => setCancelling(null)}
          onConfirm={() => void cancel(cancelling)}
        >
          <p>
            <CalendarTime startsAt={cancelling.at} timeZone={zone} showDate />
          </p>
        </ConfirmDialog>
      ) : null}
      {requesting ? (
        <RequestLayer
          options={requestable}
          onClose={() => setRequesting(false)}
        />
      ) : null}
    </div>
  );
}

export function SharpeningPage() {
  const { guild } = useWorkspace();
  const read = useQuery({ ...sharpeningQuery(guild), retry: false });
  return (
    <PlayerPage title="Sharpening" sign="skates">
      {read.error ? (
        <Failure error={read.error} retry={() => void read.refetch()} />
      ) : read.data ? (
        <Body data={read.data} />
      ) : (
        <PlayerLoading rows={3} />
      )}
    </PlayerPage>
  );
}

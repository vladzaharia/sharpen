import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { WALK_IN } from "../../../src/copy";
import { HOLLOW_CATALOG } from "../../../src/hollows";
import { Crest, motionClass, play } from "../../brand";
import type { Hollow } from "../../client";
import { playerPaths } from "../../routes";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Field,
  Form,
  Modal,
  Panel,
  SelectField,
  Sheet,
  toast,
} from "../../ui";
import { scopedSearch, useWorkspace } from "../../workspace";
import {
  type PlayerSharpening,
  type SharpeningHistoryRow,
  type SharpeningRequest,
  type SharpeningReservation,
  type SharpeningSession,
  sharpeningQuery,
} from "./api";
import { PlayerApp } from "./app";
import {
  clock,
  dateShort,
  Fact,
  PlayerLoading,
  plural,
  ReserveLayer,
  Row,
  useNow,
  useTabletUp,
  useWrite,
  weekday,
} from "./shared";
import "./css/sharpening.css";

const RESERVED_CHIRP = "Fresh edges.";
const HISTORY_CHIRP = "Edges like day one.";
const NOTE_LIMIT = 200;

/** What the reserve layer needs to know about a session. */
type Target = {
  sessionId: string;
  startsAt: number;
  /** The hollow already booked, when this is a change. */
  hollow?: string;
};

const catalogOf = (ids: string[]): Hollow[] =>
  HOLLOW_CATALOG.filter((hollow) => ids.includes(hollow.id));

function NextSlot({
  mine,
  timeZone,
  onChange,
  onCancel,
  fresh,
}: {
  mine: SharpeningReservation | undefined;
  timeZone: string;
  onChange: (target: Target) => void;
  onCancel: (reservation: SharpeningReservation) => void;
  fresh: boolean;
}) {
  const card = useRef<HTMLElement>(null);
  const first = useRef(true);
  const key = mine ? `${mine.sessionId}:${mine.slot}` : "";
  // A booking that just landed pops in; the first paint is the page's own entrance.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (key && card.current && fresh) play(card.current, "pop");
  }, [key, fresh]);
  if (!mine)
    return (
      <Empty>
        <b>No sharpening booked.</b> Your edges have opinions.
      </Empty>
    );
  return (
    <section
      ref={card}
      className="player-sharp__next"
      aria-label="My next slot"
    >
      <div className="player-sharp__when">
        <p>{dateShort(mine.at, timeZone)}</p>
        <p className="player-sharp__clock">{clock(mine.at, timeZone)}</p>
      </div>
      <ul className="player-sharp__facts">
        <li>Slot {mine.slot}</li>
        <li>Hollow {mine.hollow}</li>
        {mine.change ? <li>Hollow change, sharpened last</li> : null}
      </ul>
      <SlotButtons reservation={mine} onChange={onChange} onCancel={onCancel} />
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
  onChange: (target: Target) => void;
  onCancel: (reservation: SharpeningReservation) => void;
}) {
  const list = (
    <ul className="player-rows">
      {rows.map((row) => (
        <Row
          key={`${row.sessionId}:${row.slot}`}
          day={{ startsAt: row.at, timeZone: zone, now }}
        >
          <p className="player-row__title">{clock(row.at, zone)}</p>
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
    <Panel
      title="Also booked"
      className={`${motionClass.enter} player-sharp__panel`}
    >
      {list}
    </Panel>
  );
}

function SlotButtons({
  reservation,
  onChange,
  onCancel,
}: {
  reservation: SharpeningReservation;
  onChange: (target: Target) => void;
  onCancel: (reservation: SharpeningReservation) => void;
}) {
  if (!reservation.canChange && !reservation.canCancel) return null;
  return (
    <div className="player-sharp__buttons">
      {reservation.canChange ? (
        <Button
          onClick={() =>
            onChange({
              sessionId: reservation.sessionId,
              startsAt: reservation.startsAt,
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

function SessionRow({
  session,
  now,
  timeZone,
  registered,
  onReserve,
}: {
  session: SharpeningSession;
  now: number;
  timeZone: string;
  registered: boolean;
  onReserve: (target: Target) => void;
}) {
  const { guild } = useWorkspace();
  const waiting = session.opensAt !== null && session.opensAt > now;
  const blocked = session.closed || session.full || waiting || !registered;
  const game = session.game;
  const facts = [
    game ? clock(session.startsAt, timeZone) : null,
    session.description,
    waiting && session.opensAt
      ? `Opens ${weekday(session.opensAt, timeZone)} ${clock(session.opensAt, timeZone)}`
      : session.closed || session.full
        ? null
        : `${plural(session.free, "slot")} left`,
  ].filter(Boolean);
  return (
    <Row
      day={{ startsAt: session.startsAt, timeZone, now }}
      muted={blocked}
      action={
        <span className="player-sharp__act">
          {session.closed ? (
            <Badge>Closed</Badge>
          ) : session.full ? (
            <Badge>Full</Badge>
          ) : null}
          <Button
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
        </span>
      }
    >
      {game ? (
        <Link
          className="player-teams"
          to={playerPaths.game}
          params={{ gameId: game.id }}
          search={scopedSearch({}, guild)}
        >
          <Crest
            team={{ name: game.teamName, logoUrl: game.teamLogo }}
            size={22}
            decorative
          />
          <b>{game.name}</b>
          {game.opponent ? (
            <Crest
              team={{ name: game.opponent, logoUrl: game.opponentLogo }}
              size={22}
              decorative
            />
          ) : null}
        </Link>
      ) : (
        <p className="player-row__title">{clock(session.startsAt, timeZone)}</p>
      )}
      <p className="player-facts">
        {facts.map((fact) => (
          <Fact key={fact}>{fact}</Fact>
        ))}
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
        const outcome = await write("request", "request-hollow", {
          hollow,
          note: note.trim(),
        });
        if (!outcome.ok) return;
        toast(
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

function Body({ data }: { data: PlayerSharpening }) {
  const now = useNow(data.now, 30_000);
  const zone = data.timeZone;
  const { guild } = useWorkspace();
  const { busy, write } = useWrite();
  const [target, setTarget] = useState<Target | null>(null);
  const [cancelling, setCancelling] = useState<SharpeningReservation | null>(
    null,
  );
  const [requesting, setRequesting] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [refusal, setRefusal] = useState<Error | null>(null);
  const reservations = [...data.reservations].sort((a, b) => a.at - b.at);
  const [mine, ...later] = reservations;
  const booked = new Set(reservations.map((row) => row.sessionId));
  const sessions = data.sessions
    .filter((session) => !booked.has(session.id) && !session.mine)
    .sort((a, b) => a.startsAt - b.startsAt);
  const requested = new Set(data.requests.map((row) => row.hollowId));
  const requestable = data.hollows.filter(
    (hollow) => !hollow.available && !requested.has(hollow.id),
  );
  const available = catalogOf(
    data.hollows.filter((hollow) => hollow.available).map((h) => h.id),
  );
  const saved = data.saved?.id ?? data.current?.id ?? "";
  const skates = [
    { label: "Hollow", value: data.saved?.label },
    { label: "On skates", value: data.current?.label },
  ];
  const sharpened = data.history.some((row) => row.outcome === "sharpened");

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
    toast(
      `Cancelled slot ${reservation.slot}, ${dateShort(reservation.at, zone)}.`,
    );
  }

  async function withdraw(request: SharpeningRequest) {
    const outcome = await write(
      `withdraw:${request.hollowId}`,
      "withdraw-request",
      { hollow: request.hollowId },
    );
    if (outcome.ok) toast(`Withdrew ${request.hollow}.`);
  }

  return (
    <div className="player-sharp">
      <div className="player-sharp__side">
        {data.registered ? (
          <div className={motionClass.enter}>
            <NextSlot
              mine={mine}
              timeZone={zone}
              onChange={setTarget}
              onCancel={(row) => {
                setRefusal(null);
                setCancelling(row);
              }}
              fresh={fresh}
            />
          </div>
        ) : (
          <div className={motionClass.enter}>
            <Empty
              action={
                <Link
                  className="button button--primary"
                  to={playerPaths.profile}
                  search={scopedSearch({}, guild)}
                >
                  Register
                </Link>
              }
            >
              You’re not registered yet.
            </Empty>
          </div>
        )}
      </div>
      <div className="player-sharp__main">
        {later.length ? (
          <AlsoBooked
            rows={later}
            zone={zone}
            now={now}
            onChange={setTarget}
            onCancel={(reservation) => {
              setRefusal(null);
              setCancelling(reservation);
            }}
          />
        ) : null}
        {sessions.length ? (
          <Panel
            title="Sessions"
            className={`${motionClass.enter} player-sharp__panel`}
          >
            <ul className="player-rows">
              {sessions.map((session) => (
                <SessionRow
                  key={session.id}
                  session={session}
                  now={now}
                  timeZone={zone}
                  registered={data.registered}
                  onReserve={setTarget}
                />
              ))}
            </ul>
          </Panel>
        ) : (
          <Empty>No sessions open.</Empty>
        )}
        {data.registered ? (
          <Panel
            title="My skates"
            className={`${motionClass.enter} player-sharp__panel`}
            actions={
              requestable.length ? (
                <Button onClick={() => setRequesting(true)}>
                  Request hollow
                </Button>
              ) : null
            }
          >
            <ul className="player-rows">
              {skates.map((row) => (
                <li className="player-sharp__hollow" key={row.label}>
                  <span>{row.label}</span>
                  {row.value ? (
                    <b>{row.value}</b>
                  ) : (
                    <span className="player-sharp__unknown">Not set</span>
                  )}
                </li>
              ))}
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
          </Panel>
        ) : null}
        {data.history.length ? (
          <Panel
            title="History"
            className={`${motionClass.enter} player-sharp__panel`}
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
            {sharpened ? (
              <p className="player-chirp player-sharp__chirp">
                {HISTORY_CHIRP}
              </p>
            ) : null}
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
          onReserved={(startsAt) => {
            setFresh(true);
            toast(
              `Reserved ${weekday(startsAt, zone)} ${clock(startsAt, zone)}. ${RESERVED_CHIRP}`,
            );
          }}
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
            {dateShort(cancelling.at, zone)}, {clock(cancelling.at, zone)}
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
    <PlayerApp title="Sharpening">
      {read.error ? (
        <Failure error={read.error} retry={() => void read.refetch()} />
      ) : read.data ? (
        <Body data={read.data} />
      ) : (
        <PlayerLoading rows={3} />
      )}
    </PlayerApp>
  );
}

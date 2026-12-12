import { Temporal } from "@js-temporal/polyfill";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import {
  EVENT_ADD,
  EVENT_ADDED,
  EVENT_BAD_DATE,
  EVENT_CANCEL,
  EVENT_CANCEL_DONE,
  EVENT_CANCEL_TITLE,
  EVENT_CANCELLED_BADGE,
  EVENT_DATE_LABEL,
  EVENT_EDIT,
  EVENT_EDIT_ROW,
  EVENT_END_AFTER,
  EVENT_END_LABEL,
  EVENT_KEEP,
  EVENT_KIND,
  EVENT_NO_MESSAGE,
  EVENT_PLACE_LABEL,
  EVENT_SAVE,
  EVENT_SAVED,
  EVENT_START_LABEL,
  EVENT_TITLE_LABEL,
  EVENT_TO_SEND,
  EVENT_WHO,
  eventCancelledElsewhere,
  eventChanged,
  eventChangedCancel,
  eventTimeFold,
  eventTimeGap,
} from "../../../src/copy";
import type { TeamEvent } from "../../../src/team/events";
import { DayBlock } from "../../brand";
import { ApiError, get, post } from "../../client";
import { clock, dayLabel, zoneLabel } from "../../team/format";
import {
  Badge,
  Button,
  ConfirmDialog,
  Failure,
  Field,
  Form,
  Notice,
  Sheet,
  toast,
} from "../../ui";
import { useOfflineQueue } from "../queue";
import type { Op } from "../queue-store";
import { retryRead, useToday } from "./data";
import { todayKey } from "./game-actions";
import { classifyGameday, sendFresh } from "./ops";

export type { TeamEvent };

type Read = {
  events: TeamEvent[];
  timeZone: string;
  csrf: string;
};
type Fields = {
  title: string;
  place: string;
  date: string;
  start: string;
  end: string;
};
type EventPayload =
  | ({ action: "event-add"; team: string } & Fields)
  | ({
      action: "event-edit";
      team: string;
      eventId: string;
      expectedVersion: number;
    } & Fields)
  | {
      action: "event-cancel";
      team: string;
      eventId: string;
      expectedVersion: number;
    };
type Answer =
  | { saved: true; changed: boolean; current: TeamEvent | null }
  | { conflict: { current: TeamEvent; by: string | null; at: number } };
type Saved =
  | { kind: "saved" | "queued" }
  | { kind: "refused"; message: string; field?: string }
  | { kind: "conflict"; current: TeamEvent; by: string | null };
type Layer =
  | { kind: "add" }
  | {
      kind: "edit";
      id: string;
      draft?: Fields;
      version?: number;
      notice?: string;
    }
  | { kind: "cancel"; id: string };

/** An event as the list draws it: what the server holds with what waits to be sent laid over it. */
export type EventRow = { event: TeamEvent; pending: boolean };

const HORIZON_DAYS = 740;
const FORM = "gd-event";

const zoned = (seconds: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000).toZonedDateTimeISO(
    zone,
  );

/** An event's start and end as the local date and clock times the form holds. */
const fieldsOf = (event: TeamEvent, zone: string): Fields => ({
  title: event.title,
  place: event.place,
  date: zoned(event.startsAt, zone).toPlainDate().toString(),
  start: zoned(event.startsAt, zone)
    .toPlainTime()
    .toString({ smallestUnit: "minute" }),
  end: zoned(event.endsAt, zone)
    .toPlainTime()
    .toString({ smallestUnit: "minute" }),
});

type Times =
  | { ok: true; startsAt: number; endsAt: number }
  | { ok: false; field: "date" | "start" | "end"; message: string };

/** One local clock time on a date, in the team's zone; a time that does not exist or happens twice is refused. */
function instantOf(
  date: string,
  time: string,
  zone: string,
  field: "start" | "end",
): { ok: true; at: number } | Extract<Times, { ok: false }> {
  let local: Temporal.PlainDateTime;
  try {
    local = Temporal.PlainDateTime.from(`${date}T${time}`, {
      overflow: "reject",
    });
  } catch {
    return { ok: false, field: "date", message: EVENT_BAD_DATE };
  }
  try {
    return {
      ok: true,
      at: local.toZonedDateTime(zone, { disambiguation: "reject" })
        .epochMilliseconds,
    };
  } catch {
    const day = local.toPlainDate().toLocaleString("en-US", {
      month: "short",
      day: "numeric",
    });
    const first = local.toZonedDateTime(zone, { disambiguation: "earlier" });
    const gap = Temporal.PlainDateTime.compare(first.toPlainDateTime(), local);
    return {
      ok: false,
      field,
      message: gap !== 0 ? eventTimeGap(day) : eventTimeFold(day),
    };
  }
}

/** The start and end of an event on one date, in epoch seconds. */
export function eventTimes(
  fields: Pick<Fields, "date" | "start" | "end">,
  zone: string,
): Times {
  const start = instantOf(fields.date, fields.start, zone, "start");
  if (!start.ok) return start;
  const end = instantOf(fields.date, fields.end, zone, "end");
  if (!end.ok) return end;
  if (end.at <= start.at)
    return { ok: false, field: "end", message: EVENT_END_AFTER };
  return {
    ok: true,
    startsAt: start.at / 1000,
    endsAt: end.at / 1000,
  };
}

/** The server's list with each queued change laid over it, so an offline change shows at once as waiting. */
export function withQueued(
  events: TeamEvent[],
  ops: Op[],
  zone: string,
  team: string,
): EventRow[] {
  const rows = new Map<string, EventRow>(
    events.map((event) => [event.id, { event, pending: false }]),
  );
  for (const op of ops) {
    const payload = op.payload as EventPayload;
    if (payload.team !== team) continue;
    if (payload.action === "event-add") {
      const times = eventTimes(payload, zone);
      // The server names the event with the op's id; once it is saved the server's row stands in.
      if (!rows.has(op.opId) && times.ok)
        rows.set(op.opId, {
          pending: true,
          event: {
            id: op.opId,
            teamId: team,
            title: payload.title.trim(),
            place: payload.place.trim(),
            note: "",
            startsAt: times.startsAt,
            endsAt: times.endsAt,
            cancelled: false,
            version: 0,
          },
        });
      continue;
    }
    const row = rows.get(payload.eventId);
    if (!row || row.event.version !== payload.expectedVersion) continue;
    if (payload.action === "event-cancel") {
      rows.set(payload.eventId, {
        pending: true,
        event: { ...row.event, cancelled: true },
      });
      continue;
    }
    const times = eventTimes(payload, zone);
    if (times.ok)
      rows.set(payload.eventId, {
        pending: true,
        event: {
          ...row.event,
          title: payload.title.trim(),
          place: payload.place.trim(),
          startsAt: times.startsAt,
          endsAt: times.endsAt,
        },
      });
  }
  return [...rows.values()].sort((a, b) => a.event.startsAt - b.event.startsAt);
}

const put = (before: Read | undefined, event: TeamEvent) =>
  before && {
    ...before,
    events: [
      ...before.events.filter((item) => item.id !== event.id),
      event,
    ].sort((a, b) => a.startsAt - b.startsAt || (a.id < b.id ? -1 : 1)),
  };

/** The wire field a refusal names, as the form's field. */
const fieldOf = (field?: string) =>
  field === "time" || field === "pick" ? "start" : field;

/** What one event row says under its title: the kind, when, and where. */
const meta = (event: TeamEvent, zone: string) =>
  [
    EVENT_KIND,
    `${clock(event.startsAt, zone)} – ${clock(event.endsAt, zone)}`,
    event.place,
  ]
    .filter(Boolean)
    .join(" · ");

/** One event in the list of games: a day, the title, and what the person may do with it. */
export function EventItem({
  row,
  zone,
  onEdit,
}: {
  row: EventRow;
  zone: string;
  onEdit: () => void;
}) {
  const { event, pending } = row;
  return (
    <li className="gd-game gd-event" data-off={event.cancelled || undefined}>
      <span className="gd-game-main">
        <DayBlock
          weekday={dayLabel(event.startsAt, zone).slice(0, 3)}
          date={zoned(event.startsAt, zone).day}
        />
        <span className="gd-game-body">
          <strong>{event.title}</strong>
          <small>{meta(event, zone)}</small>
        </span>
      </span>
      <span className="gd-game-end">
        {pending && <Badge>{EVENT_TO_SEND}</Badge>}
        {event.cancelled && !pending && <Badge>{EVENT_CANCELLED_BADGE}</Badge>}
        {!event.cancelled && (
          <Button
            disabled={pending}
            aria-label={`${EVENT_EDIT} ${event.title}`}
            onClick={onEdit}
          >
            {EVENT_EDIT_ROW}
          </Button>
        )}
      </span>
    </li>
  );
}

/** The add and edit form of an event, in a sheet. What was typed stays through a refusal and a conflict. */
function EventSheet({
  mode,
  zone,
  start,
  version: first,
  notice: told,
  save,
  onClose,
  onCancel,
}: {
  mode: "add" | "edit";
  zone: string;
  start: Fields;
  version: number;
  notice?: string;
  save: (fields: Fields, version: number) => Promise<Saved>;
  onClose: () => void;
  onCancel?: () => void;
}) {
  const [fields, setFields] = useState(start);
  const [version, setVersion] = useState(first);
  const [notice, setNotice] = useState(told ?? null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{
    message: string;
    field?: string;
  } | null>(null);
  const on = (field: string) =>
    failure?.field === field ? failure.message : null;
  const set = (field: keyof Fields) => (event: { target: { value: string } }) =>
    setFields({ ...fields, [field]: event.target.value });

  async function submit() {
    const times = eventTimes(fields, zone);
    if (!times.ok) {
      setFailure({ field: times.field, message: times.message });
      return;
    }
    setBusy(true);
    setFailure(null);
    const outcome = await save(fields, version);
    setBusy(false);
    if (outcome.kind === "refused")
      setFailure({ message: outcome.message, field: fieldOf(outcome.field) });
    else if (outcome.kind === "conflict") {
      // The list behind has the server's event; what was typed stays and goes out on its version.
      setVersion(outcome.current.version);
      setNotice(eventChanged(outcome.by));
    } else onClose();
  }
  const known = ["title", "place", "date", "start", "end"];
  return (
    <Sheet
      title={mode === "add" ? EVENT_ADD : EVENT_EDIT}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button type="submit" form={FORM} variant="primary" disabled={busy}>
            {mode === "add" ? EVENT_ADD : EVENT_SAVE}
          </Button>
          {onCancel && (
            <Button variant="danger" disabled={busy} onClick={onCancel}>
              {EVENT_CANCEL}
            </Button>
          )}
        </>
      }
    >
      <Form
        id={FORM}
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {notice && <Notice tone="warning">{notice}</Notice>}
        <Field label={EVENT_TITLE_LABEL} error={on("title")}>
          <input
            required
            maxLength={80}
            autoComplete="off"
            value={fields.title}
            onChange={set("title")}
          />
        </Field>
        <div className="gd-event-times">
          <Field label={EVENT_DATE_LABEL} error={on("date")}>
            <input
              type="date"
              required
              value={fields.date}
              onChange={set("date")}
            />
          </Field>
          <Field
            label={EVENT_START_LABEL}
            error={on("start")}
            suffix={zoneLabel(zone, fields.date || undefined)}
          >
            <input
              type="time"
              required
              value={fields.start}
              onChange={set("start")}
            />
          </Field>
          <Field label={EVENT_END_LABEL} error={on("end")}>
            <input
              type="time"
              required
              value={fields.end}
              onChange={set("end")}
            />
          </Field>
        </div>
        <Field label={EVENT_PLACE_LABEL} error={on("place")}>
          <input
            maxLength={80}
            autoComplete="off"
            value={fields.place}
            onChange={set("place")}
          />
        </Field>
        <p className="gd-contact-who">{EVENT_WHO}</p>
        {failure && !known.includes(failure.field ?? "") && (
          <Notice tone="error">{failure.message}</Notice>
        )}
      </Form>
    </Sheet>
  );
}

/** Cancel an event: which one, and that nobody is messaged. */
function CancelEvent({
  event,
  zone,
  save,
  onClose,
}: {
  event: TeamEvent;
  zone: string;
  save: () => Promise<Saved>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  return (
    <ConfirmDialog
      title={EVENT_CANCEL_TITLE}
      confirm={EVENT_CANCEL}
      cancel={EVENT_KEEP}
      tone="danger"
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={() => {
        setBusy(true);
        setError(null);
        void save().then((outcome) => {
          setBusy(false);
          if (outcome.kind === "refused") setError(new Error(outcome.message));
          else onClose();
        });
      }}
    >
      <div className="gd-cancel-game">
        <DayBlock
          weekday={dayLabel(event.startsAt, zone).slice(0, 3)}
          date={zoned(event.startsAt, zone).day}
        />
        <span>
          <strong>{event.title}</strong>
          <small>{meta(event, zone)}</small>
        </span>
      </div>
      <p className="gd-told">{EVENT_NO_MESSAGE}</p>
    </ConfirmDialog>
  );
}

/**
 * A team's events for Home's list: the read, the queue their changes go through, and the sheets.
 * A change made online waits for the answer; offline it is kept, shown as waiting, and sent when the network is back.
 */
export function useTeamEvents({
  guild,
  team,
  timeZone,
}: {
  guild: string;
  team: string;
  timeZone: string;
}) {
  const client = useQueryClient();
  const today = useToday(guild);
  const key = useMemo(
    () => [...todayKey(guild), "events", team],
    [guild, team],
  );
  const read = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => {
      const from = Math.floor(
        Temporal.Now.zonedDateTimeISO(timeZone).startOfDay().epochMilliseconds /
          1000,
      );
      return get<Read>("/api/gameday/bench/events", {
        guild,
        values: { team, from, to: from + HORIZON_DAYS * 86400 },
        signal,
      });
    },
    refetchOnMount: "always",
    retry: retryRead,
  });
  const csrf = useRef("");
  const token = read.data?.csrf ?? today.data?.csrf;
  if (token) csrf.current = token;
  const viewer = today.data?.viewer?.discordId ?? "";
  const [layer, setLayer] = useState<Layer | null>(null);
  const layerRef = useRef<Layer | null>(null);
  layerRef.current = layer;
  /** Saves waiting on an answer here; a conflict then goes to the sheet that sent it. */
  const active = useRef(0);

  const postOp = useCallback(
    (payload: object, opId: string, signal?: AbortSignal) =>
      sendFresh(
        () =>
          post<Answer>(
            "/api/gameday/bench/events",
            guild,
            csrf.current,
            { ...payload, requestId: opId },
            signal,
          ),
        async () => {
          const fresh = await read.refetch();
          if (fresh.data?.csrf) csrf.current = fresh.data.csrf;
        },
      ),
    [guild, read],
  );
  const offline = useOfflineQueue<Answer>(
    "gameday-events",
    `${guild}:${viewer}`,
    postOp,
    {
      classify: classifyGameday,
      onResult(op, result) {
        const payload = op.payload as EventPayload;
        if ("conflict" in result) {
          const { current, by } = result.conflict;
          client.setQueryData<Read>(key, (before) => put(before, current));
          // Nothing is waiting on this answer (it was queued): bring back what was typed on the server's version.
          if (active.current === 0) {
            if (current.cancelled) toast(eventCancelledElsewhere(by), "error");
            else if (payload.action !== "event-edit")
              toast(eventChangedCancel(by), "error");
            else if (layerRef.current) toast(eventChanged(by), "error");
            else
              setLayer({
                kind: "edit",
                id: payload.eventId,
                draft: payload,
                version: current.version,
                notice: eventChanged(by),
              });
          }
          return;
        }
        if (result.current)
          client.setQueryData<Read>(key, (before) =>
            put(before, result.current as TeamEvent),
          );
        toast(
          payload.action === "event-add"
            ? EVENT_ADDED
            : payload.action === "event-cancel"
              ? EVENT_CANCEL_DONE
              : EVENT_SAVED,
        );
        void client.invalidateQueries({ queryKey: key });
      },
      onDrop(_op, error) {
        toast((error as Error).message, "error");
        void client.invalidateQueries({ queryKey: key });
      },
      onHold(op, error) {
        toast((error as Error).message, "error");
        void offline.queue.remove([op.opId]);
      },
    },
    Boolean(csrf.current && viewer),
  );

  const send = useCallback(
    async (payload: EventPayload): Promise<Saved> => {
      active.current += 1;
      try {
        const answer = await offline.queue.send(payload);
        if (!answer) return { kind: "queued" };
        if ("conflict" in answer)
          return {
            kind: "conflict",
            current: answer.conflict.current,
            by: answer.conflict.by,
          };
        return { kind: "saved" };
      } catch (error) {
        return {
          kind: "refused",
          message: (error as Error).message,
          field: (error as { field?: string }).field,
        };
      } finally {
        active.current -= 1;
      }
    },
    [offline.queue],
  );

  const denied =
    read.error instanceof ApiError && read.error.status === 403
      ? read.error
      : null;
  const rows = useMemo(() => {
    if (denied) return [];
    const now = Date.now() / 1000;
    return withQueued(
      read.data?.events ?? [],
      offline.ops,
      timeZone,
      team,
    ).filter((row) => row.event.endsAt >= now);
  }, [denied, read.data, offline.ops, timeZone, team]);

  const target = (id: string) => rows.find((row) => row.event.id === id)?.event;
  const event = layer && layer.kind !== "add" ? target(layer.id) : undefined;
  let layers: ReactNode = null;
  if (layer?.kind === "add")
    layers = (
      <EventSheet
        mode="add"
        zone={timeZone}
        start={{ title: "", place: "", date: "", start: "", end: "" }}
        version={0}
        save={(fields) => send({ action: "event-add", team, ...fields })}
        onClose={() => setLayer(null)}
      />
    );
  else if (layer?.kind === "edit" && event)
    layers = (
      <EventSheet
        key={`${event.id}:${layer.version ?? "open"}`}
        mode="edit"
        zone={timeZone}
        start={layer.draft ?? fieldsOf(event, timeZone)}
        version={layer.version ?? event.version}
        notice={layer.notice}
        save={(fields, version) =>
          send({
            action: "event-edit",
            team,
            eventId: event.id,
            expectedVersion: version,
            ...fields,
          })
        }
        onClose={() => setLayer(null)}
        onCancel={() => setLayer({ kind: "cancel", id: event.id })}
      />
    );
  else if (layer?.kind === "cancel" && event)
    layers = (
      <CancelEvent
        event={event}
        zone={timeZone}
        save={async () => {
          const outcome = await send({
            action: "event-cancel",
            team,
            eventId: event.id,
            expectedVersion: event.version,
          });
          if (outcome.kind === "conflict")
            toast(eventChangedCancel(outcome.by), "error");
          return outcome;
        }}
        onClose={() => setLayer(null)}
      />
    );
  return {
    rows,
    denied: Boolean(denied),
    failure:
      read.error || (!read.data && read.isPaused) ? (
        <Failure
          error={denied ?? new Error("Couldn’t load events.")}
          retry={() => void read.refetch()}
        />
      ) : null,
    add: () => setLayer({ kind: "add" }),
    edit: (id: string) => setLayer({ kind: "edit", id }),
    layers: denied ? null : layers,
  };
}

import { Temporal } from "@js-temporal/polyfill";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import {
  EVENT_ADDED,
  EVENT_CANCEL,
  EVENT_CANCEL_DONE,
  EVENT_CANCELLED_BADGE,
  EVENT_EDIT,
  EVENT_EDIT_ROW,
  EVENT_KEEP,
  EVENT_KIND,
  EVENT_NO_MESSAGE,
  EVENT_SAVED,
  EVENT_TO_SEND,
  eventCancelledElsewhere,
  eventChanged,
  eventChangedCancel,
} from "../../../src/copy";
import type { TeamEvent } from "../../../src/team/events";
import { DayBlock } from "../../brand";
import { ApiError, get } from "../../client";
import {
  type ServerClock,
  serverNowMs,
  useSessionClock,
} from "../../session-clock";
import { dayLabel } from "../../team/format";
import {
  Badge,
  Button,
  ConfirmDialog,
  clearToasts,
  Failure,
  toast,
} from "../../ui";
import { usePageDetail } from "../../use-page-search";
import { calendarDay, calendarTime } from "../calendar/dates";
import { useOfflineQueue } from "../queue";
import { CancelEntry, ChangeEvent } from "./change-event";
import { retryRead, todayKey } from "./data";
import { refreshEvents, useEventGrant, viewerKey } from "./event-access";
import {
  type EventPayload,
  type EventRow,
  eventChanges,
  type Fields,
  fieldsOf,
  type ListedEvent,
  type Saved,
  withQueued,
} from "./event-model";
import {
  type EventRange,
  type EventWindow,
  eventWindow,
  overlaps,
  saveInWindow,
} from "./event-range";
import { AttachEvent, EventReplies } from "./event-relations";
import { EventSheet } from "./event-sheet";
import {
  classifyTeamWrite,
  type Game,
  privateGameUnavailable,
  type Viewer,
} from "./ops";
import { usePlayers } from "./players-read";
import { useReviews } from "./queue-reviews";
import { type QueueSession, useRallyQueues } from "./queues";

export { refreshEvents } from "./event-access";
export { eventTimes, withQueued } from "./event-model";
export type { EventRow, TeamEvent };

type Read = {
  window: EventWindow;
  events: ListedEvent[];
  guildId: string;
  viewer: Viewer;
  mayManage: boolean;
};
type Answer =
  | { saved: true; changed: boolean; current: TeamEvent | null }
  | { conflict: { current: TeamEvent; by: string | null; at: number } };
type Layer =
  | { kind: "add" | "link" }
  | { kind: "edit"; event: TeamEvent }
  | { kind: "cancel"; event: TeamEvent };

const HORIZON_DAYS = 740;

const zoned = (seconds: number, zone: string) =>
  Temporal.Instant.fromEpochMilliseconds(seconds * 1000).toZonedDateTimeISO(
    zone,
  );

/** What one event row says under its title: the kind, when, and where. */
const meta = (event: TeamEvent, zone: string) =>
  [
    EVENT_KIND,
    calendarTime({
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      timeZone: zone,
    }).local,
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
      title={`Cancel ${event.title}?`}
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
      <p className="gd-told">It cannot be restored. {EVENT_NO_MESSAGE}</p>
    </ConfirmDialog>
  );
}

type EventDraft = {
  team: string;
  id: string;
  draft: Fields;
  version: number;
  notice: string;
};

export function useEventQueue(session: QueueSession) {
  const { guild, viewer, team } = session;
  const client = useQueryClient();
  const scope = `${guild}:${viewer?.discordId}`;
  const receipt = (id: string) => `event:${scope}:${id}`;
  const refused = (id: string, error: unknown) => {
    clearToasts(receipt(id));
    if (privateGameUnavailable(error))
      void client.invalidateQueries({ queryKey: todayKey(guild), exact: true });
    if ((error as { field?: string })?.field === "gameId")
      void client.invalidateQueries({
        queryKey: [...todayKey(guild), "calendar", id],
      });
    void refreshEvents(client, guild, id);
  };
  const drafts = useReviews<EventDraft>(
    `sharpen-queue:gameday-events:${scope}:review`,
  );
  const offline = useOfflineQueue<Answer>(
    "gameday-events",
    scope,
    (payload, requestId, signal) =>
      session.post<Answer>(
        "/api/gameday/bench/events",
        { ...payload, requestId },
        signal,
      ),
    {
      classify: classifyTeamWrite,
      beforeReplay: drafts.load,
      async onResult(op, result, awaiting) {
        const payload = op.payload as EventPayload;
        const key = viewerKey(guild, payload.team, viewer);
        const current =
          "conflict" in result ? result.conflict.current : result.current;
        if (current && current.teamId === payload.team)
          client.setQueriesData<Read>(
            { queryKey: key },
            (before) =>
              before && {
                ...before,
                events: saveInWindow(before.events, current, before.window),
              },
          );
        await refreshEvents(client, guild, payload.team);
        if ("conflict" in result) {
          // A waiting form owns its draft. A replayed draft waits for its own team's list.
          if (awaiting && team === payload.team) return;
          const { current, by } = result.conflict;
          if (
            current.cancelled ||
            payload.action !== "event-edit" ||
            !("date" in payload)
          ) {
            if (team === payload.team)
              toast(
                current.cancelled
                  ? eventCancelledElsewhere(by)
                  : payload.action === "event-cancel"
                    ? eventChangedCancel(by)
                    : "The event changed. Check the link again.",
                "error",
              );
          } else
            await drafts.save(offline.store, op, {
              team: payload.team,
              id: payload.eventId,
              draft: {
                title: payload.title,
                place: payload.place,
                date: payload.date,
                start: payload.start,
                end: payload.end,
                endDate: payload.endDate,
                gameId: payload.gameId,
              },
              version: current.version,
              notice: eventChanged(by),
            });
          return;
        }
        if (team === payload.team)
          toast(
            payload.action === "event-add"
              ? EVENT_ADDED
              : payload.action === "event-cancel"
                ? EVENT_CANCEL_DONE
                : EVENT_SAVED,
            "success",
            receipt(payload.team),
          );
      },
      onDrop(op, error) {
        const { team: id } = op.payload as EventPayload;
        refused(id, error);
        if (id === team) toast((error as Error).message, "error");
      },
      onHold(op, error) {
        const { team: id } = op.payload as EventPayload;
        if (id === team) toast((error as Error).message, "error");
        if (privateGameUnavailable(error)) refused(id, error);
      },
    },
    session.ready,
  );
  const send = async (payload: EventPayload): Promise<Saved> => {
    clearToasts(receipt(payload.team));
    try {
      const result = await offline.queue.send(payload);
      if (!result) return { kind: "queued" };
      if ("conflict" in result)
        return {
          kind: "conflict",
          current: result.conflict.current,
          by: result.conflict.by,
        };
      return { kind: "saved" };
    } catch (error) {
      refused(payload.team, error);
      return {
        kind: "refused",
        message: (error as Error).message,
        field: (error as { field?: string }).field,
      };
    }
  };
  return { offline, drafts, send };
}

/** Game reads already contain their authorized gathering summaries. Open the
 * named reply list or the team picker only while a captain needs it. */
export function useTeamEvents({
  guild,
  team,
  timeZone,
  serverClock,
  range,
  game,
  onSaved,
}: {
  guild: string;
  team: string;
  timeZone: string;
  serverClock?: ServerClock;
  range?: EventRange;
  game?: Game;
  onSaved?: (day: string) => void;
}) {
  const {
    events: { offline, drafts, send },
    viewer,
    team: activeTeam,
  } = useRallyQueues();
  const [chosen, setChosen] = useState<Layer | null>(null);
  const detail = usePageDetail("replies");
  const when =
    game && detail.value
      ? game.events?.find(
          (event) =>
            event.id === detail.value &&
            event.teamId === team &&
            event.gameId === game.id &&
            !event.cancelled,
        )
      : undefined;
  const read = useQuery({
    queryKey: [
      ...viewerKey(guild, team, viewer),
      timeZone,
      ...(range
        ? [range.from, range.to]
        : game
          ? [
              game.id,
              when?.id,
              when?.startsAt,
              when?.endsAt,
              when?.version,
              when?.counts,
            ]
          : []),
    ],
    enabled:
      activeTeam === team &&
      (!game || chosen?.kind === "link" || Boolean(when)),
    queryFn: async ({ signal }) => {
      const from =
        zoned(serverNowMs(serverClock) / 1000, timeZone).startOfDay()
          .epochMilliseconds / 1000;
      const window = range
        ? eventWindow(range, timeZone)
        : when
          ? { from: when.startsAt, to: when.endsAt }
          : {
              from: game ? Math.min(from, game.startsAt - 86400) : from,
              to: from + HORIZON_DAYS * 86400,
            };
      const data = await get<Omit<Read, "window">>(
        "/api/gameday/bench/events",
        { guild, values: { team, ...window }, signal },
      );
      if (
        data.guildId !== guild ||
        data.viewer?.discordId !== viewer.discordId ||
        data.viewer?.personId !== viewer.personId
      )
        throw new ApiError("Sign in again.", 401);
      if (!data.mayManage)
        throw new ApiError("Captains and Alternates only.", 403);
      return { ...data, window };
    },
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: retryRead,
  });
  const denied = !useEventGrant(guild, team, read.error) || activeTeam !== team;
  const busy =
    read.isLoading ||
    (read.isFetching && (Boolean(game) || !read.isFetchedAfterMount));
  const available = denied || busy ? undefined : read.data;
  const now = useSessionClock([], timeZone, serverClock, true);
  const rows = useMemo(() => {
    if (denied) return [];
    const bounds = range && (available?.window ?? eventWindow(range, timeZone));
    const all = withQueued(
      game?.events ?? available?.events ?? [],
      offline.ops,
      timeZone,
      team,
    );
    return all.filter(({ event }) =>
      game
        ? event.gameId === game.id && (!event.game || event.game.id === game.id)
        : bounds
          ? overlaps(event, bounds)
          : event.endsAt >= now,
    );
  }, [denied, game, range, available, offline.ops, timeZone, team, now]);
  const target = (id: string) =>
    rows.find(
      (row) => row.event.id === id && !row.pending && !row.event.cancelled,
    )?.event;
  const replies = detail.value ? target(detail.value) : undefined;
  const review =
    chosen || replies
      ? undefined
      : drafts.records.find(
          ({ payload }) => payload.team === team && target(payload.id),
        );
  const draft = review?.payload;
  const event =
    chosen?.kind === "edit"
      ? chosen.event
      : draft
        ? target(draft.id)
        : undefined;
  const setLayer = (next: Layer | null) => {
    if (review) void drafts.remove(offline.store, review.opId);
    setChosen(next);
  };
  const close = () => setLayer(null);
  const save = async (fields: Fields, base?: TeamEvent): Promise<Saved> => {
    const outcome = await send(
      base
        ? {
            ...eventChanges(fields, {
              ...fieldsOf(base, timeZone),
              gameId: base.gameId,
            }),
            action: "event-edit",
            team,
            eventId: base.id,
            expectedVersion: base.version,
          }
        : { action: "event-add", team, ...eventChanges(fields) },
    );
    if (outcome.kind === "saved" || outcome.kind === "queued")
      onSaved?.(fields.date);
    return outcome;
  };
  const failure =
    read.error || (!available && read.isPaused) ? (
      <Failure
        error={(denied && read.error) || new Error("Couldn’t load events.")}
        retry={() => void read.refetch()}
      />
    ) : null;
  const players = usePlayers(guild, team, !!replies);
  const roster = players.data?.groups.flatMap((group) => group.players);
  let layers: ReactNode = null;
  if (chosen?.kind === "add" || event) {
    const form = {
      guild,
      event,
      current: event && target(event.id),
      zone: timeZone,
      today: calendarDay(now, timeZone),
      draft: draft?.draft,
      version: draft?.version,
      notice: draft?.notice,
      save,
      onClose: close,
    };
    const key = review?.opId ?? event?.id ?? "add";
    layers = range ? (
      event && <ChangeEvent key={key} {...form} />
    ) : (
      <EventSheet
        key={key}
        {...form}
        game={game}
        onCancel={(event) => setLayer({ kind: "cancel", event })}
      />
    );
  } else if (chosen?.kind === "cancel") {
    const { event } = chosen;
    const Cancel = range ? CancelEntry : CancelEvent;
    layers = (
      <Cancel
        event={event}
        zone={timeZone}
        onClose={close}
        save={async () => {
          const result = await send({
            action: "event-cancel",
            team,
            eventId: event.id,
            expectedVersion: event.version,
          });
          if (result.kind === "conflict")
            toast(eventChangedCancel(result.by), "error");
          return result;
        }}
      />
    );
  } else if (game && chosen?.kind === "link") {
    const candidates = withQueued(
      available?.events ?? [],
      offline.ops,
      timeZone,
      team,
    ).filter(
      ({ event, pending }) =>
        !pending &&
        !event.cancelled &&
        event.gameId !== game.id &&
        event.endsAt > now,
    );
    layers = (
      <AttachEvent
        game={game}
        choices={candidates}
        busy={busy}
        failure={failure}
        onClose={close}
        onAdd={() => setLayer({ kind: "add" })}
        attach={(event) =>
          send({
            action: "event-edit",
            team,
            eventId: event.id,
            expectedVersion: event.version,
            gameId: game.id,
            confirmGameStartsAt: game.startsAt,
          })
        }
      />
    );
  } else if (replies) {
    const listing = available?.events.find(
      (e) =>
        e.teamId === team &&
        e.id === replies.id &&
        e.gameId === replies.gameId &&
        !e.cancelled,
    );
    layers = (
      <EventReplies
        guild={guild}
        event={replies}
        players={roster}
        listing={listing}
        busy={busy || read.isFetching}
        failure={failure}
        onClose={detail.close}
      />
    );
  }
  const pendingLink =
    game &&
    offline.ops.some(({ payload }) => {
      const edit = payload as EventPayload;
      return (
        edit.action === "event-edit" &&
        edit.team === team &&
        edit.gameId !== undefined &&
        (edit.gameId === game.id ||
          game.events?.some(
            (event) => event.teamId === team && event.id === edit.eventId,
          )) &&
        !rows.some(({ event }) => event.id === edit.eventId)
      );
    });
  return {
    rows,
    busy,
    denied,
    failure,
    pendingLink,
    add: () => setLayer({ kind: game ? "link" : "add" }),
    edit: (id: string) => {
      const event = target(id);
      if (event) setLayer({ kind: "edit", event });
    },
    cancel: (id: string) => {
      const event = target(id);
      if (event) setLayer({ kind: "cancel", event });
    },
    /** The game has moved and the event stays where it is. */
    keep: async (id: string): Promise<Saved | undefined> => {
      const event = target(id);
      if (!event?.game) return;
      return send({
        action: "event-edit",
        team,
        eventId: event.id,
        expectedVersion: event.version,
        gameId: event.game.id,
        confirmGameStartsAt: event.game.startsAt,
      });
    },
    /** The write behind the calendar's own sheet, which adds every kind. */
    save,
    replies: (id: string) => {
      const event = target(id);
      if (event) {
        if (!game) void read.refetch();
        detail.open(event.id);
      }
    },
    layers: denied ? null : layers,
  };
}

import { Temporal } from "@js-temporal/polyfill";
import { Unlink } from "lucide-react";
import { useId, useState } from "react";
import {
  EVENT_ADD,
  EVENT_CANCEL,
  EVENT_DATE_LABEL,
  EVENT_EDIT,
  EVENT_END_LABEL,
  EVENT_PLACE_LABEL,
  EVENT_SAVE,
  EVENT_START_LABEL,
  EVENT_TITLE_LABEL,
  EVENT_WHO,
  eventCancelledElsewhere,
  eventChanged,
  OPPONENT_FALLBACK,
} from "../../../src/copy";
import type { EventGame, TeamEvent } from "../../../src/team/events";
import { clock, dayLabel, zoneLabel } from "../../team/format";
import { Button, Failure, Field, Form, Notice, Sheet } from "../../ui";
import { useCalendarGames } from "./data";
import {
  afterGame,
  eventTimes,
  type Fields,
  fieldsOf,
  reviewReason,
  type Saved,
} from "./event-model";
import { type Game, privateGameUnavailable } from "./ops";
import { useRallyQueues } from "./queues";

type Fixture = Pick<
  EventGame,
  "id" | "kind" | "startsAt" | "status" | "timeZone"
> & { opponent: string | null; rink?: string };

export function fixtureLabel(game: Fixture) {
  const name =
    game.kind === "practice" ? "Practice" : game.opponent || OPPONENT_FALLBACK;
  return [
    name,
    dayLabel(game.startsAt, game.timeZone),
    clock(game.startsAt, game.timeZone),
    game.rink,
    game.status === "cancelled"
      ? "Cancelled"
      : game.status === "postponed"
        ? "Postponed"
        : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Limit the game picker to one authorized calendar window. A selected game
 * keeps its own date when the event moves outside that window. */
function GamePicker({
  guild,
  date,
  selected,
  error,
  choose,
}: {
  guild: string;
  date: string;
  selected?: Fixture | null;
  error?: string | null;
  choose: (game: Fixture | null) => void;
}) {
  const { team, viewer } = useRallyQueues();
  const [otherDay, setOtherDay] = useState<string>();
  const day = Temporal.PlainDate.from(otherDay || date);
  const read = useCalendarGames(guild, team, viewer, {
    from: day.subtract({ days: 27 }).toString(),
    to: day.add({ days: 28 }).toString(),
  });
  const waiting = read.isFetching && !read.isFetchedAfterMount;
  const games = new Map<string, Fixture>();
  if (selected) games.set(selected.id, selected);
  if (!waiting && !privateGameUnavailable(read.error)) {
    for (const game of read.data?.games ?? []) games.set(game.id, game);
  }
  return (
    <>
      <Field label="Game" error={error}>
        <select
          value={selected?.id ?? ""}
          onChange={(event) => {
            const id = event.target.value;
            if (id === "find") setOtherDay(date);
            else choose(games.get(id) ?? null);
          }}
        >
          <option value="">No game</option>
          {[...games.values()].map((game) => (
            <option key={game.id} value={game.id}>
              {fixtureLabel(game)}
            </option>
          ))}
          {otherDay === undefined && (
            <option value="find">Find another date…</option>
          )}
        </select>
      </Field>
      {otherDay !== undefined && (
        <Field label="Game date">
          <input
            type="date"
            value={otherDay}
            onChange={(e) => setOtherDay(e.target.value)}
          />
        </Field>
      )}
      {read.error && (
        <Failure
          error={new Error("Couldn’t load games.")}
          retry={() => void read.refetch()}
        />
      )}
    </>
  );
}

const fieldOf = (field?: string) =>
  field === "time" || field === "pick" ? "start" : field;

const known = ["title", "place", "date", "start", "endDate", "end", "gameId"];

/** Keep the draft and its base version together through polls and refusals.
 * A link has its own clock. A normal text edit never accepts a moved game. */
export function EventSheet({
  guild,
  zone,
  today,
  day,
  game,
  event,
  draft,
  version,
  notice: initialNotice,
  save,
  onClose,
  onCancel,
}: {
  guild: string;
  zone: string;
  today: string;
  day?: string;
  game?: Game;
  event?: TeamEvent;
  draft?: Fields;
  version?: number;
  notice?: string;
  save: (fields: Fields, base?: TeamEvent) => Promise<Saved>;
  onClose: () => void;
  onCancel: (event: TeamEvent) => void;
}) {
  const form = useId();
  const [base, setBase] = useState(
    event && { ...event, version: version ?? event.version },
  );
  const [fields, setFields] = useState<Fields>(
    () =>
      draft ??
      (event
        ? fieldsOf(event, zone)
        : game
          ? afterGame(game.endsAt, zone)
          : {
              title: "",
              place: "",
              date: day ?? "",
              start: "",
              endDate: day ?? "",
              end: "",
            }),
  );
  const [selected, setSelected] = useState<Fixture | null>(() => {
    if (draft?.gameId === null) return null;
    const source = game && {
      id: game.id,
      startsAt: game.startsAt,
      status: game.status,
      kind: game.kind,
      opponent: String(game.opponent ?? ""),
      timeZone: game.timeZone,
      rink: String(game.rink ?? ""),
    };
    if (draft?.gameId && draft.gameId === game?.id) return source ?? null;
    return event ? (event.game ?? null) : (source ?? null);
  });
  const [notice, setNotice] = useState(initialNotice);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{
    message: string;
    field?: string;
  } | null>(null);
  const on = (field: string) =>
    failure?.field === field ? failure.message : null;
  const set = (field: keyof Fields) => (e: { target: { value: string } }) => {
    const value = e.target.value;
    const sameDate = !fields.endDate || fields.endDate === fields.date;
    setFields({
      ...fields,
      [field]: value,
      ...(field === "date" && sameDate && { endDate: value }),
    });
  };
  const reason = reviewReason(base?.game);
  const moved = reason?.endsWith(" moved") && selected?.id === base?.gameId;
  const original = base && fieldsOf(base, zone);
  const changedTime =
    original &&
    (fields.date !== original.date ||
      fields.start !== original.start ||
      (fields.endDate ?? fields.date) !== original.endDate ||
      fields.end !== original.end);
  const action = event ? EVENT_SAVE : EVENT_ADD;

  async function submit(unlink = false, keep = false) {
    const times = eventTimes(fields, zone);
    if (!times.ok && !unlink) {
      setFailure(times);
      return;
    }
    const link = unlink ? null : selected;
    const gameId = link?.id ?? null;
    const changed = gameId !== (base?.gameId ?? null);
    const confirm = link && (changed || (moved && (keep || changedTime)));
    const values = unlink && original ? original : fields;
    setBusy(true);
    setFailure(null);
    const result = await save(
      {
        ...values,
        gameId: changed || confirm ? gameId : undefined,
        confirmGameStartsAt: confirm ? link.startsAt : undefined,
      },
      base,
    );
    setBusy(false);
    if (result.kind === "refused") {
      setFailure({ message: result.message, field: fieldOf(result.field) });
    } else if (result.kind === "conflict") {
      setNotice(
        result.current.cancelled
          ? eventCancelledElsewhere(result.by)
          : eventChanged(result.by),
      );
      setBase(result.current);
      if (!changed || unlink) setSelected(result.current.game ?? null);
    } else onClose();
  }

  return (
    <Sheet
      title={event ? EVENT_EDIT : EVENT_ADD}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button
            type="submit"
            form={form}
            variant="primary"
            disabled={busy || base?.cancelled}
          >
            {action}
          </Button>
          {base ? (
            <Button
              variant="danger"
              disabled={busy || base.cancelled}
              onClick={() => onCancel(base)}
            >
              {EVENT_CANCEL}
            </Button>
          ) : (
            <Button disabled={busy} onClick={onClose}>
              Cancel
            </Button>
          )}
        </>
      }
    >
      <Form
        id={form}
        className="stack gd-event-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {notice && <Notice tone="warning">{notice}</Notice>}
        {reason && (
          <Notice tone="warning">{reason} · Check the event time</Notice>
        )}
        <Field
          label={
            game?.team ? `Title · ${game.team.name} members` : EVENT_TITLE_LABEL
          }
          error={on("title")}
        >
          <input
            required
            maxLength={80}
            autoComplete="off"
            value={fields.title}
            onChange={set("title")}
          />
        </Field>
        <Field label={EVENT_PLACE_LABEL} error={on("place")}>
          <input
            maxLength={80}
            autoComplete="off"
            value={fields.place}
            onChange={set("place")}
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
            label={`${EVENT_START_LABEL} · ${zoneLabel(zone, fields.date || undefined)}`}
            error={on("start")}
          >
            <input
              type="time"
              required
              value={fields.start}
              onChange={set("start")}
            />
          </Field>
          <Field label="End date" error={on("endDate")}>
            <input
              type="date"
              required
              value={fields.endDate ?? fields.date}
              onChange={set("endDate")}
            />
          </Field>
          <Field
            label={`${EVENT_END_LABEL} · ${zoneLabel(zone, fields.endDate || undefined)}`}
            error={on("end")}
          >
            <input
              type="time"
              required
              value={fields.end}
              onChange={set("end")}
            />
          </Field>
        </div>
        <GamePicker
          guild={guild}
          date={fields.date || today}
          selected={selected}
          choose={setSelected}
          error={on("gameId")}
        />
        {moved && !changedTime && (
          <Button
            disabled={busy || base?.cancelled}
            onClick={() => void submit(false, true)}
          >
            Keep event time
          </Button>
        )}
        {base?.gameId && (
          <Button
            variant="quiet"
            disabled={busy || base.cancelled}
            onClick={() => void submit(true)}
          >
            <Unlink size={16} aria-hidden /> Unlink from game
          </Button>
        )}
        {!game?.team && <p className="gd-contact-who">{EVENT_WHO}</p>}
        {failure && !known.includes(failure.field ?? "") && (
          <Notice tone="error">{failure.message}</Notice>
        )}
      </Form>
    </Sheet>
  );
}

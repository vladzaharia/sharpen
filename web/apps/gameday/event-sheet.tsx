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
import {
  Button,
  Failure,
  Field,
  Form,
  Notice,
  Sheet,
  TextField,
} from "../../ui";
import { useTeamText } from "../team-text";
import { useCalendarGames } from "./data";
import { useEventGrant } from "./event-access";
import {
  afterGame,
  eventTimes,
  type Fields,
  fieldsOf,
  reviewReason,
  type Saved,
} from "./event-model";
import type { Game } from "./ops";
import { useRallyQueues } from "./queues";

type Fixture = Pick<
  EventGame,
  "id" | "kind" | "startsAt" | "status" | "timeZone"
> & { opponent: string; rink?: string };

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
function useGamePicker({
  guild,
  date,
  selected,
  live,
  error,
  choose,
}: {
  guild: string;
  date: string;
  selected: Fixture | null;
  live?: Fixture | null;
  error?: string | null;
  choose: (game: Fixture | null) => void;
}) {
  const { team, viewer } = useRallyQueues();
  const [otherDay, setOtherDay] = useState<string>();
  const day = Temporal.PlainDate.from(safeDate(otherDay) || date);
  const read = useCalendarGames(guild, team, viewer, {
    from: day.subtract({ days: 27 }).toString(),
    to: day.add({ days: 28 }).toString(),
  });
  const waiting = read.isFetching && !read.isFetchedAfterMount;
  const games = new Map<string, Fixture>();
  if (selected) games.set(selected.id, selected);
  const denied = !useEventGrant(guild, team, read.error);
  if (!waiting && !denied) {
    for (const game of read.data?.games ?? []) games.set(game.id, game);
  }
  if (live && live.id === selected?.id)
    games.set(live.id, { ...games.get(live.id), ...live });
  const selection = selected ? (games.get(selected.id) ?? null) : null;
  return {
    selection,
    denied,
    field: (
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
          <TextField
            label="Game date"
            type="date"
            value={otherDay}
            onChange={(e) => setOtherDay(e.target.value)}
          />
        )}
        {read.error && (
          <Failure
            error={new Error("Couldn’t load games.")}
            retry={() => void read.refetch()}
          />
        )}
      </>
    ),
  };
}

// Native date inputs can emit extended years before a person has finished
// typing. A partial date must not move the game picker or throw in Temporal.
const safeDate = (value?: string) =>
  value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;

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
  current,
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
  current?: TeamEvent;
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
          ? afterGame(game.endsAt ?? game.startsAt + game.minutes * 60, zone)
          : {
              title: "",
              place: "",
              date: day ?? "",
              start: "",
              endDate: day ?? "",
              end: "",
            }),
  );
  const source = game && {
    id: game.id,
    startsAt: game.startsAt,
    status: game.status,
    kind: game.kind,
    opponent: String(game.opponent ?? ""),
    timeZone: game.timeZone,
    rink: String(game.rink ?? ""),
  };
  const [selected, setSelected] = useState<Fixture | null>(() => {
    if (draft?.gameId === null) return null;
    if (draft?.gameId && draft.gameId === source?.id) return source;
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
  const picker = useGamePicker({
    guild,
    date: safeDate(fields.date) ?? today,
    selected,
    live: source?.id === selected?.id ? source : current?.game,
    error: on("gameId"),
    choose: setSelected,
  });
  const fixture = picker.selection;
  const linked =
    base?.game && fixture && base.game.id === fixture.id
      ? { ...base.game, ...fixture }
      : null;
  const reason = reviewReason(linked);
  const moved =
    linked &&
    linked.startsAt !== linked.linkedStartsAt &&
    linked.status !== "cancelled" &&
    linked.status !== "postponed";
  const disabled = busy || picker.denied || base?.cancelled;
  const original = base && fieldsOf(base, zone);
  const changedTime =
    original &&
    (fields.date !== original.date ||
      fields.start !== original.start ||
      (fields.endDate ?? fields.date) !== original.endDate ||
      fields.end !== original.end);
  const action = event ? EVENT_SAVE : EVENT_ADD;
  const sharing = useTeamText();

  async function submit(unlink = false, keep = false) {
    if (disabled) return;
    const times = eventTimes(fields, zone);
    if (!times.ok && !unlink) {
      setFailure(times);
      return;
    }
    const link = unlink ? null : fixture;
    const gameId = link?.id ?? null;
    const changed = gameId !== (base?.gameId ?? null);
    const confirm = link && (changed || (moved && (keep || changedTime)));
    const values = unlink && original ? original : fields;
    if (
      !(await sharing.allow(
        values.title !== original?.title ? values.title : "",
        values.place !== original?.place ? values.place : "",
      ))
    )
      return;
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
            disabled={disabled}
          >
            {action}
          </Button>
          {base ? (
            <Button
              variant="danger"
              disabled={disabled}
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
        <TextField
          label={
            game?.team ? `Title · ${game.team.name} members` : EVENT_TITLE_LABEL
          }
          error={on("title")}
          required
          maxLength={80}
          autoComplete="off"
          value={fields.title}
          onChange={set("title")}
        />
        <TextField
          label={EVENT_PLACE_LABEL}
          error={on("place")}
          maxLength={80}
          autoComplete="off"
          value={fields.place}
          onChange={set("place")}
        />
        <div className="gd-event-times">
          <TextField
            label={EVENT_DATE_LABEL}
            error={on("date")}
            type="date"
            required
            value={fields.date}
            onChange={set("date")}
          />
          <TextField
            label={`${EVENT_START_LABEL} · ${zoneLabel(zone, safeDate(fields.date))}`}
            error={on("start")}
            type="time"
            required
            value={fields.start}
            onChange={set("start")}
          />
          <TextField
            label="End date"
            error={on("endDate")}
            type="date"
            required
            value={fields.endDate ?? fields.date}
            onChange={set("endDate")}
          />
          <TextField
            label={`${EVENT_END_LABEL} · ${zoneLabel(zone, safeDate(fields.endDate))}`}
            error={on("end")}
            type="time"
            required
            value={fields.end}
            onChange={set("end")}
          />
        </div>
        {picker.field}
        {moved && !changedTime && (
          <Button disabled={disabled} onClick={() => void submit(false, true)}>
            Keep event time
          </Button>
        )}
        {base?.gameId && (
          <Button
            variant="quiet"
            disabled={disabled}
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
      {sharing.dialog}
    </Sheet>
  );
}

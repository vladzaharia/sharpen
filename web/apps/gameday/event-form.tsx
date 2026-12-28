import { Temporal } from "@js-temporal/polyfill";
import { useState } from "react";
import {
  eventCancelledElsewhere,
  eventChanged,
  OPPONENT_FALLBACK,
} from "../../../src/copy";
import type { EventGame, TeamEvent } from "../../../src/team/events";
import { clock, dayLabel } from "../../team/format";
import { useTeamText } from "../team-text";
import { useCalendarGames } from "./data";
import { useEventGrant } from "./event-access";
import {
  afterGame,
  comingEvening,
  eventFaults,
  type Fault,
  type Fields,
  fieldsOf,
  reviewReason,
  type Saved,
} from "./event-model";
import type { Game } from "./ops";
import { useRallyQueues } from "./queues";

export type Fixture = Pick<
  EventGame,
  "id" | "kind" | "startsAt" | "status" | "timeZone"
> & { opponent: string; rink?: string };

export function fixtureLabel(game: Fixture) {
  const name =
    game.kind === "practice" ? "Practice" : game.opponent || OPPONENT_FALLBACK;
  return [
    name,
    dayLabel(game.startsAt, Date.now() / 1000, game.timeZone),
    clock(game.startsAt, game.timeZone),
    game.rink,
    game.status === "cancelled"
      ? "Cancelled"
      : game.status === "postponed"
        ? "Postponed"
        : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** Limit the game picker to one authorized calendar window. A selected game
 * keeps its own date when the event moves outside that window. */
function useGamePicker({
  guild,
  date,
  selected,
  live,
}: {
  guild: string;
  date: string;
  selected: Fixture | null;
  live?: Fixture | null;
}) {
  const { team, viewer } = useRallyQueues();
  const [otherDay, setOtherDay] = useState<string>();
  const day = Temporal.PlainDate.from(safeDate(otherDay) || date);
  const read = useCalendarGames(guild, team, viewer, {
    from: day.subtract({ days: 27 }).toString(),
    to: day.add({ days: 28 }).toString(),
  });
  const waiting = read.isFetching && !read.isFetchedAfterMount;
  const denied = !useEventGrant(guild, team, read.error);
  const known = waiting || denied ? [] : (read.data?.games ?? []);
  const games = new Map<string, Fixture>();
  if (selected) games.set(selected.id, selected);
  for (const game of known) games.set(game.id, game);
  if (live && live.id === selected?.id)
    games.set(live.id, { ...games.get(live.id), ...live });
  return {
    /** The games of this window as the calendar read them. */
    known,
    games: [...games.values()],
    selection: selected ? (games.get(selected.id) ?? null) : null,
    denied,
    failed: !!read.error,
    retry: () => void read.refetch(),
    otherDay,
    setOtherDay,
  };
}

// Native date inputs can emit extended years before a person has finished
// typing. A partial date must not move the game picker or throw in Temporal.
export const safeDate = (value?: string) =>
  value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;

const fieldOf = (field?: string) =>
  field === "time" || field === "pick" ? "start" : field;

const PLACED = ["title", "place", "date", "start", "endDate", "end", "gameId"];

export type EventFormProps = {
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
};

/** Keep the draft and its base version together through polls and refusals.
 * A link has its own clock. A normal text edit never accepts a moved game. */
export function useEventForm({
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
}: EventFormProps) {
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
          : comingEvening(today, day, Temporal.Now.zonedDateTimeISO(zone))),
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
  const [first] = useState({ fields, selected });
  const [notice, setNotice] = useState(initialNotice);
  const [busy, setBusy] = useState(false);
  const [faults, setFaults] = useState<Fault[]>([]);
  const [thrown, setThrown] = useState<Error>();
  const on = (field: string) =>
    faults.find((fault) => fault.field === field)?.message ?? null;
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
  // Without the games the rest of the event can still be saved.
  const touched = selected?.id !== first.selected?.id;
  const disabled = busy || (picker.denied && touched) || base?.cancelled;
  const original = base && fieldsOf(base, zone);
  const changedTime =
    original &&
    (fields.date !== original.date ||
      fields.start !== original.start ||
      (fields.endDate ?? fields.date) !== original.endDate ||
      fields.end !== original.end);
  const sharing = useTeamText();

  async function submit(unlink = false, keep = false) {
    if (disabled) return;
    const wrong = unlink ? [] : eventFaults(fields, zone, today);
    setFaults(wrong);
    if (wrong.length) return;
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
    setThrown(undefined);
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
      setThrown(result.error);
      setFaults([{ message: result.message, field: fieldOf(result.field) }]);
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

  return {
    error: thrown,
    guild,
    base,
    /** Anything on the sheet differs from how it opened. A draft brought back already does. */
    dirty:
      !!draft ||
      touched ||
      JSON.stringify(fields) !== JSON.stringify(first.fields),
    fields,
    set,
    on,
    /** A refusal that belongs to no field on the sheet. */
    refusal:
      faults.find(({ field }) => !PLACED.includes(field ?? ""))?.message ??
      null,
    picker,
    selected,
    choose: (id: string) =>
      setSelected(picker.games.find((item) => item.id === id) ?? null),
    notice,
    reason,
    keepable: !!moved && !changedTime,
    busy,
    disabled: !!disabled,
    submit,
    dialog: sharing.dialog,
  };
}

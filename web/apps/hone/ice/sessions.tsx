import { RotateCw } from "lucide-react";
import { useState } from "react";
import {
  Button,
  DayBlock,
  Empty,
  Group,
  IconButton,
  ListRow,
  RowList,
  SearchField,
} from "../../../../packages/ui/src";
import {
  blockWeekday,
  clock,
  gameDateTime,
} from "../../../../src/core/game-clock";
import type { IceSession } from "../../../../src/team/coaching/ice-api";
import { recording, rowState, shelves, went } from "./model";

const SHOWN = 24;

export function Sessions({
  events,
  selected,
  busy,
  fetching = false,
  select,
  refresh,
}: {
  events: IceSession[];
  selected?: string;
  busy: boolean;
  fetching?: boolean;
  select: (id: string) => void;
  refresh?: () => void;
}) {
  const [filter, search] = useState("");
  const [all, expand] = useState(false);
  const now = Date.now() / 1000;
  const words = filter
    .trim()
    .toLowerCase()
    .split(/[\s&-]+/);
  const matches = events.filter((event) => {
    const text = [
      recording(event).label,
      event.replay && "Replay",
      rowState(event),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const { mine, days } = shelves(matches, now);
  let room = all ? matches.length : Math.max(6, SHOWN - mine.length);
  const more = matches.length - mine.length > room;

  const row = (event: IceSession, own: boolean) => {
    const { label, kind, rink } = recording(event);
    const time = clock(event.startsAt);
    const state = rowState(event);
    const word = state ?? went(event, now);
    return (
      <ListRow
        key={event.id}
        lead={
          own && (
            <DayBlock
              weekday={blockWeekday(event.startsAt, now)}
              date={gameDateTime(event.startsAt).day}
            />
          )
        }
        name={own ? kind : time}
        meta={own ? `${time}, ${rink}` : `${kind}, ${rink}`}
        fact={
          word && (
            <span
              className="hi-word"
              data-failed={state === "Failed" ? "" : undefined}
            >
              {word}
            </span>
          )
        }
        open={
          <button
            type="button"
            disabled={busy}
            aria-label={state ? `${label} · ${state}` : label}
            aria-current={event.id === selected || undefined}
            onClick={() => select(event.id)}
          />
        }
      />
    );
  };

  return (
    <div className="hi-sessions">
      <div className="hi-find">
        <SearchField
          label="Search sessions"
          hideLabel
          placeholder="Search sessions"
          value={filter}
          disabled={busy}
          onChange={(e) => search(e.currentTarget.value)}
        />
        <IconButton
          label="Refresh"
          disabled={busy || fetching || !refresh}
          onClick={refresh}
        >
          <RotateCw aria-hidden />
        </IconButton>
      </div>
      {mine.length > 0 && (
        <Group name="Mine">
          <RowList ordered label="Mine" cells={{ lead: true, fact: true }}>
            {mine.map((event) => row(event, true))}
          </RowList>
        </Group>
      )}
      {days.map(([day, held]) => {
        const shown = held.slice(0, Math.max(0, room));
        room -= shown.length;
        return (
          shown.length > 0 && (
            <Group key={day} name={day}>
              <RowList ordered label={day}>
                {shown.map((event) => row(event, false))}
              </RowList>
            </Group>
          )
        );
      })}
      {!matches.length && (
        <Empty
          action={<Button onClick={() => search("")}>Clear search</Button>}
        >
          No matching sessions
        </Empty>
      )}
      {more && (
        <Button disabled={busy} onClick={() => expand(true)}>
          Show all {matches.length} sessions
        </Button>
      )}
    </div>
  );
}

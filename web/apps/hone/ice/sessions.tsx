import { Play, RotateCw } from "lucide-react";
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
import { eventVenue } from "../../../rinks/place";
import { shortRink } from "../../../rinks/short";
import { recording, rowState, shelves } from "./model";

const SHOWN = 24;

const rinkOf = ({ venue: rink, surface }: IceSession) =>
  shortRink(eventVenue({ rink, surface }), rink, surface);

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
      rinkOf(event),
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
    const { label, kind } = recording(event);
    const rink = rinkOf(event);
    const time = clock(event.startsAt);
    const state = rowState(event);
    return (
      <ListRow
        key={event.id}
        item={event.id}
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
          state === "Reviewed" ? (
            <Play className="hone-ice__reviewed" aria-hidden />
          ) : (
            state && (
              <span
                className="hone-ice__word"
                data-failed={state === "Failed" ? "" : undefined}
              >
                {state}
              </span>
            )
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
    <div className="hone-ice__sessions">
      <div className="hone-ice__find">
        <SearchField
          label="Find a session"
          hideLabel
          placeholder="Find a session"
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
          <RowList label="Mine" cells={{ lead: true, fact: true }}>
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
              <RowList label={day}>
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

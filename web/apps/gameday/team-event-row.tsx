import { Link, useSearch } from "@tanstack/react-router";
import { PartyPopper } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { Badge, DayBlock, ListRow } from "../../../packages/ui/src";
import { EVENT_CANCELLED_BADGE, EVENT_TO_SEND } from "../../../src/copy";
import { blockWeekday, clock } from "../../team/format";
import { scopedSearch } from "../../workspace";
import { calendarDay } from "../calendar/dates";
import type { EventRow } from "./event-model";

/** What an item's row leads with: its day, then whose it is. */
export function RowLead({
  at,
  zone,
  children,
}: {
  at: number;
  zone: string;
  /** The sign or the crest. */
  children: ReactNode;
}) {
  const [weekday = "", month] = blockWeekday(at, Date.now() / 1000, zone).split(
    ", ",
  );
  const date = Number(calendarDay(at, zone).slice(8));
  return (
    <span className="list-row__dated">
      <DayBlock
        weekday={weekday}
        date={month ? `${month} ${date}` : date}
      />
      <span className="list-row__sign">{children}</span>
    </span>
  );
}

/** The one row of a team event, wherever it stands: its day, name, time and place, who is in. */
export function TeamEventRow({
  row: { event, pending },
  zone,
  open,
  went = false,
  action,
  note,
  badgeInLine = false,
}: {
  row: EventRow;
  zone: string;
  /** What opens the event. */
  open: ComponentProps<typeof ListRow>["open"];
  /** It is over. */
  went?: boolean;
  action?: ReactNode;
  /** More of the line under the name. */
  note?: ReactNode;
  /** The badge stands on the line under the name, not in a column of its own. */
  badgeInLine?: boolean;
}) {
  const badge = pending ? (
    <Badge>{EVENT_TO_SEND}</Badge>
  ) : event.cancelled ? (
    <Badge>{EVENT_CANCELLED_BADGE}</Badge>
  ) : undefined;
  return (
    <ListRow
      item={event.id}
      name={event.title}
      meta={
        <>
          {[clock(event.startsAt, zone), event.place]
            .filter(Boolean)
            .join(", ")}
          {note}
          {badgeInLine && badge && (
            <>
              <br />
              {badge}
            </>
          )}
        </>
      }
      lead={
        <RowLead at={event.startsAt} zone={zone}>
          <PartyPopper aria-hidden />
        </RowLead>
      }
      fact={
        event.counts ? `${event.counts.in} ${went ? "went" : "in"}` : undefined
      }
      badge={badgeInLine ? undefined : badge}
      action={action}
      open={open}
    />
  );
}

/** Opens an event on the team's events page, from anywhere in Rally. */
export function TeamEventLink({
  guild,
  event,
  ...row
}: {
  guild: string;
  event: EventRow["event"];
  /** What the row puts on the thing that opens it: its name and its class. */
  className?: string;
  children?: ReactNode;
}) {
  const search = useSearch({ strict: false });
  return (
    <Link
      {...row}
      to="/apps/gameday/team/$view"
      params={{ view: "events" }}
      search={{
        ...scopedSearch(search, guild, { team: event.teamId }),
        event: event.id,
      }}
    />
  );
}

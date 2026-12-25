import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  ChartColumn,
} from "lucide-react";
import {
  Actions,
  Button,
  Clock,
  DayBlock,
  Empty,
} from "../../../../packages/ui/src";
import { wearOf } from "../../../../packages/ui/src/wear";
import { dayLabel } from "../../../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { grindPaths } from "../../../routes";
import { sessionStamp } from "../../../session-clock";
import { Task } from "../../../shell/side";
import { scopedSearch, useWorkspace } from "../../../workspace";
import type { OtherSession } from "../jobs";
import { byMonth } from "../session-facts";
import { bookedOf } from "../session-status";
import { clockParts } from "./context";

export function sessionLook(session: OtherSession, zone = DEFAULT_TIMEZONE) {
  const face = clockParts(session.startsAt, zone);
  const line = {
    sign: <CalendarClock aria-hidden />,
    name: session.description,
  };
  return {
    shut: {
      ...line,
      fact: (
        <>
          {`${face.time} ${face.suffix ?? ""}`.trim()}
          <small data-tour="grind-upcoming">
            {dayLabel(session.startsAt, Date.now() / 1000, zone)}
          </small>
        </>
      ),
    },
    opened: {
      ...line,
      fact: <Clock time={face.time} suffix={face.suffix} />,
    },
  };
}

export function SessionBody({
  session,
  zone,
  onChoose,
}: {
  session: OtherSession;
  zone?: string;
  onChoose: (id: string) => void;
}) {
  const stamp = sessionStamp(session.startsAt, zone);
  return (
    <div className="grind-bench__session">
      <p>
        <strong>
          {dayLabel(session.startsAt, Date.now() / 1000, zone)}, {stamp.time}
        </strong>
      </p>
      <Button
        variant="primary"
        size="big"
        wide
        onClick={() => onChoose(session.id)}
      >
        Open session
      </Button>
    </div>
  );
}

/** Which session the bench stands at. */
export function SessionTask({
  sessions,
  current,
  walkIn,
  zone,
  onChoose,
  onNone,
  onClose,
}: {
  sessions: OtherSession[];
  current?: string;
  walkIn: boolean;
  zone?: string;
  onChoose: (id: string) => void;
  onNone: () => void;
  onClose: () => void;
}) {
  const { guild, scheduler } = useWorkspace();
  const search = useSearch({ strict: false });
  const kept = scopedSearch(search, guild);
  return (
    <Task
      title="Session"
      onClose={onClose}
      footer={
        current && (
          <Link
            className="button"
            to={grindPaths.sessions}
            replace
            search={scopedSearch(search, guild, { session: current })}
          >
            Session details
          </Link>
        )
      }
    >
      <div className="grind-bench__switch">
        {!sessions.length && <Empty>No upcoming sessions</Empty>}
        {byMonth(sessions, Date.now() / 1000, zone ?? DEFAULT_TIMEZONE).map(
          (month) => (
            <section key={month.name}>
              <h3>{month.name}</h3>
              <ul>
                {month.sessions.map((item) => {
                  const stamp = sessionStamp(item.startsAt, zone);
                  return (
                    <li key={item.id} data-wear={wearOf(item.id)}>
                      <button
                        type="button"
                        aria-current={item.id === current || undefined}
                        onClick={() => onChoose(item.id)}
                      >
                        <DayBlock weekday={stamp.weekday} date={stamp.date} />
                        <span>
                          <strong>{item.description}</strong>
                          {stamp.time}
                          {Number.isFinite(item.booked) &&
                            Number.isFinite(item.capacity) &&
                            `, ${bookedOf(item.booked, item.capacity)}`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ),
        )}
        {walkIn && (
          <ul>
            <li>
              <button
                type="button"
                aria-current={!current || undefined}
                onClick={onNone}
              >
                <span>
                  <strong>No session</strong>
                </span>
              </button>
            </li>
          </ul>
        )}
        <Actions className="grind-bench__glove">
          <Way to={grindPaths.sessions} search={kept} sign={CalendarDays}>
            Sessions
          </Way>
          <Way to={grindPaths.reports} search={kept} sign={ChartColumn}>
            Reports
          </Way>
          {scheduler && (
            <Way to={grindPaths.schedule} search={kept} sign={CalendarPlus}>
              Schedule
            </Way>
          )}
        </Actions>
      </div>
    </Task>
  );
}

/** A quiet action that leads to another page. */
export function Way({
  to,
  search,
  sign: Sign,
  children,
}: {
  to: string;
  search: ReturnType<typeof scopedSearch>;
  sign: typeof CalendarDays;
  children: string;
}) {
  return (
    <Link to={to} search={search} className="ui-actions-row__item">
      <Sign aria-hidden />
      <span>{children}</span>
    </Link>
  );
}

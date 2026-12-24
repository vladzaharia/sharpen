import { Link, useSearch } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { OPEN_IN_DISCORD } from "../../../src/copy";
import { dayLabel, gameDateTime } from "../../../src/core/game-clock";
import { cancellable, sessionStatus } from "../../../src/session-state";
import { DayBlock } from "../../brand";
import type { Dashboard } from "../../client";
import { BookingRow, SkateList, WalkInRow } from "../../event-reservations";
import { RowMenu, RowMenuItem } from "../../row-menu";
import { sessionStamp } from "../../session-clock";
import { Button, Empty, StatusBadge, when } from "../../ui";
import { ExternalLink, scopedSearch, useWorkspace } from "../../workspace";
import { sharpened } from "./session-facts";
import {
  booked,
  PostIssue,
  pendingPost,
  type Session,
  type SessionChange,
} from "./session-status";

type Booking = Session["reservations"][number];

export function SessionSummary({
  session,
  zone,
  named,
}: {
  session: Session;
  zone: string;
  named?: boolean;
}) {
  const stamp = sessionStamp(session.startsAt, zone);
  const year = gameDateTime(session.startsAt, zone).year;
  return (
    <div className="session-summary">
      <DayBlock weekday={stamp.weekday} date={stamp.date} />
      <div>
        {named && <strong>{session.description}</strong>}
        <span>
          {dayLabel(session.startsAt, Date.now() / 1000, zone)}, {stamp.time} ·{" "}
          {year}
        </span>
        {!named &&
          (session.cancelled ? (
            <>
              <StatusBadge status="cancelled" />
              {sharpened(session) > 0 && (
                <span>{sharpened(session)} sharpened</span>
              )}
            </>
          ) : (
            <span>
              {[
                booked(session),
                session.slotMinutes && `${session.slotMinutes} min slots`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ))}
      </div>
    </div>
  );
}

/** Keep delivery decisions ahead of a potentially long list of bookings. */
export function OfficeSession({
  session,
  channels,
  now,
  zone,
  busy,
  refusal,
  onChange,
  onRepost,
  onComplete,
}: {
  session: Session;
  channels: Dashboard["channels"];
  now: number;
  zone: string;
  busy: boolean;
  refusal?: string;
  onChange: (change: SessionChange) => void;
  onRepost: () => void;
  onComplete: (booking: Booking) => void;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const editable = sessionStatus(session, now) === "scheduled";
  const callable = cancellable(session, now);
  const delivery = pendingPost(session, now);
  const failed = delivery === "failed";
  const channel = channels.find(
    (choice) => choice.id === session.channelId,
  )?.name;
  const alternative =
    editable &&
    !session.messageId &&
    channels.some((choice) => choice.id !== session.channelId);
  const posted = !session.cancelled && session.messageId;
  const detailsTo = (reservation?: string) => (
    <Link
      to="/events/$eventId"
      params={{ eventId: session.id }}
      search={scopedSearch(search, guild, { reservation, range: search.range })}
      disabled={busy}
    />
  );
  return (
    <div className="office-session stack" data-tour="office-session-detail">
      <PostIssue
        session={session}
        now={now}
        channel={channel}
        refusal={refusal}
        canChangeChannel={alternative}
      />
      <div className="session-controls">
        <SessionSummary session={session} zone={zone} />
        <div className="session-commands">
          {failed && (
            <Button variant="primary" disabled={busy} onClick={onRepost}>
              Repost
            </Button>
          )}
          <Link
            className="button"
            to="/events/$eventId"
            params={{ eventId: session.id }}
            disabled={busy}
            search={scopedSearch(search, guild, { range: search.range })}
          >
            Event view
          </Link>
          {(editable || callable || posted) && (
            <RowMenu label={`More for ${session.description}`} disabled={busy}>
              {editable && (
                <RowMenuItem
                  onClick={() => onChange({ kind: "edit", session })}
                >
                  Edit session
                </RowMenuItem>
              )}
              {alternative && (
                <RowMenuItem
                  onClick={() => onChange({ kind: "channel", session })}
                >
                  Change channel
                </RowMenuItem>
              )}
              {posted && (
                <RowMenuItem
                  render={
                    <ExternalLink
                      href={`https://discord.com/channels/${session.guildId}/${session.channelId}/${session.messageId}`}
                    >
                      {OPEN_IN_DISCORD} <ArrowUpRight size={16} aria-hidden />
                    </ExternalLink>
                  }
                />
              )}
              {callable && (
                <RowMenuItem
                  destructive
                  onClick={() => onChange({ kind: "cancel", session })}
                >
                  Cancel session
                </RowMenuItem>
              )}
            </RowMenu>
          )}
        </div>
      </div>
      {delivery === "waiting" &&
        (channel || (session.publishAt != null && session.publishAt > now)) && (
          <p className="muted">
            {[
              session.publishAt &&
                session.publishAt > now &&
                `Posts ${when(session.publishAt, zone)}`,
              channel && `#${channel}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      {!session.reservations.length && !session.unreservedWork?.length ? (
        !session.cancelled && <Empty>No reservations.</Empty>
      ) : (
        <SkateList actions>
          {session.reservations.map((booking) => (
            <BookingRow
              key={booking.slot}
              booking={{
                ...booking,
                name: booking.player_name ?? booking.name,
                number: booking.player_number,
              }}
              open={detailsTo(booking.user_id)}
              time={`Slot ${booking.slot + 1}`}
              action={
                !session.cancelled && (
                  <Button
                    variant={booking.completed_at ? "quiet" : "secondary"}
                    aria-haspopup="dialog"
                    disabled={busy}
                    onClick={() => onComplete(booking)}
                  >
                    {booking.completed_at ? "Correct" : "Complete"}
                  </Button>
                )
              }
            />
          ))}
          {session.unreservedWork?.map((entry) => (
            <WalkInRow
              key={entry.user_id}
              work={entry}
              open={detailsTo(entry.user_id)}
            />
          ))}
        </SkateList>
      )}
    </div>
  );
}

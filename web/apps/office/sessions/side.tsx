import { Link } from "@tanstack/react-router";
import { CalendarX2, Clock3, Megaphone, SquarePen, Timer } from "lucide-react";
import { buttonClass } from "../../../../packages/ui/src/buttons";
import { Clock } from "../../../../packages/ui/src/segment";
import { OPEN_IN_DISCORD, postFailedIn } from "../../../../src/copy";
import { clock, gameDay } from "../../../../src/core/game-clock";
import { cancellable, sessionStatus } from "../../../../src/session-state";
import type { Dashboard } from "../../../client";
import { Task } from "../../../shell/side";
import { Styles } from "../../../shell/styles";
import { Button } from "../../../ui";
import { ExternalLink } from "../../../workspace";
import { SHARED } from "../../page-actions";
import { messageLink } from "../../sharpening/session-panes";
import { Rack } from "../../sharpening/session-parts";
import {
  pendingPost,
  type Session,
  type SessionChange,
} from "../../sharpening/session-status";
import gameCss from "../game.css?url";
import { GameLine } from "../game-row";

/** The chosen session beside the list: when, who has a slot, its post, and what can be done. */
export function SessionSide({
  data,
  session,
  zone,
  now,
  busy,
  refusal,
  movable,
  onChange,
  onRepost,
  onClose,
}: {
  data: Dashboard;
  session: Session;
  zone: string;
  now: number;
  busy: boolean;
  refusal?: string;
  movable: boolean;
  onChange: (change: SessionChange) => void;
  onRepost: () => void;
  onClose: () => void;
}) {
  const channel = data.channels.find((item) => item.id === session.channelId);
  const link = messageLink(session);
  const delivery = session.cancelled ? undefined : pendingPost(session, now);
  const free =
    !session.cancelled && sessionStatus(session, now) === "scheduled";
  const stop = cancellable(session, now);
  const [time = "", suffix] = clock(session.startsAt, zone).split(/\s/);
  const ends =
    session.startsAt + session.capacity * (session.slotMinutes ?? 0) * 60;
  const posted = session.publishAt && gameDay(session.publishAt, now, zone);
  const posts =
    posted && session.publishAt && session.publishAt > now
      ? `Posts ${posted.replace(/^(Today|Tonight|Tomorrow)/, (word) => word.toLowerCase())} ${clock(session.publishAt, zone)}`
      : undefined;
  const state = session.cancelled
    ? "Cancelled"
    : delivery === "failed"
      ? "Post failed"
      : delivery === "retrying"
        ? "Retrying"
        : link
          ? posted && `Posted ${posted}`
          : posts;
  return (
    <Task
      {...SHARED}
      title={session.description}
      onClose={onClose}
      busy={busy}
      footer={
        <Link
          className={buttonClass({ variant: "primary" })}
          to="/events/$eventId"
          params={{ eventId: session.id }}
          search={(search) => ({ ...search, session: undefined })}
        >
          Open session
        </Link>
      }
    >
      <div className="office-sessions__side">
        <div className="office-sessions__side-head">
          <div>
            <strong>{gameDay(session.startsAt, now, zone)}</strong>
            <Clock
              className="office-sessions__side-clock"
              time={time}
              suffix={suffix as "AM" | "PM" | undefined}
            />
          </div>
          {!session.cancelled && (
            <p>
              <b>
                {session.reservations.length} of {session.capacity}
              </b>{" "}
              booked
            </p>
          )}
        </div>
        {session.capacity > 0 && (
          <Rack session={session} zone={zone} plate={32} history={null} />
        )}
        <ul className="office-sessions__side-facts">
          {!!session.slotMinutes && (
            <>
              <li>
                <Clock3 size={18} aria-hidden />
                Ends {clock(ends, zone)}
              </li>
              <li>
                <Timer size={18} aria-hidden />
                {session.slotMinutes} min slots
              </li>
            </>
          )}
        </ul>
        <section aria-label="Post">
          <h3>Post</h3>
          <div className="office-sessions__side-post">
            <Megaphone size={20} aria-hidden />
            <p>
              <strong>
                {channel ? `#${channel.name}` : "Posting channel unavailable."}
              </strong>
              {state && <small data-tone={delivery}>{state}</small>}
              {/* A refused Repost says why, also while the post keeps retrying. */}
              {(refusal || delivery === "failed") && (
                <small>
                  {refusal ||
                    (channel
                      ? postFailedIn("Sharpen", `#${channel.name}`)
                      : null)}
                </small>
              )}
            </p>
            {link && (
              <ExternalLink className={buttonClass({})} href={link}>
                {OPEN_IN_DISCORD}
              </ExternalLink>
            )}
          </div>
          {(delivery === "failed" || (free && movable)) && (
            <div className="office-sessions__side-move">
              {delivery === "failed" && (
                <Button disabled={busy} onClick={onRepost}>
                  Repost
                </Button>
              )}
              {movable && (
                <Button
                  disabled={busy}
                  onClick={() => onChange({ kind: "channel", session })}
                >
                  Change channel
                </Button>
              )}
            </div>
          )}
        </section>
        {(free || stop) && (
          <>
            <Styles href={gameCss} />
            <ul className="office-game office-game__lines" aria-label="Session">
              {free && (
                <GameLine
                  icon={SquarePen}
                  name="Edit"
                  opens
                  disabled={busy}
                  onClick={() => onChange({ kind: "edit", session })}
                />
              )}
              {stop && (
                <GameLine
                  icon={CalendarX2}
                  name="Cancel session"
                  tone="danger"
                  opens
                  disabled={busy}
                  onClick={() => onChange({ kind: "cancel", session })}
                />
              )}
            </ul>
          </>
        )}
      </div>
    </Task>
  );
}

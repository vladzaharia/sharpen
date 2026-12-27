import { useQuery } from "@tanstack/react-query";
import { CalendarX2, Hash, Megaphone, SquarePen } from "lucide-react";
import { postFailedIn } from "../../../../src/copy";
import { cancellable, sessionStatus } from "../../../../src/session-state";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { type Dashboard, dashboardQuery } from "../../../client";
import { useSessionClock } from "../../../session-clock";
import { Styles } from "../../../shell/styles";
import { useWorkspace } from "../../../workspace";
import { pendingPost } from "../../sharpening/session-status";
import paneCss from "../../sharpening/sessions.css?url";
import gameCss from "../game.css?url";
import { GameLine } from "../game-row";
import { useSessionActions } from "./actions";
import css from "./sessions.css?url";

/** The session's own page: what can be done with it, a line each, cancelling last. */
export function SessionActions({ id }: { id: string }) {
  const { guild } = useWorkspace();
  const { data } = useQuery(dashboardQuery(guild));
  return data ? <Lines data={data} id={id} /> : null;
}

function Lines({ data, id }: { data: Dashboard; id: string }) {
  const { serverClock } = useWorkspace();
  const zone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  const session = data.sessions.find((item) => item.id === id);
  const now = useSessionClock([], zone, serverClock, true);
  const actions = useSessionActions(data, now);
  if (!session) return actions.dialogs;
  const busy = actions.write.isPending;
  const channel = data.channels.find((item) => item.id === session.channelId);
  const failed = !session.cancelled && pendingPost(session, now) === "failed";
  const free =
    !session.cancelled && sessionStatus(session, now) === "scheduled";
  const movable = actions.movable(session);
  const stop = cancellable(session, now);
  return (
    <>
      <Styles href={paneCss} />
      <Styles href={gameCss} />
      <Styles href={css} />
      {(free || movable || failed || stop) && (
        <ul
          className="office-game office-game__lines grind-session-page__lines"
          aria-label="Session"
        >
          {free && (
            <GameLine
              icon={SquarePen}
              name="Edit"
              opens
              disabled={busy}
              onClick={() => actions.show({ kind: "edit", session })}
            />
          )}
          {movable && (
            <GameLine
              icon={Hash}
              name="Change channel"
              line={channel && `#${channel.name}`}
              opens
              disabled={busy}
              onClick={() => actions.show({ kind: "channel", session })}
            />
          )}
          {failed && (
            <GameLine
              icon={Megaphone}
              name="Repost"
              line={
                actions.refusal(session) ||
                (channel
                  ? postFailedIn("Sharpen", `#${channel.name}`)
                  : "Posting channel unavailable.")
              }
              disabled={busy}
              onClick={() => actions.repostSession(session)}
            />
          )}
          {stop && (
            <GameLine
              icon={CalendarX2}
              name="Cancel session"
              tone="danger"
              opens
              disabled={busy}
              onClick={() => actions.show({ kind: "cancel", session })}
            />
          )}
        </ul>
      )}
      {actions.dialogs}
    </>
  );
}

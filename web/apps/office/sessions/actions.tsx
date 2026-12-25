import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { ConfirmDialog } from "../../../../packages/ui/src";
import { sessionEditBase, sessionStatus } from "../../../../src/session-state";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import { type Dashboard, dashboardQuery } from "../../../client";
import { Notice, toast } from "../../../ui";
import { useCurrentPage } from "../../../use-current-page";
import { useWrite } from "../../../use-write";
import { useWorkspace } from "../../../workspace";
import { changedSession } from "../../sharpening/session-facts";
import {
  CancelDialog,
  ChannelPane,
  EditPane,
} from "../../sharpening/session-panes";
import type { Session, SessionChange } from "../../sharpening/session-status";

/** What can be done with a session, the same beside the list and on its own page. */
export function useSessionActions(data: Dashboard, now: number) {
  const { guild } = useWorkspace();
  const isCurrent = useCurrentPage();
  const client = useQueryClient();
  const zone = data.settings.timeZone ?? DEFAULT_TIMEZONE;
  const write = useWrite(guild, data.csrf, false, "always");
  const sending = useRef(false);
  const [requested, setRequested] = useState<SessionChange>();
  const [repost, setRepost] = useState<{ session?: Session; error: unknown }>();
  const latest =
    requested &&
    data.sessions.find((session) => session.id === requested.session.id);
  const changed = changedSession(requested, latest, {
    channels: data.channels,
    zone,
    now,
  });
  const change = changed ? undefined : requested;
  const show = (next?: SessionChange) => {
    write.reset();
    setRequested(next);
  };
  const close = () => show();
  const save = async (payload: object, message: string) => {
    if (sending.current) return;
    sending.current = true;
    const { queryKey } = dashboardQuery(guild);
    try {
      await write.mutateAsync(payload);
      toast(message);
      if (isCurrent()) close();
    } catch (error) {
      await client.invalidateQueries({ queryKey });
      if ("action" in payload && payload.action === "post-repost") {
        // A refusal describes this delivery attempt only. A later authoritative read
        // replaces the row when its delivery state changes.
        const session = client
          .getQueryData(queryKey)
          ?.sessions.find(
            (row) => "sessionId" in payload && row.id === payload.sessionId,
          );
        setRepost({ session, error });
      }
    } finally {
      sending.current = false;
    }
  };
  const repostSession = (session: Session) =>
    void save(
      {
        action: "post-repost",
        sessionId: session.id,
        expectedSession: sessionEditBase(session, zone),
      },
      "Reposting.",
    );
  const refused =
    write.isError &&
    write.error === repost?.error &&
    "action" in write.variables &&
    write.variables.action === "post-repost" &&
    "sessionId" in write.variables
      ? { id: write.variables.sessionId, message: write.error.message }
      : undefined;
  const refusal = (session: Session) =>
    repost?.session === session ? refused?.message : undefined;
  const movable = (session: Session) =>
    !session.messageId &&
    sessionStatus(session, now) === "scheduled" &&
    data.channels.some((item) => item.id !== session.channelId);
  const dialogs: ReactNode = (
    <>
      {changed && !write.isPending && (
        <ConfirmDialog title="Session changed" cancel="Close" onClose={close}>
          <Notice tone="warning">
            {latest?.messageId && requested?.kind === "channel"
              ? "This announcement is already posted."
              : "Review the latest details."}
          </Notice>
        </ConfirmDialog>
      )}
      {change?.kind === "edit" && latest && (
        <EditPane
          data={data}
          session={change.session}
          latest={latest}
          zone={zone}
          now={now}
          busy={write.isPending}
          error={write.error}
          onClose={close}
          save={(payload) => save(payload, "Session saved.")}
        />
      )}
      {change?.kind === "channel" && (
        <ChannelPane
          data={data}
          session={change.session}
          zone={zone}
          now={now}
          busy={write.isPending}
          error={write.error}
          onClose={close}
          save={(payload) => save(payload, "Channel changed.")}
        />
      )}
      {change?.kind === "cancel" && (
        <CancelDialog
          data={data}
          session={change.session}
          zone={zone}
          now={now}
          busy={write.isPending}
          error={write.error}
          onClose={close}
          save={(payload) => save(payload, "Session cancelled.")}
        />
      )}
    </>
  );
  return {
    write,
    change,
    changed,
    show,
    /** Leaves a form that is open, without touching the last write. */
    drop: () => setRequested(undefined),
    refused,
    refusal,
    repostSession,
    movable,
    dialogs,
  };
}

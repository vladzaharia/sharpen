import { Link, useSearch } from "@tanstack/react-router";
import {
  CalendarX2,
  Check,
  CircleMinus,
  Clock3,
  Megaphone,
  PencilLine,
  Repeat2,
  Timer,
} from "lucide-react";
import { type ChangeEvent, useState } from "react";
import {
  Clock,
  ConfirmDialog,
  DateField,
  Facts,
} from "../../../packages/ui/src";
import { buttonClass } from "../../../packages/ui/src/buttons";
import { Slab } from "../../../packages/ui/src/slab";
import { counted, OPEN_IN_DISCORD } from "../../../src/copy";
import { clock, gameDateTime } from "../../../src/core/game-clock";
import { parseLocalTime } from "../../../src/local-time";
import {
  matchesSessionEdit,
  sessionEditBase,
  sessionStatus,
  WORK_GRACE_SECONDS,
  workEndsAt,
  workOpen,
} from "../../../src/session-state";
import type { Dashboard } from "../../client";
import { grindPaths, routePaths } from "../../routes";
import { zoneLabel } from "../../team/format";
import { Button, Field, Form, Notice, Options } from "../../ui";
import { ExternalLink, scopedSearch, useWorkspace } from "../../workspace";
import { PageSheet, PageTools } from "../page-actions";
import { cancels, dayName, sharpened } from "./session-facts";
import { Rack } from "./session-parts";
import {
  PostIssue,
  pendingPost,
  type Session,
  type SessionChange,
} from "./session-status";
import { Pane, Refusal } from "./stock-parts";

type Common = { data: Dashboard; zone: string; now: number; busy: boolean };

export const messageLink = (session: Session) =>
  session.messageId
    ? `https://discord.com/channels/${session.guildId}/${session.channelId}/${session.messageId}`
    : undefined;

export function OpenSession({
  session,
  now,
  children,
}: {
  session: Session;
  now: number;
  children?: string;
}) {
  const { guild } = useWorkspace();
  const search = useSearch({ strict: false });
  const live = workOpen(session, now);
  return (
    <Link
      className={buttonClass({ variant: "primary" })}
      to={live ? routePaths.scan : grindPaths.history}
      search={scopedSearch(search, guild, { event: session.id })}
    >
      {children ?? (live ? "Open session" : "Results")}
    </Link>
  );
}

export function DetailsPane({
  data,
  zone,
  now,
  busy,
  session,
  refusal,
  onChange,
  onRepost,
  onClose,
}: Common & {
  session: Session;
  refusal?: string;
  onChange: (change: SessionChange) => void;
  onRepost: (session: Session) => void;
  onClose: () => void;
}) {
  const { hour12, period } = split12(clock(session.startsAt, zone));
  const ends = workEndsAt(session) - WORK_GRACE_SECONDS;
  const past = workEndsAt(session) <= now;
  const channel = data.channels.find((item) => item.id === session.channelId);
  const alternative = data.channels.some(
    (item) => item.id !== session.channelId,
  );
  const failed = pendingPost(session, now) === "failed";
  const link = messageLink(session);
  const scheduled =
    !session.cancelled && sessionStatus(session, now) === "scheduled";
  return (
    <Pane
      title={session.description}
      sheet={PageSheet}
      tools={<PageTools />}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          {failed && (
            <Button disabled={busy} onClick={() => onRepost(session)}>
              Repost
            </Button>
          )}
          {!session.cancelled && (
            <OpenSession session={session} now={now}>
              {workOpen(session, now) ? "Go to bench" : undefined}
            </OpenSession>
          )}
        </>
      }
    >
      <div className="grind-sessions__pane" data-tour="grind-session">
        <div className="grind-sessions__when">
          <p>
            <strong>{dayName(session.startsAt, now, zone)}</strong>
            <Clock time={hour12} suffix={period as "AM" | "PM"} />
          </p>
          <p>
            {session.cancelled ? (
              <>
                <b>Cancelled</b>
                {sharpened(session) > 0 && `${sharpened(session)} sharpened`}
              </>
            ) : (
              <>
                <b>
                  {past ? sharpened(session) : session.reservations.length} of{" "}
                  {past ? session.reservations.length : session.capacity}
                </b>
                {past ? "sharpened" : "booked"}
              </>
            )}
          </p>
        </div>
        <Rack session={session} zone={zone} plate={36} />
        <Facts
          items={[
            {
              text: `Ends ${clock(ends, zone)}`,
              icon: Clock3,
            },
            {
              text: `${session.slotMinutes ?? 5} min slots`,
              icon: Timer,
            },
            ...(now >= ends && workOpen(session, now)
              ? [
                  {
                    text: `Walk-in until ${clock(workEndsAt(session), zone)}`,
                    icon: Clock3,
                  },
                ]
              : []),
            ...(session.seriesId ? [{ text: "Repeats", icon: Repeat2 }] : []),
          ]}
        />
        <h2>Post</h2>
        <div className="grind-sessions__post">
          <Megaphone size={20} aria-hidden />
          <span>
            <strong>
              {channel ? `#${channel.name}` : "Channel unavailable"}
            </strong>
            {session.publishAt &&
              !failed &&
              (session.messageId || !session.cancelled) && (
                <small>
                  {session.messageId || session.publishAt <= now
                    ? "Posted"
                    : "Posts"}{" "}
                  {dayName(session.publishAt, now, zone)}
                </small>
              )}
          </span>
          {link ? (
            <ExternalLink
              className={buttonClass({ variant: "secondary" })}
              href={link}
            >
              {OPEN_IN_DISCORD}
            </ExternalLink>
          ) : (
            scheduled &&
            alternative && (
              <Button
                disabled={busy}
                onClick={() => onChange({ kind: "channel", session })}
              >
                Change channel
              </Button>
            )
          )}
        </div>
        <PostIssue
          session={session}
          channel={channel?.name}
          now={now}
          refusal={refusal}
          canChangeChannel={alternative}
        />
        {scheduled && (
          <div className="grind-sessions__acts">
            <button
              type="button"
              disabled={busy}
              onClick={() => onChange({ kind: "edit", session })}
            >
              <PencilLine aria-hidden /> Edit
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onChange({ kind: "cancel", session })}
            >
              <CalendarX2 aria-hidden /> Cancel session
            </button>
          </div>
        )}
      </div>
    </Pane>
  );
}

export function split12(time: string) {
  const [hour12 = "", period = ""] = time.split(/\s/);
  return { hour12, period };
}

function fields(session: Session, zone: string) {
  const start = gameDateTime(session.startsAt, zone);
  return {
    description: session.description,
    date: start.toPlainDate().toString(),
    time: start.toPlainTime().toString({ smallestUnit: "minute" }),
    slots: String(session.capacity),
    channelId: session.channelId,
  };
}

const NO_CHANNEL = "Choose a Discord channel.";

export function EditPane({
  data,
  session,
  latest,
  zone,
  now,
  onClose,
  save,
  busy,
  error,
}: Common & {
  session: Session;
  latest: Session;
  onClose: () => void;
  save: (payload: object) => Promise<void>;
  error: Error | null;
}) {
  const [base, setBase] = useState(() => sessionEditBase(session, zone));
  const [before, setBefore] = useState(() => fields(session, zone));
  const [draft, setDraft] = useState(before);
  const [invalid, setInvalid] = useState("");
  const [edited, setEdited] = useState(false);
  const changed = !matchesSessionEdit(base, latest, zone);
  const occupied = Math.max(
    0,
    ...latest.reservations.map((booking) => booking.slot + 1),
  );
  const { maxSlots } = data.settings;
  const channel = data.channels.find((item) => item.id === latest.channelId);
  const locked = busy || changed;
  const channelChanged =
    draft.channelId !== latest.channelId && !latest.messageId;
  const touched = Object.entries(before).some(
    ([name, value]) => draft[name as keyof typeof draft] !== value,
  );
  const slots = Number(draft.slots);
  const few = Boolean(draft.slots) && slots < occupied;
  const slotIssue = few
    ? `Slot ${occupied} is booked, so ${occupied} is the least`
    : draft.slots && (slots < 1 || slots > maxSlots)
      ? `Slots go from 1 to ${maxSlots}`
      : undefined;
  // What is wrong stands at its field; the foot has what the save was refused for.
  const channelIssue = invalid === NO_CHANNEL ? invalid : undefined;
  const timeIssue = channelIssue ? undefined : invalid || undefined;
  const issue = !edited && !changed && error?.message;

  function update(name: keyof typeof draft, value: string) {
    setDraft((old) => ({ ...old, [name]: value }));
    setInvalid("");
    setEdited(true);
  }
  function control(name: keyof typeof draft) {
    return {
      name,
      value: draft[name],
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        update(name, event.currentTarget.value),
    };
  }
  function review() {
    // Keep the operator's explicit edits. Rebase untouched values, including
    // the selected channel when publication locked it in the meantime.
    const next = fields(latest, zone);
    const merged = { ...next };
    for (const name of Object.keys(before) as (keyof typeof draft)[]) {
      if (
        draft[name] !== before[name] &&
        !(name === "channelId" && latest.messageId)
      )
        merged[name] = draft[name];
    }
    setDraft(merged);
    setBefore(next);
    setBase(sessionEditBase(latest, zone));
    setEdited(true);
    setInvalid("");
  }
  return (
    <Pane
      title="Edit session"
      onClose={onClose}
      links
      unsaved={touched}
      busy={busy}
      footer={
        <Button
          variant="primary"
          type="submit"
          form="edit-session-form"
          disabled={locked || !touched}
        >
          Save
        </Button>
      }
    >
      <Form
        id="edit-session-form"
        className="grind-sessions__edit"
        onSubmit={(event) => {
          event.preventDefault();
          if (locked || !touched || few) return;
          try {
            parseLocalTime(`${draft.date} ${draft.time}`, zone);
          } catch (failure) {
            setInvalid(
              failure instanceof Error
                ? failure.message
                : "Choose another time.",
            );
            return;
          }
          if (
            channelChanged &&
            !data.channels.some((choice) => choice.id === draft.channelId)
          ) {
            setInvalid(NO_CHANNEL);
            return;
          }
          setEdited(false);
          setInvalid("");
          void save({
            action: "session-edit",
            sessionId: latest.id,
            expectedSession: base,
            description: draft.description,
            date: draft.date,
            time: draft.time,
            slots,
            ...(channelChanged && { channelId: draft.channelId }),
          });
        }}
      >
        {changed && (
          <div data-wide>
            <Notice tone="warning">
              This session changed. {latest.description},{" "}
              {dayName(latest.startsAt, now, zone)},{" "}
              {clock(latest.startsAt, zone)}, {counted(latest.capacity, "slot")}
            </Notice>
            <Button onClick={review} disabled={busy}>
              Keep my edits
            </Button>
          </div>
        )}
        <Field label="Name players see" className="grind-sessions__wide">
          <input
            {...control("description")}
            maxLength={200}
            disabled={busy}
            required
          />
        </Field>
        <DateField
          label="Date"
          name="date"
          value={draft.date}
          onValueChange={(date) => update("date", date)}
          disabled={busy}
          required
        />
        <DateField
          label={`Time ${zoneLabel(zone, draft.date || undefined)}`}
          name="time"
          value={draft.time}
          onValueChange={(time) => update("time", time)}
          error={timeIssue}
          type="time"
          date={draft.date}
          timeZone={zone}
          disabled={busy}
          required
        />
        <Field label="Slots" error={slotIssue}>
          <input
            {...control("slots")}
            type="number"
            inputMode="numeric"
            min={Math.max(1, occupied)}
            max={maxSlots}
            disabled={busy}
            required
          />
        </Field>
        <Field label="Channel" error={channelIssue}>
          <Options
            {...control("channelId")}
            options={
              channel
                ? data.channels
                : [
                    { id: latest.channelId, name: "Current channel" },
                    ...data.channels,
                  ]
            }
            value={latest.messageId ? latest.channelId : draft.channelId}
            disabled={busy || !!latest.messageId}
            required
          />
        </Field>
        {issue && (
          <div data-wide>
            <Refusal>{issue}</Refusal>
          </div>
        )}
        {latest.messageId && channel && (
          <p className="grind-sessions__reach" data-wide>
            <Megaphone size={18} aria-hidden /> Changes the post in #
            {channel.name}
          </p>
        )}
      </Form>
    </Pane>
  );
}

function Named({
  session,
  now,
  zone,
}: Omit<Common, "data" | "busy"> & { session: Session }) {
  return (
    <p className="grind-sessions__named">
      <strong>{session.description}</strong>
      {dayName(session.startsAt, now, zone)}, {clock(session.startsAt, zone)}
    </p>
  );
}

export function CancelDialog({
  data,
  session,
  zone,
  now,
  busy,
  error,
  onClose,
  save,
}: Common & {
  session: Session;
  error: Error | null;
  onClose: () => void;
  save: (payload: object) => Promise<void>;
}) {
  const [scope, setScope] = useState<"one" | "following">("one");
  const following = scope === "following";
  const gone = cancels(session, data.sessions, following, now);
  const channel = data.channels.find((item) => item.id === session.channelId);
  return (
    <ConfirmDialog
      title="Cancel session?"
      confirm={
        gone.sessions > 1
          ? `Cancel ${counted(gone.sessions, "session")}`
          : "Cancel session"
      }
      cancel="Keep session"
      tone="danger"
      busy={busy}
      error={error}
      onClose={onClose}
      onConfirm={() =>
        void save({
          action: "cancel-session",
          sessionId: session.id,
          scope,
          expectedSession: sessionEditBase(session, zone),
        })
      }
    >
      <div className="grind-sessions__cancel">
        <Named session={session} now={now} zone={zone} />
        {session.seriesId && sessionStatus(session, now) === "scheduled" && (
          <Slab
            label="Sessions to cancel"
            value={scope}
            disabled={busy}
            onChange={(value) => setScope(value as typeof scope)}
            options={[
              { value: "one", label: "This one" },
              { value: "following", label: "This and following" },
            ]}
          />
        )}
        <p className="grind-sessions__reach">
          <CircleMinus size={18} aria-hidden />
          {gone.bookings
            ? `${counted(gone.bookings, "booking")} ${gone.bookings === 1 ? "goes" : "go"} with ${gone.sessions > 1 ? "them" : "it"}.`
            : "Nobody booked yet."}
        </p>
        {session.reservations.some((booking) => booking.completed_at) && (
          <p className="grind-sessions__reach">
            <Check size={18} aria-hidden /> What is already done stays, with no
            Undo.
          </p>
        )}
        {session.messageId && channel && (
          <p className="grind-sessions__reach">
            <Megaphone size={18} aria-hidden /> The post in #{channel.name} says
            Cancelled.
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}

export function ChannelPane({
  data,
  session,
  zone,
  now,
  busy,
  error,
  onClose,
  save,
}: Common & {
  session: Session;
  error: Error | null;
  onClose: () => void;
  save: (payload: object) => Promise<void>;
}) {
  const [channelId, setChannel] = useState("");
  return (
    <Pane
      title="Change channel"
      onClose={onClose}
      links
      unsaved={channelId !== ""}
      busy={busy}
      footer={
        <Button
          variant="primary"
          type="submit"
          form="channel-form"
          disabled={busy || !channelId}
        >
          Post there
        </Button>
      }
    >
      <Form
        id="channel-form"
        className="grind-sessions__pane grind-sessions__channel"
        onSubmit={(event) => {
          event.preventDefault();
          void save({
            action: "post-channel",
            sessionId: session.id,
            expectedSession: sessionEditBase(session, zone),
            channelId,
          });
        }}
      >
        <p>
          {session.description}, {dayName(session.startsAt, now, zone)}
        </p>
        <Field label="Channel">
          <Options
            name="channelId"
            disabled={busy}
            options={data.channels.filter(
              (channel) => channel.id !== session.channelId,
            )}
            empty="Choose a channel"
            value={channelId}
            onChange={(event) => setChannel(event.currentTarget.value)}
            required
          />
        </Field>
        {error && <Refusal>{error.message}</Refusal>}
      </Form>
    </Pane>
  );
}

import { CalendarClock, ChevronRight, UserPlus } from "lucide-react";
import { useRef, useState } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { WALK_IN } from "../../../src/copy";
import { clock, dayWord } from "../../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import type { ProfileContext } from "../../client";
import { canRetainWork, useEventRoster } from "../../event-reservations";
import { activeReservations } from "../../player";
import { serverNowMs } from "../../server-clock";
import { WorkStyles, type WorkTarget } from "../../sharpening";
import { type Leaving, Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { Failure, Pending, toast } from "../../ui";
import { useWorkspace } from "../../workspace";
import { PairWork } from "./pair";
import pair from "./pair.css?url";
import { usePairWays } from "./pair-ways";
import { unreadPair } from "./pair-work";
import receipt from "./receipt.css?url";

const ADHOC: WorkTarget = { kind: "adhoc" };

/** A player's pair opened from the player: the session is asked only when there are several. */
export function PairFor({
  context,
  name,
  onClose,
}: {
  context: ProfileContext;
  name: string;
  onClose: () => void;
}) {
  const { guild, serverClock } = useWorkspace();
  const zone = context.timeZone ?? DEFAULT_TIMEZONE;
  const booked = activeReservations(context.profile, zone, serverClock).map(
    (item) => ({
      id: item.session_id,
      name: item.description,
      at: item.starts_at,
      booked: true,
    }),
  );
  const sessions = [
    ...booked,
    ...(context.events ?? [])
      .filter(({ id }) => !booked.some((item) => item.id === id))
      .map((item) => ({
        id: item.id,
        name: item.description,
        at: item.startsAt,
        booked: false,
      })),
  ];
  const [target, setTarget] = useState<WorkTarget | undefined>(() => {
    const [only, second] = sessions;
    if (second) return undefined;
    return only ? { kind: "event", id: only.id } : ADHOC;
  });
  const leaving = useRef<Leaving>(null);
  const eventId = target?.kind === "event" ? target.id : "";
  const roster = useEventRoster(guild, eventId, !!eventId);
  const event = eventId ? roster.data : undefined;
  const ways = usePairWays(context.profile.discord_id, event);
  const now = serverNowMs(serverClock) / 1000;
  const ask = sessions.length
    ? () => {
        const back = () => setTarget(undefined);
        if (leaving.current) leaving.current(back);
        else back();
      }
    : undefined;
  const styles = (
    <>
      <WorkStyles />
      <Styles href={pair} />
      <Styles href={receipt} />
    </>
  );
  if (!target)
    return (
      <Task title={`Sharpen for ${name}`} links onClose={onClose}>
        {styles}
        <RowList label="Sharpening for" cells={{ lead: true }}>
          {sessions.map((item) => (
            <ListRow
              key={item.id}
              item={item.id}
              lead={<CalendarClock aria-hidden />}
              name={item.name}
              meta={[
                `${dayWord(item.at, now, zone)}, ${clock(item.at, zone)}`,
                item.booked && "Booked",
              ]
                .filter(Boolean)
                .join(" · ")}
              open={
                <button
                  type="button"
                  onClick={() => setTarget({ kind: "event", id: item.id })}
                />
              }
              action={<ChevronRight aria-hidden />}
            />
          ))}
          <ListRow
            item="adhoc"
            lead={<UserPlus aria-hidden />}
            name={WALK_IN}
            meta="No session"
            open={<button type="button" onClick={() => setTarget(ADHOC)} />}
            action={<ChevronRight aria-hidden />}
          />
        </RowList>
      </Task>
    );
  if (eventId && (!event || !canRetainWork(roster.error)))
    return (
      <Task title={name} links onClose={onClose}>
        {styles}
        {roster.error ? (
          <Failure
            error={unreadPair(roster.error)}
            retry={() => void roster.refetch()}
          />
        ) : (
          <Pending />
        )}
      </Task>
    );
  return (
    <>
      {styles}
      <PairWork
        key={eventId}
        quiet
        player={context.profile.discord_id}
        name={name}
        event={event}
        leaving={leaving}
        onClose={onClose}
        onSession={ask}
        onRemove={() => ways.remove(name, onClose)}
        onDone={(outcome, said, who, completedAt) => {
          if (outcome !== "corrected") onClose();
          toast(
            `${who}, ${said}`,
            said === "sharpened" ? "success" : "neutral",
            {
              scope: ways.scope,
              undo:
                outcome !== "corrected" && completedAt && event
                  ? () => ways.undo(completedAt)
                  : undefined,
            },
          );
        }}
      />
    </>
  );
}

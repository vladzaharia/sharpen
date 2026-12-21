import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Check, ChevronDown, UserRoundPlus } from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useContext,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  FULL,
  GOALIES_FULL,
  ICE_JERSEY,
  IM_GOING,
  SKATERS_FULL,
} from "../../../src/copy";
import {
  gameSheet,
  publicRinkPath,
  rinkGuideFor,
  scheduleRinkGuide,
} from "../../../src/core/rink-guides";
import { publicUrl } from "../../../src/hosts";
import { useChangeMotion } from "../../brand";
import { type ServerClock, serverNowMs } from "../../server-clock";
import { Button, Failure, Sheet, toast } from "../../ui";
import { useWorkspace } from "../../workspace";
import { type IceSession, playerKey, useAct } from "../player/api";
import { iceClock, iceCount, iceName, iceRole } from "./ice-listings";
import { CalendarEntry, CalendarRow } from "./row";

type Props = {
  session: IceSession;
  timeZone: string;
  now: number;
  serverClock?: ServerClock;
  /** Find ice supplies the door-to-door times for just the roles that fit. */
  tripTimes?: ReactNode;
};
type Choice = "goalie" | "skater" | "going" | "remove";
const subscribe = (update: () => void) => onlineManager.subscribe(update);
const online = () => onlineManager.isOnline() && navigator.onLine;

export function useIceOnline() {
  return useSyncExternalStore(subscribe, online, () => true);
}

function RinkSite({ url, label }: { url: string; label: string }) {
  return (
    <a
      className="button button--quiet"
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`Rink site · ${label}`}
    >
      Rink site <ArrowUpRight size={16} aria-hidden />
    </a>
  );
}

function RinkSpots({ spots }: { spots: string }) {
  return spots.split(" · ").map((text, index) => (
    <Fragment key={text}>
      {index > 0 && " · "}
      {text === FULL || text === SKATERS_FULL || text === GOALIES_FULL ? (
        <span className="ice-full">{text}</span>
      ) : (
        text
      )}
    </Fragment>
  ));
}

const place = ({ rinkName, surface }: IceSession) =>
  surface ? `${rinkName} · ${surface}` : rinkName;

function PickSheet({
  session,
  timeZone,
  expired,
  offline,
  onClose,
  serverClock,
  tripTimes,
}: Pick<Props, "session" | "timeZone" | "serverClock" | "tripTimes"> & {
  expired: string | null;
  offline: boolean;
  onClose: () => void;
}) {
  const { guild, server } = useWorkspace();
  const guide = useContext(CalendarEntry)?.publicIceGuide;
  const act = useAct(guild);
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<{
    choice: Choice;
    message: string;
  } | null>(null);
  const preferred = useRef<HTMLButtonElement>(null);
  const { kind, source, monday, key, rinkId, startsAt, mine } = session;
  const facility =
    rinkGuideFor(session.rinkName, session.surface) ??
    scheduleRinkGuide(rinkId, session.surface);
  const { date, local, visitor, rink } = iceClock(session, timeZone);
  const current = mine ? (session.as ?? "going") : null;
  const choices: Exclude<Choice, "remove">[] =
    kind === "drop-in"
      ? tripTimes
        ? session.goingAs
        : ["skater", "goalie"]
      : ["going"];
  const available = (choice: Choice) => {
    if (choice === "remove") return mine;
    if (!session.canGo) return false;
    return choice === "going" || session.goingAs.includes(choice);
  };
  const initial =
    current && available(current)
      ? current
      : kind === "drop-in"
        ? session.defaultAs
        : "going";
  const save = async (choice: Choice) => {
    if (
      pending ||
      expired ||
      offline ||
      choice === current ||
      !available(choice)
    )
      return;
    if (serverClock && serverNowMs(serverClock) >= startsAt * 1000) {
      void client.invalidateQueries({ queryKey: playerKey(guild) });
      return;
    }
    const scope = `ice:${guild}:${key}`;
    setPending(true);
    setFailed(null);
    const as = choice === "skater" || choice === "goalie" ? choice : undefined;
    const result = await act(
      key,
      "ice-pick",
      {
        kind,
        monday,
        rinkId,
        key,
        going: choice !== "remove",
        as,
      },
      scope,
    );
    // A lost reply may follow a committed choice. Reconcile from the same
    // read as the other app, and useAct retains the request id for Retry.
    if (result.ok) {
      onClose();
      const reminder =
        result.data.mine && result.data.jersey ? ` · ${ICE_JERSEY}` : "";
      toast(
        result.data.mine
          ? result.data.as
            ? `Going · ${iceRole(result.data.as)}${reminder}`
            : `Going${reminder}`
          : "Pick removed",
        "neutral",
        scope,
      );
    } else {
      setFailed({ choice, message: result.message });
      setPending(false);
    }
    void client.invalidateQueries({ queryKey: playerKey(guild) });
  };
  const error =
    failed &&
    available(failed.choice) &&
    (failed.choice === "remove" ? mine : failed.choice !== current)
      ? failed
      : null;
  return (
    <Sheet
      title={iceName(kind)}
      onClose={onClose}
      busy={pending}
      initialFocus={
        !expired && !offline && session.canGo ? preferred : undefined
      }
      className="ice-sheet"
    >
      <div className="ice-summary">
        <strong>{place(session)}</strong>
        <span>
          {date} · {local}
        </span>
        {visitor && <span>{visitor}</span>}
        {(expired || offline) && <span>{expired ?? "Offline"}</span>}
      </div>
      <dl className="ice-facts">
        {source && rink && (
          <>
            <dt>{source.areaName}</dt>
            <dd>{rink}</dd>
          </>
        )}
        {!offline && !expired && session.spots && (
          <>
            <dt>Rink</dt>
            <dd>
              <RinkSpots spots={session.spots} />
            </dd>
          </>
        )}
        {session.goingCount > 0 && (
          <>
            <dt>Going</dt>
            <dd>{iceCount(session)}</dd>
          </>
        )}
      </dl>
      {tripTimes}
      {!expired && !offline && (
        <fieldset className="ice-pick" disabled={pending} aria-busy={pending}>
          <legend>Visible to {server?.name ?? "your club"}</legend>
          <div data-tour={guide ? "player-ice-going" : undefined}>
            {choices.map((choice) => (
              <Button
                key={choice}
                ref={initial === choice ? preferred : undefined}
                aria-pressed={current === choice}
                disabled={!available(choice)}
                variant={
                  current === choice || choice === "going"
                    ? "primary"
                    : "secondary"
                }
                onClick={() => void save(choice)}
              >
                {current === choice ? (
                  <Check size={16} aria-hidden />
                ) : (
                  choice === "going" && <UserRoundPlus size={18} aria-hidden />
                )}
                {choice === "going" ? IM_GOING : iceRole(choice)}
              </Button>
            ))}
          </div>
        </fieldset>
      )}
      {!expired && !offline && error && (
        <Failure
          error={new Error(error.message)}
          retry={() => void save(error.choice)}
        />
      )}
      <div className="ice-actions">
        {mine && !expired && !offline && (
          <Button
            disabled={pending}
            variant="quiet"
            className="ice-remove"
            onClick={() => void save("remove")}
          >
            Remove pick
          </Button>
        )}
        {facility && (
          <a
            className="button button--secondary"
            rel="noopener noreferrer"
            target="_blank"
            href={publicUrl(
              publicRinkPath(
                facility.id,
                gameSheet(facility, session.rinkName, session.surface),
              ),
              location.origin,
            )}
          >
            Rink guide
          </a>
        )}
        {source && <RinkSite url={source.url} label={session.rinkName} />}
      </div>
    </Sheet>
  );
}

export function IceRow({
  session,
  timeZone,
  now,
  serverClock,
  tripTimes,
}: Props) {
  const [open, setOpen] = useState(false);
  const connected = useIceOnline();
  const guide = useContext(CalendarEntry)?.publicIceGuide;
  const { startsAt, endsAt, kind, mine, spots, as } = session;
  const expired =
    session.state === "started" || now >= startsAt
      ? now >= endsAt
        ? "Ended"
        : "In progress"
      : null;
  const label = mine
    ? iceRole(as)
    : expired || !connected || !session.canGo
      ? "Details"
      : "Choose";
  const motion = useChangeMotion<HTMLSpanElement>(label, "receipt");
  const { date, local } = iceClock(session, timeZone);
  const title = [iceName(kind), session.name, session.group]
    .filter((word, index, all) => word && all.indexOf(word) === index)
    .join(" · ");
  const show = () => setOpen(true);
  return (
    <CalendarRow
      title={title}
      timeZone={timeZone}
      startsAt={startsAt}
      endsAt={endsAt}
      now={now}
      place={place(session)}
      footer={tripTimes}
      link={(contents) => (
        <button type="button" aria-haspopup="dialog" onClick={show}>
          {contents}
        </button>
      )}
      action={
        <>
          <Button
            aria-haspopup="dialog"
            data-tour={
              guide && !expired && connected && session.canGo
                ? "player-ice-time"
                : undefined
            }
            aria-label={`${label} · ${title} · ${place(session)} · ${date} · ${local}`}
            onClick={show}
          >
            <span ref={motion}>{label}</span>
            {mine && <ChevronDown size={14} aria-hidden />}
          </Button>
          {open && (
            <PickSheet
              session={session}
              timeZone={timeZone}
              serverClock={serverClock}
              tripTimes={tripTimes}
              expired={expired}
              offline={!connected}
              onClose={() => setOpen(false)}
            />
          )}
        </>
      }
    >
      <span>
        {expired ??
          (!connected ? (
            "Offline"
          ) : spots ? (
            <RinkSpots spots={spots} />
          ) : (
            iceCount(session)
          ))}
      </span>
    </CalendarRow>
  );
}

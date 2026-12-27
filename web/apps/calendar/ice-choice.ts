import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import { DIDNT_GO, goingWord, ICE_JERSEY } from "../../../src/copy";
import { type ServerClock, serverNowMs } from "../../server-clock";
import { toast } from "../../ui";
import { useWorkspace } from "../../workspace";
import { type IceSession, playerKey, useAct } from "../player/api";
import { dayInWords } from "../player/shared";
import { iceRole } from "./ice-listings";

export type IceChoice = "goalie" | "skater" | "going" | "remove";

const subscribe = (update: () => void) => onlineManager.subscribe(update);
const online = () => onlineManager.isOnline() && navigator.onLine;

export function useIceOnline() {
  return useSyncExternalStore(subscribe, online, () => true);
}

/** Ice that has begun takes no plan any more. */
export const iceExpired = (
  {
    state,
    startsAt,
    endsAt,
  }: Pick<IceSession, "state" | "startsAt" | "endsAt">,
  now: number,
) =>
  state === "started" || now >= startsAt
    ? now >= endsAt
      ? "Ended"
      : "In progress"
    : null;

/** From its beginning and for a week after, one says that one went. */
export const saysWent = (
  { startsAt, wentUntil }: Pick<IceSession, "startsAt" | "wentUntil">,
  now: number,
) => now >= startsAt && !!wentUntil && now < wentUntil;

/** Going to public ice or having been there, as what, and taking it back. */
export function useIceChoice(
  session: IceSession,
  {
    expired,
    went = false,
    offline,
    timeZone,
    serverClock,
    onDone,
  }: {
    expired: string | null;
    /** It has begun, and one may still say that one went. */
    went?: boolean;
    offline: boolean;
    timeZone: string;
    serverClock?: ServerClock;
    onDone(choice: IceChoice): void;
  },
  /** Find ice offers only the roles that fit the trip. */
  roles: ("skater" | "goalie")[] = ["skater", "goalie"],
) {
  const { guild } = useWorkspace();
  const act = useAct(guild);
  const client = useQueryClient();
  const [pending, setPending] = useState<IceChoice | null>(null);
  const [failed, setFailed] = useState<{
    choice: IceChoice;
    message: string;
  } | null>(null);
  const { kind, monday, key, rinkId, startsAt, mine } = session;
  const current: "goalie" | "skater" | "going" | null = !mine
    ? null
    : session.as === "goalie" || session.as === "skater"
      ? session.as
      : "going";
  const choices: ("goalie" | "skater" | "going")[] =
    kind === "drop-in" ? roles : ["going"];
  const available = (choice: IceChoice) => {
    if (choice === "remove") return mine;
    // Nobody is too many for ice that is over.
    if (went) return true;
    if (!session.canGo) return false;
    return choice === "going" || session.goingAs.includes(choice);
  };
  const save = async (choice: IceChoice) => {
    if (
      pending ||
      (expired && !went) ||
      offline ||
      choice === current ||
      !available(choice)
    )
      return;
    if (!went && serverClock && serverNowMs(serverClock) >= startsAt * 1000) {
      void client.invalidateQueries({ queryKey: playerKey(guild) });
      return;
    }
    const scope = `ice:${guild}:${key}`;
    setPending(choice);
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
        went: went || undefined,
      },
      scope,
    );
    // A lost reply may follow a committed choice. Reconcile from the same
    // read as the other app, and useAct retains the request id for Try again.
    setPending(null);
    if (result.ok) {
      onDone(choice);
      const reminder =
        !went && result.data.mine && result.data.jersey
          ? `. ${ICE_JERSEY}`
          : "";
      const day = dayInWords(startsAt, Math.floor(Date.now() / 1000), timeZone);
      toast(
        result.data.mine
          ? `${goingWord(went)} ${day}${result.data.as ? `, ${iceRole(result.data.as).toLowerCase()}` : ""}${reminder}`
          : went
            ? DIDNT_GO
            : "Pick removed",
        "success",
        scope,
      );
    } else setFailed({ choice, message: result.message });
    void client.invalidateQueries({ queryKey: playerKey(guild) });
  };
  const error =
    failed &&
    available(failed.choice) &&
    (failed.choice === "remove" ? mine : failed.choice !== current)
      ? failed
      : null;
  return { choices, current, pending, error, available, save };
}

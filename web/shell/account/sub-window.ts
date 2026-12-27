import { useCallback, useEffect, useState } from "react";
import { subUntil } from "../../../src/copy";
import { subWindows } from "../../../src/core/sub-window";
import type { SubWindow } from "../../../src/team/player-prefs";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import type { PlayerMe, Read } from "../../apps/player/api";
import { useProfileWrite } from "../../apps/player/shared";
import { serverNowMs, useSessionClock } from "../../session-clock";

/** The one time a person can be asked to sub until: read, chosen and saved. */
export function useSubWindow(data: Read<PlayerMe>, inline = true) {
  const { isBusy, write } = useProfileWrite();
  const [said, say] = useState("");
  const [failed, fail] = useState<{ message: string; tried: SubWindow }>();
  const [sent, setSent] = useState<SubWindow>();
  const [waiting, wait] = useState<SubWindow | null>(null);
  const zone = data.timeZone ?? DEFAULT_TIMEZONE;
  const saved = data.prefs?.subAvailableUntil;
  const version = data.prefs?.subVersion ?? 0;
  const now = useSessionClock(
    [{ startsAt: saved ?? 0 }, { startsAt: waiting?.until ?? 0 }],
    zone,
    data.serverClock,
    true,
  );
  const active = saved && saved > now ? saved : undefined;
  const choices = subWindows(now, zone, active);
  const until = choices[0]?.until;
  const send = useCallback(
    async (subWindow: SubWindow) => {
      fail(undefined);
      setSent(subWindow);
      const outcome = await write(
        "sub-window",
        "settings-save",
        { subWindow },
        {
          waitForRead: true,
          recheck: true,
          inlineFailure: inline,
          saysChanged: inline,
        },
      );
      setSent(undefined);
      if (!outcome.ok) {
        if (inline) fail({ message: outcome.message, tried: subWindow });
        return;
      }
      const end = subWindow.until;
      const time =
        end &&
        subWindows(serverNowMs(data.serverClock) / 1000, zone, end).find(
          (choice) => choice.until === end,
        );
      if (time) say(subUntil(time.label));
      else if (!end) say("Availability hidden.");
    },
    [write, data.serverClock, zone, inline],
  );

  // Hold only on this account's open form. Never grant a stale audience,
  // extend a deadline on reconnect, or claim that an offline tap saved.
  useEffect(() => {
    if (!waiting) return;
    if (
      version !== waiting.expectedVersion ||
      (waiting.until && waiting.until <= now)
    ) {
      wait(null);
      return;
    }
    const resume = () => {
      if (!navigator.onLine) return;
      wait(null);
      if (
        !waiting.until ||
        serverNowMs(data.serverClock) < waiting.until * 1000
      )
        void send(waiting);
    };
    window.addEventListener("online", resume, { once: true });
    resume();
    return () => window.removeEventListener("online", resume);
  }, [waiting, version, now, send, data.serverClock]);

  const change = (next: number | null) => {
    const subWindow = { until: next, expectedVersion: version };
    if (navigator.onLine) void send(subWindow);
    else {
      fail(undefined);
      // Back to what the server holds: nothing is left to send.
      wait((next ?? undefined) === active ? null : subWindow);
    }
  };
  return {
    zone,
    now,
    active,
    choices,
    until,
    said,
    failed,
    waiting,
    sent,
    saving: isBusy("sub-window"),
    change,
    cancel: () => wait(null),
    /** Sends what was tried again, against what is saved now. */
    retry: () => failed && change(failed.tried.until ?? null),
  };
}

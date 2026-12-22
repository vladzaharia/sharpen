import { ChevronDown, Clock, UserRoundPlus } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import {
  SUB_AVAILABLE,
  SUB_BEFORE,
  subAudience,
  subUntil,
} from "../../../src/copy";
import { subWindows } from "../../../src/core/sub-window";
import type { SubWindow } from "../../../src/team/player-prefs";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { serverNowMs, useSessionClock } from "../../session-clock";
import { Button, Panel, SelectField, Switch } from "../../ui";
import type { PlayerMe, Read } from "./api";
import { useProfileWrite } from "./shared";

export function SubAvailability({
  data,
  compact = false,
}: {
  data: Read<PlayerMe>;
  compact?: boolean;
}) {
  const id = useId();
  const [message, announce] = useState("");
  const [failure, fail] = useState("");
  const { isBusy, write } = useProfileWrite();
  const [picked, pick] = useState<number>();
  const [waiting, wait] = useState<SubWindow | null>(null);
  const audience = useId();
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
  const choices = subWindows(now, zone, active ?? picked);
  const until = choices[0]?.until;
  const send = useCallback(
    async (subWindow: SubWindow) => {
      fail("");
      const outcome = await write(
        "sub-window",
        "settings-save",
        { subWindow },
        {
          waitForRead: true,
          recheck: true,
          inlineFailure: compact,
          saysChanged: compact,
        },
      );
      if (!outcome.ok) {
        if (compact) fail(outcome.message);
        return;
      }
      pick(undefined);
      const end = subWindow.until;
      const time =
        end &&
        subWindows(serverNowMs(data.serverClock) / 1000, zone, end).find(
          (choice) => choice.until === end,
        );
      if (time) announce(subUntil(time.label));
      else if (!end) announce("Availability hidden.");
    },
    [write, data.serverClock, zone, compact],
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
    else wait(subWindow);
  };
  const prefs = data.prefs;
  if (!prefs || prefs.subRequests === "off" || !until) return null;
  const pending = isBusy("sub-window") || !!waiting;
  const toggle = (
    <Switch
      id={id}
      label={SUB_AVAILABLE}
      hideLabel
      aria-label={SUB_AVAILABLE}
      aria-describedby={audience}
      checked={!!active}
      pending={pending}
      onCheckedChange={(enabled) => change(enabled ? until : null)}
    />
  );
  const select = (value: string) =>
    active ? change(Number(value)) : pick(Number(value));
  const contents = (
    <>
      <span className="sr-only" role="status">
        {message}
      </span>
      <p className="settings-any" id={audience}>
        {subAudience(prefs.subRequests, !!active, compact)}
      </p>
      {compact ? (
        <label className="account-until">
          <span className="account-label">
            <Clock size={20} aria-hidden />
            {SUB_BEFORE}
          </span>
          <span className="account-time">
            <span aria-hidden>{choices[0]?.label}</span>
            <ChevronDown size={16} aria-hidden />
            <select
              value={String(until)}
              disabled={pending}
              onChange={(event) => select(event.currentTarget.value)}
            >
              {choices.map((choice) => (
                <option key={choice.until} value={String(choice.until)}>
                  {choice.label}
                </option>
              ))}
            </select>
          </span>
        </label>
      ) : (
        <SelectField
          label={SUB_BEFORE}
          value={String(until)}
          options={choices.map((choice) => ({
            value: String(choice.until),
            label: choice.label,
          }))}
          disabled={pending}
          onValueChange={select}
        />
      )}
      {failure && (
        <p className="field-error" role="alert">
          {failure}
        </p>
      )}
      {waiting && (
        <div className="settings-row">
          <span className="settings-grow" role="status">
            Waiting for connection
          </span>
          <Button onClick={() => wait(null)}>Cancel</Button>
        </div>
      )}
    </>
  );
  return compact ? (
    <div className="account-availability">
      <div className="account-toggle">
        <label htmlFor={id} className="account-label">
          <UserRoundPlus size={20} aria-hidden />
          {SUB_AVAILABLE}
        </label>
        {toggle}
      </div>
      {contents}
    </div>
  ) : (
    <Panel
      title={SUB_AVAILABLE}
      className="settings-panel settings-availability"
      actions={toggle}
    >
      {contents}
    </Panel>
  );
}

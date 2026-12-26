import { ChevronRight } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { Reveal } from "../../../packages/ui/src/reveal";
import { Slab } from "../../../packages/ui/src/slab";
import { toast } from "../../../packages/ui/src/toast";
import {
  DUTY_NAMES,
  DUTY_ON_WORDS,
  POSITION_NAMES,
  REMINDER_LEVELS,
  REVIEW_MESSAGES_SAY,
  SUB_REQUEST_WORDS,
  SUB_REQUESTS,
  subAt,
  TEST_DM_SEND,
  TEST_DM_SENT,
  testDmWait,
} from "../../../src/copy";
import { serverNowMs, useSessionClock } from "../../session-clock";
import { ACCOUNT_TITLE, AccountDoor } from "../../shell/account/context";
import { useSubWindow } from "../../shell/account/sub-window";
import { cutoffs } from "../../shell/account/words";
import { useSide } from "../../shell/area";
import { Button, Switch } from "../../ui";
import { rememberRun, runKey, storedRun } from "../run";
import type { PlayerMe, Read } from "./api";
import { useProfileWrite } from "./shared";
import { useKept } from "./use-kept";

type Mine = Read<PlayerMe>;

const SUB_AT = ["C", "W", "D", "G"] as const;

/** Who may ask me to sub, where, and until when. Each choice is saved when it is pressed. */
export function SubRequests({ data }: { data: Mine }) {
  const { write } = useProfileWrite();
  const [said, say] = useState("");
  const [asks, setAsks] = useKept(
    data.prefs?.subRequests ?? "off",
    async (subRequests) => {
      const outcome = await write(
        "sub-requests",
        "settings-save",
        { subRequests },
        { waitForRead: true },
      );
      if (outcome.ok)
        say(`Sub requests: ${SUB_REQUESTS[subRequests].toLowerCase()}.`);
    },
  );
  // The server reads an empty list as every position, so none is never sent.
  const [at, setAt] = useKept<readonly string[]>(
    data.prefs?.subPositions ?? [],
    async (subPositions) => {
      const outcome = await write(
        "sub-positions",
        "settings-save",
        { subPositions: SUB_AT.filter((p) => subPositions.includes(p)) },
        { waitForRead: true },
      );
      if (outcome.ok)
        say(
          subAt(
            SUB_AT.filter((p) => subPositions.includes(p)).map(
              (p) => POSITION_NAMES[p],
            ),
          ),
        );
    },
  );
  const on: readonly string[] = at.length ? at : SUB_AT;
  return (
    <>
      <span className="sr-only" role="status">
        {said}
      </span>
      <div data-tour="player-sub-requests">
        <Slab
          label="Sub requests"
          options={(
            Object.keys(SUB_REQUESTS) as (keyof typeof SUB_REQUESTS)[]
          ).map((value) => ({ value, label: SUB_REQUESTS[value] }))}
          value={asks}
          onChange={(value) => void setAsks(value)}
        />
      </div>
      <p className="stride-settings__says">{SUB_REQUEST_WORDS[asks]}</p>
      <Reveal when={asks !== "off"} className="stride-settings__more">
        <h3>Sub positions</h3>
        <ul className="stride-settings__flips" aria-label="Sub positions">
          {SUB_AT.map((position) => (
            <li key={position}>
              <Switch
                label={POSITION_NAMES[position]}
                checked={on.includes(position)}
                onCheckedChange={(enabled) => {
                  const picks = SUB_AT.filter((p) =>
                    p === position ? enabled : on.includes(p),
                  );
                  if (!picks.length)
                    return toast(
                      "Keep one position, or turn sub requests off",
                      "neutral",
                    );
                  void setAt(picks.length === SUB_AT.length ? [] : picks);
                }}
              />
            </li>
          ))}
        </ul>
        <Available data={data} />
      </Reveal>
    </>
  );
}

/** Until when I can be asked. It is set in the account, where the switch is. */
function Available({ data }: { data: Mine }) {
  const { active, now, zone } = useSubWindow(data);
  const door = useContext(AccountDoor);
  if (!door) return null;
  const [end] = active
    ? cutoffs([{ until: active, label: "" }], now, zone)
    : [];
  return (
    <RowList
      label="Available to sub"
      cells={{ last: true }}
      className="stride-settings__plain"
    >
      <ListRow
        name="Available to sub"
        open={
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => door.menu.show(ACCOUNT_TITLE)}
          />
        }
        menu={
          <span className="stride-settings__value">
            {end ? `Until ${end.time} ${end.unit}` : "Off"}
            <ChevronRight size={18} aria-hidden />
          </span>
        }
      />
    </RowList>
  );
}

export const levelName = (level: string) =>
  REMINDER_LEVELS.find((row) => row.value === level)?.label;

/** What Discord sends me. */
export function Reminders({ data }: { data: Mine }) {
  const { isBusy, write } = useProfileWrite();
  const [said, say] = useState("");
  const available = data.testDmAvailableAt ?? 0;
  const now = useSessionClock(
    [],
    data.timeZone,
    data.serverClock,
    available * 1000 > serverNowMs(data.serverClock) ? 1 : false,
  );
  const wait = Math.ceil(available - now);
  const [level, setLevel] = useKept(
    data.prefs?.reminders ?? "all",
    async (reminders) => {
      const outcome = await write(
        "reminders",
        "settings-save",
        { reminders },
        { waitForRead: true },
      );
      if (outcome.ok) say(`Reminders: ${levelName(reminders)?.toLowerCase()}.`);
    },
  );
  const [reviews, setReviews] = useKept(data.prefs?.reviews, async (on) => {
    const outcome = await write(
      "reviews",
      "settings-save",
      { reviews: on },
      { waitForRead: true },
    );
    if (outcome.ok) say(`Reviews ${on ? "on" : "off"}.`);
  });
  return (
    <>
      <span className="sr-only" role="status">
        {said}
      </span>
      <Slab
        label="Discord reminders"
        options={REMINDER_LEVELS.map(({ value, label }) => ({
          value,
          label: (
            <span
              data-tour={
                value === "essentials" ? "player-reminders" : undefined
              }
            >
              {label}
            </span>
          ),
        }))}
        value={level}
        onChange={(value) => void setLevel(value)}
      />
      <p className="stride-settings__says">
        {REMINDER_LEVELS.find((row) => row.value === level)?.description}
      </p>
      {reviews !== undefined && (
        <>
          <Switch
            label="Reviews"
            checked={reviews}
            disabled={isBusy("reviews")}
            onCheckedChange={(on) => void setReviews(on)}
          />
          <p className="stride-settings__says">{REVIEW_MESSAGES_SAY}</p>
        </>
      )}
      <Button
        className="stride-settings__wide stride-settings__test"
        data-tour="player-messages"
        disabled={isBusy("test-dm") || wait > 0}
        onClick={async () => {
          const outcome = await write(
            "test-dm",
            "test-dm",
            {},
            { waitForRead: true, recheck: true },
          );
          if (outcome.ok) outcome.notify(TEST_DM_SENT);
        }}
      >
        {TEST_DM_SEND}
      </Button>
      {wait > 0 && <p className="stride-settings__says">{testDmWait(wait)}</p>}
    </>
  );
}

const DUTIES = Object.keys(DUTY_NAMES) as (keyof typeof DUTY_NAMES)[];

/** What captains can pick me for, at the team in the address or the one looked at last. */
export function Duties({ data, asked }: { data: Mine; asked: string }) {
  const side = useSide();
  const { isBusy, write } = useProfileWrite();
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [said, say] = useState("");
  const key = runKey("player", `duties-${data.personId}`, data.guildId);
  const known = (id: unknown) => data.teams.find((club) => club.id === id)?.id;
  const [remembered] = useState(() =>
    storedRun(key, known, data.timeZone, data.serverClock),
  );
  const [picked, setPicked] = useState<string>();
  const chosen = known(picked ?? asked) ?? remembered;
  const team = data.teams.find((club) => club.id === chosen) ?? data.teams[0];
  useEffect(() => {
    if (chosen) rememberRun(key, chosen, data.timeZone, data.serverClock);
  }, [chosen, key, data.timeZone, data.serverClock]);
  if (!team) return null;
  const several = data.teams.length > 1;
  const held = data.dutyOptIns.find((row) => row.teamId === team.id)?.duties;
  const toggle = async (duty: keyof typeof DUTY_NAMES, on: boolean) => {
    const row = `${team.id}:${duty}`;
    setPending((was) => ({ ...was, [row]: on }));
    const outcome = await write(
      row,
      "duty-opt-in",
      { teamId: team.id, duty, on },
      { waitForRead: true },
    );
    if (outcome.ok) {
      const name = several
        ? `${team.name}, ${DUTY_NAMES[duty]}`
        : DUTY_NAMES[duty];
      say(on ? `${name} on. ${DUTY_ON_WORDS}` : `${name} off.`);
    }
    setPending(({ [row]: _gone, ...rest }) => rest);
  };
  return (
    <>
      <span className="sr-only" role="status">
        {said}
      </span>
      {several && (
        <Slab
          label="Team"
          options={data.teams.map((club) => ({
            value: club.id,
            label: club.name,
          }))}
          value={team.id}
          onChange={(id) => {
            setPicked(id);
            side.replace(`duties/${id}`);
          }}
        />
      )}
      <ul
        className="stride-settings__flips"
        aria-label="Duties captains can pick you for"
      >
        {DUTIES.map((duty) => {
          const row = `${team.id}:${duty}`;
          return (
            <li key={row}>
              <Switch
                label={DUTY_NAMES[duty]}
                checked={pending[row] ?? held?.includes(duty) ?? false}
                pending={isBusy(row)}
                onCheckedChange={(on) => void toggle(duty, on)}
              />
            </li>
          );
        })}
      </ul>
      <p className="stride-settings__says">{DUTY_ON_WORDS}</p>
    </>
  );
}

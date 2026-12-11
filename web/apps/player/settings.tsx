import { useQuery } from "@tanstack/react-query";
import { ChevronUp } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  DUTY_NAMES,
  PHONE,
  PHONE_CLEARED_LINE,
  PHONE_SAVED_BY,
  PHONE_WHO,
  POSITION_NAMES,
  REMINDER_LEVELS,
  SUB_REQUESTS,
  TEST_DM,
  TEST_DM_SENT,
} from "../../../src/copy";
import { Segmented } from "../../team/segmented";
import { Button, Empty, Failure, Field, Form, Panel, toast } from "../../ui";
import { useWorkspace } from "../../workspace";
import { meQuery, type PlayerMe } from "./api";
import { PlayerApp } from "./app";
import { PlayerLoading, useWrite } from "./shared";
import "./css/settings.css";

type Position = "C" | "W" | "D";
const SKATING: readonly Position[] = ["C", "W", "D"];
type Kind = "skater" | "goalie";

/* Phone: US numbers format as they are typed; a plus keeps what was typed for the server to read. */

function formatPhone(input: string): string {
  const digits = input.replace(/\D/g, "");
  if (input.trim().startsWith("+")) return `+${digits.slice(0, 15)}`;
  const own =
    digits.length > 10 && digits.startsWith("1") ? digits.slice(1) : digits;
  const ten = own.slice(0, 10);
  if (!ten) return "";
  if (ten.length < 4) return `(${ten}`;
  if (ten.length < 7) return `(${ten.slice(0, 3)}) ${ten.slice(3)}`;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}
/** The stored number (E.164) as it is typed: US numbers without the country code. */
const showPhone = (stored: string | null) => {
  if (!stored) return "";
  const digits = stored.replace(/\D/g, "");
  return stored.startsWith("+1") && digits.length === 11
    ? formatPhone(digits.slice(1))
    : formatPhone(stored);
};
const phoneValid = (value: string) =>
  value.startsWith("+")
    ? /^\+[1-9]\d{7,14}$/.test(value)
    : /^\(\d{3}\) \d{3}-\d{4}$/.test(value);

function PhoneSection({
  phone,
  source,
}: {
  phone: string | null;
  source: PlayerMe["phoneSource"];
}) {
  const { busy, write } = useWrite();
  const [value, setValue] = useState(showPhone(phone));
  const [saved, setSaved] = useState(showPhone(phone));
  const [error, setError] = useState<string | null>(null);
  const [written, setWritten] = useState(false);
  const dirty = value !== saved;
  const by =
    source?.by && source.by !== "self" ? PHONE_SAVED_BY[source.by] : null;
  const note = written
    ? null
    : phone !== null
      ? by
      : source?.refused
        ? PHONE_CLEARED_LINE
        : null;
  const send = async (next: string) => {
    setError(null);
    const outcome = await write("phone", "phone-save", { phone: next });
    if (outcome.ok) {
      setValue(next);
      setSaved(next);
      setWritten(true);
      toast(next ? "Phone saved." : "Phone cleared.");
    } else if (outcome.kind === "failed" && outcome.field === "phone")
      setError(outcome.message);
  };
  const working = busy === "phone";
  return (
    <Panel className="settings-panel settings-pad">
      <Form
        className="settings-phone"
        onSubmit={(event) => {
          event.preventDefault();
          if (value && phoneValid(value)) void send(value);
        }}
      >
        <Field label={PHONE} error={error}>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="Add your number"
            value={value}
            disabled={working}
            onChange={(event) => {
              setError(null);
              setValue(formatPhone(event.target.value));
            }}
          />
        </Field>
        {note && <p className="settings-who">{note}</p>}
        <p className="settings-who">{PHONE_WHO}</p>
        <div className="settings-actions">
          <Button
            type="submit"
            variant="primary"
            disabled={working || !dirty || !phoneValid(value)}
          >
            Save
          </Button>
          <Button
            disabled={working || (!value && !saved)}
            onClick={() => void send("")}
          >
            Clear
          </Button>
        </div>
      </Form>
    </Panel>
  );
}

/* Positions: skater or goalie, and a skater's ranked choices. */

function ranking(data: PlayerMe): Position[] {
  const first = data.positions.filter((p): p is Position =>
    SKATING.includes(p as Position),
  );
  return [...first, ...SKATING.filter((p) => !first.includes(p))];
}

function PositionsSection({ data }: { data: PlayerMe }) {
  const { busy, write } = useWrite();
  const [pending, setPending] = useState<{
    kind: Kind;
    order: Position[];
  } | null>(null);
  // The server's answer replaces the guess once it has been read back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh read is the trigger
  useEffect(() => setPending(null), [data]);
  const kind: Kind =
    pending?.kind ?? (data.kind === "goalie" ? "goalie" : "skater");
  const order = pending?.order ?? ranking(data);
  const save = async (next: { kind: Kind; order: Position[] }) => {
    setPending(next);
    const outcome = await write("positions", "settings-save", {
      positions:
        next.kind === "goalie"
          ? { kind: "goalie" }
          : {
              kind: "skater",
              C: next.order.indexOf("C") + 1,
              W: next.order.indexOf("W") + 1,
              D: next.order.indexOf("D") + 1,
            },
    });
    if (!outcome.ok) setPending(null);
    else
      toast(
        next.kind === "goalie"
          ? "Goalie first."
          : `${POSITION_NAMES[next.order[0] ?? "C"]} first.`,
      );
  };
  const working = busy === "positions";
  return (
    <Panel title="Positions" className="settings-panel">
      <div className="settings-segments">
        <Segmented label="Plays first" hideLabel>
          {(["skater", "goalie"] as const).map((value) => (
            <Button
              key={value}
              aria-pressed={kind === value}
              disabled={working}
              onClick={() => void save({ kind: value, order })}
            >
              {value === "skater" ? "Skater" : POSITION_NAMES.G}
            </Button>
          ))}
        </Segmented>
      </div>
      {kind === "skater" ? (
        <ol className="settings-list settings-ranks">
          {order.map((position, at) => (
            <li key={position} className="settings-row">
              <span className="settings-ord">{at + 1}</span>
              <span className="settings-grow">{POSITION_NAMES[position]}</span>
              {at > 0 ? (
                <button
                  type="button"
                  className="settings-icon"
                  aria-label={`Move ${POSITION_NAMES[position]} up`}
                  disabled={working}
                  onClick={() => {
                    const next = [...order];
                    next.splice(at - 1, 0, ...next.splice(at, 1));
                    void save({ kind: "skater", order: next });
                  }}
                >
                  <ChevronUp aria-hidden size={18} />
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </Panel>
  );
}

/* A choice that changes what someone receives says what, where it is chosen. Each starts on the saved value. */

const SUB_WORDS: Record<keyof typeof SUB_REQUESTS, string> = {
  off: "No sub asks",
  teams: "Asks from your teams",
  any: "Asks from any team",
};

function Choice<T extends string>({
  name,
  title,
  options,
  value,
  save,
  footer,
}: {
  name: string;
  title: string;
  options: { value: T; label: string; words: string }[];
  value: T;
  save: (value: T) => Promise<boolean>;
  footer?: ReactNode;
}) {
  const [picked, setPicked] = useState<T>(value);
  // The server's answer replaces the pick once it has been read back.
  useEffect(() => setPicked(value), [value]);
  const [working, setWorking] = useState(false);
  return (
    <Panel title={title} className="settings-panel">
      <fieldset className="settings-list settings-choice" disabled={working}>
        <legend className="sr-only">{title}</legend>
        {options.map((option) => (
          <label key={option.value} className="settings-row settings-pick">
            <input
              type="radio"
              name={name}
              checked={picked === option.value}
              onChange={async () => {
                const before = picked;
                setPicked(option.value);
                setWorking(true);
                const ok = await save(option.value);
                setWorking(false);
                if (!ok) setPicked(before);
              }}
            />
            <span className="settings-grow">
              <b>{option.label}</b>
              <span>{option.words}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {footer}
    </Panel>
  );
}

const SUB_AT = ["C", "W", "D", "G"] as const;

function SubPositionsSection({ held }: { held: string[] }) {
  const { busy, write } = useWrite();
  const [pending, setPending] = useState<string[] | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh read is the trigger
  useEffect(() => setPending(null), [held.join()]);
  const on = pending ?? held;
  return (
    <Panel title="Sub positions" className="settings-panel">
      <ul className="settings-list">
        {SUB_AT.map((position) => (
          <li key={position} className="settings-row">
            <label className="settings-grow" htmlFor={`sub-${position}`}>
              {POSITION_NAMES[position]}
            </label>
            <span className="settings-switch">
              <input
                id={`sub-${position}`}
                type="checkbox"
                role="switch"
                aria-checked={on.includes(position)}
                checked={on.includes(position)}
                disabled={busy === "sub-positions"}
                onChange={async (event) => {
                  const next = SUB_AT.filter((p) =>
                    p === position ? event.target.checked : on.includes(p),
                  );
                  setPending(next);
                  const outcome = await write(
                    "sub-positions",
                    "settings-save",
                    {
                      subPositions: [...next],
                    },
                  );
                  if (!outcome.ok) setPending(null);
                  else
                    toast(
                      next.length
                        ? `Sub at ${next.map((p) => POSITION_NAMES[p]).join(", ")}.`
                        : "Sub at any position.",
                    );
                }}
              />
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function PreferenceSections({ data }: { data: PlayerMe }) {
  const { isBusy, write } = useWrite();
  const prefs = data.prefs;
  if (!prefs) return null;
  return (
    <>
      <Choice
        name="reminders"
        value={prefs.reminders as (typeof REMINDER_LEVELS)[number]["value"]}
        title="Reminders"
        footer={
          <div className="settings-row">
            <Button
              variant="secondary"
              disabled={isBusy("test-dm")}
              onClick={async () => {
                const outcome = await write("test-dm", "test-dm", {});
                if (outcome.ok) toast(TEST_DM_SENT);
              }}
            >
              {TEST_DM}
            </Button>
          </div>
        }
        options={REMINDER_LEVELS.map((level) => ({
          value: level.value,
          label: level.label,
          words: level.description,
        }))}
        save={async (reminders) => {
          const outcome = await write("reminders", "settings-save", {
            reminders,
          });
          if (outcome.ok)
            toast(
              `Reminders: ${REMINDER_LEVELS.find((l) => l.value === reminders)?.label.toLowerCase()}.`,
            );
          return outcome.ok;
        }}
      />
      <Choice
        name="sub-requests"
        value={prefs.subRequests}
        title="Sub requests"
        options={(
          Object.keys(SUB_REQUESTS) as (keyof typeof SUB_REQUESTS)[]
        ).map((value) => ({
          value,
          label: SUB_REQUESTS[value],
          words: SUB_WORDS[value],
        }))}
        save={async (subRequests) => {
          const outcome = await write("sub-requests", "settings-save", {
            subRequests,
          });
          if (outcome.ok)
            toast(`Sub requests: ${SUB_REQUESTS[subRequests].toLowerCase()}.`);
          return outcome.ok;
        }}
      />
      <SubPositionsSection held={prefs.subPositions} />
    </>
  );
}

/* Duties: one panel per team, one switch per duty. */

const DUTY_CHIRP: Record<string, string> = {
  beer: "Cold ones.",
  pucks: "Biscuits.",
  water: "Fill the bottles.",
};
const DUTIES = Object.keys(DUTY_NAMES) as (keyof typeof DUTY_NAMES)[];

function DutiesSection({ data }: { data: PlayerMe }) {
  const { isBusy, write } = useWrite();
  const [pending, setPending] = useState<Record<string, boolean>>({});
  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh read is the trigger
  useEffect(() => setPending({}), [data]);
  const held = (teamId: string) =>
    data.dutyOptIns.find((row) => row.teamId === teamId)?.duties ?? [];
  if (!data.teams.length) return null;
  return (
    <>
      {data.teams.map((team) => {
        const on = (duty: string) =>
          pending[`${team.id}:${duty}`] ?? held(team.id).includes(duty);
        return (
          <Panel
            key={team.id}
            title={data.teams.length > 1 ? `Duties · ${team.name}` : "Duties"}
            className="settings-panel"
          >
            <ul className="settings-list">
              {DUTIES.map((duty) => {
                const key = `${team.id}:${duty}`;
                const writeKey = `duty:${key}`;
                const label = DUTY_NAMES[duty];
                return (
                  <li key={duty} className="settings-row">
                    <label className="settings-grow" htmlFor={`duty-${key}`}>
                      {label}
                    </label>
                    <span className="settings-switch">
                      <input
                        id={`duty-${key}`}
                        type="checkbox"
                        role="switch"
                        aria-checked={on(duty)}
                        checked={on(duty)}
                        disabled={isBusy(writeKey)}
                        onChange={async (event) => {
                          const next = event.target.checked;
                          setPending((was) => ({ ...was, [key]: next }));
                          const duties = DUTIES.filter((d) =>
                            d === duty ? next : on(d),
                          );
                          const outcome = await write(
                            writeKey,
                            "settings-save",
                            {
                              dutyOptIns: [{ teamId: team.id, duties }],
                            },
                          );
                          if (!outcome.ok)
                            setPending(({ [key]: _gone, ...rest }) => rest);
                          else
                            toast(
                              next
                                ? `${label} on. Captains can pick you.${DUTY_CHIRP[duty] ? ` ${DUTY_CHIRP[duty]}` : ""}`
                                : `${label} off.`,
                            );
                        }}
                      />
                    </span>
                  </li>
                );
              })}
            </ul>
          </Panel>
        );
      })}
    </>
  );
}

function Body({ data }: { data: PlayerMe }) {
  return (
    <div className="settings">
      <div className="settings__col">
        <PhoneSection
          phone={data.phone ?? null}
          source={data.phoneSource ?? null}
        />
        <PositionsSection data={data} />
        <PreferenceSections data={data} />
      </div>
      <div className="settings__col">
        <DutiesSection data={data} />
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { guild } = useWorkspace();
  const me = useQuery(meQuery(guild));
  return (
    <PlayerApp title="Settings">
      {me.isPending ? (
        <PlayerLoading rows={3} />
      ) : me.isError ? (
        <Failure error={me.error} retry={() => void me.refetch()} />
      ) : me.data.personId ? (
        <Body data={me.data} />
      ) : (
        <Empty>No profile yet.</Empty>
      )}
    </PlayerApp>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronUp } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  DUTY_NAMES,
  DUTY_ON_WORDS,
  PHONE,
  PHONE_CLEARED_LINE,
  PHONE_SAVED_BY,
  PHONE_WHO,
  POSITION_NAMES,
  REMINDER_LEVELS,
  SUB_AT_ANY,
  SUB_REQUEST_WORDS,
  SUB_REQUESTS,
  subAt,
  TEST_DM,
  TEST_DM_SENT,
} from "../../../src/copy";
import { Crest, LineDiagram, useChangeMotion } from "../../brand";
import { playerPaths } from "../../routes";
import { Segmented } from "../../team/segmented";
import { Button, Failure, Field, Form, IconButton, Panel } from "../../ui";
import { useWorkspace } from "../../workspace";
import { meQuery, type PlayerMe } from "./api";
import { PlayerApp } from "./app";
import { PlayerEmpty, PlayerLoading, playerSearch, useWrite } from "./shared";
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
      outcome.notify(next ? "Phone saved." : "Phone cleared.");
    } else if (outcome.kind === "failed" && outcome.field === "phone")
      setError(outcome.message);
  };
  const working = busy === "phone";
  return (
    <Form
      className="settings-phone"
      onSubmit={(event) => {
        event.preventDefault();
        if (!working && dirty && phoneValid(value)) void send(value);
      }}
    >
      <div className="settings-phone__field">
        <Field label={PHONE} error={error}>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            aria-describedby="player-phone-privacy"
            value={value}
            disabled={working}
            onChange={(event) => {
              setError(null);
              setValue(formatPhone(event.target.value));
            }}
          />
        </Field>
        <div id="player-phone-privacy">
          {note && <p>{note}</p>}
          <p>{PHONE_WHO}</p>
        </div>
      </div>
      <div className="player-actions">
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
      outcome.notify(
        next.kind === "goalie"
          ? "Goalie first."
          : `${POSITION_NAMES[next.order[0] ?? "C"]} first.`,
      );
  };
  const working = busy === "positions";
  const first = kind === "goalie" ? "G" : order[0];
  const diagram = useChangeMotion<HTMLSpanElement>(first, "pop");
  return (
    <Panel
      title="Positions"
      className="settings-panel"
      actions={
        <span ref={diagram}>
          <LineDiagram position={first} />
        </span>
      }
    >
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
                <IconButton
                  variant="quiet"
                  label={`Move ${POSITION_NAMES[position]} up`}
                  disabled={working}
                  onClick={() => {
                    const next = [...order];
                    next.splice(at - 1, 0, ...next.splice(at, 1));
                    void save({ kind: "skater", order: next });
                  }}
                >
                  <ChevronUp aria-hidden size={18} />
                </IconButton>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </Panel>
  );
}

/* A choice that changes what someone receives says what, where it is chosen. Each starts on the saved value. */

function Choice<T extends string>({
  name,
  title,
  options,
  value,
  save,
  actions,
}: {
  name: string;
  title: string;
  options: { value: T; label: string; words: string }[];
  value: T;
  save: (value: T) => Promise<boolean>;
  actions?: ReactNode;
}) {
  const [picked, setPicked] = useState<T>(value);
  // The server's answer replaces the pick once it has been read back.
  useEffect(() => setPicked(value), [value]);
  const [working, setWorking] = useState(false);
  return (
    <Panel title={title} actions={actions} className="settings-panel">
      <fieldset className="settings-list settings-choice" aria-busy={working}>
        <legend className="sr-only">{title}</legend>
        {options.map((option) => (
          <label key={option.value} className="settings-row settings-pick">
            <input
              type="radio"
              name={name}
              checked={picked === option.value}
              disabled={working && picked !== option.value}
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
    </Panel>
  );
}

function SettingSwitch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <li>
      <label className="settings-row settings-switch">
        <span className="settings-grow">{label}</span>
        <input
          type="checkbox"
          role="switch"
          aria-checked={checked}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
      </label>
    </li>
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
    <Panel
      title="Sub positions"
      className="settings-panel"
      actions={
        on.length === 0 ? (
          <span className="settings-any">{SUB_AT_ANY}</span>
        ) : undefined
      }
    >
      <ul className="settings-list">
        {SUB_AT.map((position) => (
          <SettingSwitch
            key={position}
            label={POSITION_NAMES[position]}
            checked={on.includes(position)}
            disabled={busy === "sub-positions"}
            onChange={async (enabled) => {
              const next = SUB_AT.filter((p) =>
                p === position ? enabled : on.includes(p),
              );
              setPending(next);
              const outcome = await write("sub-positions", "settings-save", {
                subPositions: [...next],
              });
              if (!outcome.ok) setPending(null);
              else outcome.notify(subAt(next.map((p) => POSITION_NAMES[p])));
            }}
          />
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
        actions={
          <Button
            variant="secondary"
            disabled={isBusy("test-dm")}
            onClick={async () => {
              const outcome = await write("test-dm", "test-dm", {});
              if (outcome.ok) outcome.notify(TEST_DM_SENT);
            }}
          >
            {TEST_DM}
          </Button>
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
            outcome.notify(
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
          words: SUB_REQUEST_WORDS[value],
        }))}
        save={async (subRequests) => {
          const outcome = await write("sub-requests", "settings-save", {
            subRequests,
          });
          if (outcome.ok)
            outcome.notify(
              `Sub requests: ${SUB_REQUESTS[subRequests].toLowerCase()}.`,
            );
          return outcome.ok;
        }}
      />
      <SubPositionsSection held={prefs.subPositions} />
    </>
  );
}

/* Team opt-ins save independently. */

const DUTIES = Object.keys(DUTY_NAMES) as (keyof typeof DUTY_NAMES)[];

function DutiesSection({ data }: { data: PlayerMe }) {
  const { isBusy, write } = useWrite();
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const held = (teamId: string) =>
    data.dutyOptIns.find((row) => row.teamId === teamId)?.duties ?? [];
  if (!data.teams.length) return null;
  return (
    <section className="settings-duties">
      <h2>Duties</h2>
      {data.teams.map((team) => {
        const on = (duty: string) =>
          pending[`${team.id}:${duty}`] ?? held(team.id).includes(duty);
        const toggle = async (duty: keyof typeof DUTY_NAMES, next: boolean) => {
          const key = `${team.id}:${duty}`;
          setPending((was) => ({ ...was, [key]: next }));
          const outcome = await write(
            key,
            "duty-opt-in",
            { teamId: team.id, duty, on: next },
            { waitForRead: true },
          );
          if (outcome.ok) {
            const label = DUTY_NAMES[duty];
            outcome.notify(
              next ? `${label} on. ${DUTY_ON_WORDS}` : `${label} off.`,
            );
          }
          setPending(({ [key]: _gone, ...rest }) => rest);
        };
        return (
          <div className="settings-duty-team" key={team.id}>
            {data.teams.length > 1 && (
              <h3>
                <Crest
                  team={{ name: team.name, logoUrl: team.logo }}
                  size={22}
                  decorative
                />
                {team.name}
              </h3>
            )}
            <ul className="settings-list">
              {DUTIES.map((duty) => {
                const key = `${team.id}:${duty}`;
                const label = DUTY_NAMES[duty];
                return (
                  <SettingSwitch
                    key={key}
                    label={label}
                    checked={on(duty)}
                    disabled={isBusy(key)}
                    onChange={(enabled) => void toggle(duty, enabled)}
                  />
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function Body({ data }: { data: PlayerMe }) {
  return (
    <div className="settings player-columns">
      <div className="settings__col">
        <PositionsSection data={data} />
        <PhoneSection
          phone={data.phone ?? null}
          source={data.phoneSource ?? null}
        />
      </div>
      <div className="settings__col">
        <PreferenceSections data={data} />
      </div>
      <DutiesSection data={data} />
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
        <PlayerEmpty
          action={
            <Link
              to={playerPaths.profile}
              search={playerSearch(guild)}
              className="button button--primary"
            >
              Open my profile
            </Link>
          }
        >
          No profile yet.
        </PlayerEmpty>
      )}
    </PlayerApp>
  );
}

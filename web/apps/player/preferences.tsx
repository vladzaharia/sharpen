import { ChevronRight, CircleAlert, Hand } from "lucide-react";
import {
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ListRow, RowList } from "../../../packages/ui/src";
import { Reveal } from "../../../packages/ui/src/reveal";
import { Slab } from "../../../packages/ui/src/slab";
import { toast } from "../../../packages/ui/src/toast";
import {
  DUTY_NAMES,
  DUTY_ON_WORDS,
  NO_FIRST_CHOICE,
  PLAYER_KIND_NAMES,
  POSITION_NAMES,
  RANK_WORDS,
  REMINDER_LEVELS,
  SUB_REQUEST_WORDS,
  SUB_REQUESTS,
  subAt,
  TEST_DM,
  TEST_DM_SENT,
  testDmWait,
} from "../../../src/copy";
import {
  type PlayerKind,
  type Ranking,
  SKATER_POSITIONS,
  type SkaterPosition,
} from "../../../src/team/positions";
import { serverNowMs, useSessionClock } from "../../session-clock";
import { ACCOUNT_TITLE, AccountDoor } from "../../shell/account/context";
import { useSubWindow } from "../../shell/account/sub-window";
import { cutoffs } from "../../shell/account/words";
import { useSide } from "../../shell/area";
import { Button, Switch } from "../../ui";
import { rememberRun, runKey, storedRun } from "../run";
import type { PlayerMe, Read } from "./api";
import { PhoneNumber } from "./settings-phone";
import { useProfileWrite } from "./shared";

type Mine = Read<PlayerMe>;

/** What is saved, or what was pressed last until it is. Presses during a save are sent after it. */
function useKept<T>(saved: T, send: (next: T) => Promise<unknown>) {
  const [draft, setDraft] = useState<{ value: T }>();
  const next = useRef<{ value: T }>(undefined);
  const running = useRef(false);
  const change = async (value: T) => {
    next.current = { value };
    setDraft({ value });
    if (running.current) return;
    running.current = true;
    while (next.current) {
      const now: { value: T } = next.current;
      next.current = undefined;
      await send(now.value);
    }
    running.current = false;
    setDraft(undefined);
  };
  return [draft ? draft.value : saved, change] as const;
}

const SUB_AT = ["C", "W", "D", "G"] as const;

function SubRequests({ data }: { data: Mine }) {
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
      <h2>Sub requests</h2>
      <span className="sr-only" role="status">
        {said}
      </span>
      <Slab
        label="Sub requests"
        options={(
          Object.keys(SUB_REQUESTS) as (keyof typeof SUB_REQUESTS)[]
        ).map((value) => ({
          value,
          label: (
            <span
              data-tour={value === asks ? "player-sub-requests" : undefined}
            >
              {SUB_REQUESTS[value]}
            </span>
          ),
        }))}
        value={asks}
        onChange={(value) => void setAsks(value)}
      />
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
                    return toast("Turn sub requests off instead", "neutral");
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
    <RowList label="Available to sub" cells={{ lead: true, last: true }}>
      <ListRow
        name="Available to sub"
        lead={<Hand size={21} aria-hidden />}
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

function Reminders({ data }: { data: Mine }) {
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
      if (outcome.ok)
        say(
          `Reminders: ${REMINDER_LEVELS.find((row) => row.value === reminders)?.label.toLowerCase()}.`,
        );
    },
  );
  return (
    <>
      <div className="stride-settings__head">
        <h2>Discord reminders</h2>
        <Button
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
          {TEST_DM}
        </Button>
      </div>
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
      {wait > 0 && <p className="stride-settings__says">{testDmWait(wait)}</p>}
    </>
  );
}

/** The parts an address can lead to: the first one needs no scrolling. */
const SCROLLED = ["reminders", "duties", "positions", "phone", "more"];

const DUTIES = Object.keys(DUTY_NAMES) as (keyof typeof DUTY_NAMES)[];

function Duties({ data }: { data: Mine }) {
  const side = useSide();
  const [part, asked] = side.rest.split("/");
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
      <h2>Duties</h2>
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
            // Only here: elsewhere in the settings a new part would scroll to this one.
            if (part === "duties") side.replace(`settings/duties/${id}`);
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

const NONE: Ranking = { C: null, W: null, D: null };
type Play = { kind: PlayerKind | null; ranks: Ranking };

/** Older reads have only the ordered choices. Never add a position that was left out. */
function ranking(data: PlayerMe): Ranking | null {
  if (data.ranking !== undefined) return data.ranking;
  if (data.kind === "goalie" || !data.positions.length) return null;
  const choices: Ranking = { ...NONE };
  data.positions.forEach((position, i) => {
    choices[position] = i + 1;
  });
  return choices;
}

function Positions({ data }: { data: Mine }) {
  const { write } = useProfileWrite();
  const wrong = useId();
  const [said, say] = useState("");
  const [error, setError] = useState("");
  const saved = ranking(data);
  // A goalie's ranks stay here, so Skater brings them back.
  const [last, setLast] = useState<Ranking>(saved ?? NONE);
  const [kept, keep] = useKept<Play>(
    { kind: data.kind ?? null, ranks: saved ?? last },
    async ({ kind, ranks }) => {
      const outcome = await write(
        "positions",
        "settings-save",
        {
          positions:
            kind === "goalie" ? { kind } : { kind: "skater", ...ranks },
        },
        { waitForRead: true, inlineFailure: true },
      );
      if (outcome.ok) say("Positions saved");
      else setError(outcome.message);
    },
  );
  // Without a 1st choice nothing can be saved, so the choice waits here.
  const [open, setOpen] = useState<Play>();
  const shown = open ?? kept;
  // The order holds while choosing: a row never moves away from the finger.
  const [order] = useState(() =>
    [...SKATER_POSITIONS].sort((a, b) => (saved?.[a] ?? 9) - (saved?.[b] ?? 9)),
  );
  const change = (next: Play) => {
    say("");
    setLast(next.ranks);
    const first = SKATER_POSITIONS.some((p) => next.ranks[p] === 1);
    if (next.kind === "skater" && !first) {
      setOpen(next);
      setError(NO_FIRST_CHOICE);
      return;
    }
    setOpen(undefined);
    setError("");
    void keep(next);
  };
  const rank = (position: SkaterPosition, to: number | null) => {
    const ranks = { ...shown.ranks };
    const other = SKATER_POSITIONS.find((p) => to !== null && ranks[p] === to);
    if (other) ranks[other] = ranks[position];
    ranks[position] = to;
    change({ kind: "skater", ranks });
  };
  return (
    <>
      <h2>Positions</h2>
      <span className="sr-only" role="status">
        {said}
      </span>
      <Slab
        label="You play"
        options={(["skater", "goalie"] as const).map((value) => ({
          value,
          label: PLAYER_KIND_NAMES[value],
        }))}
        value={shown.kind}
        onChange={(kind) => change({ kind, ranks: shown.ranks })}
      />
      <Reveal when={shown.kind === "skater"} className="stride-settings__more">
        <ul className="stride-settings__ranks">
          {order.map((position) => (
            <li key={position}>
              <b aria-hidden>{POSITION_NAMES[position]}</b>
              <Slab
                label={POSITION_NAMES[position]}
                options={[
                  ...SKATER_POSITIONS.map((_, i) => ({
                    value: String(i + 1),
                    label: RANK_WORDS[i],
                  })),
                  { value: "no", label: "No" },
                ]}
                value={String(shown.ranks[position] ?? "no")}
                onChange={(to) =>
                  rank(position, to === "no" ? null : Number(to))
                }
              />
            </li>
          ))}
        </ul>
      </Reveal>
      {error && (
        <p
          className="field-error stride-settings__error"
          id={wrong}
          role="alert"
        >
          <CircleAlert size={16} aria-hidden />
          {error}
        </p>
      )}
    </>
  );
}

/** What captains, Discord and the bench know about me. Each choice is saved when it is pressed. */
export function Preferences({
  data,
  more,
  onUnsaved,
}: {
  data: Mine;
  more: ReactNode;
  onUnsaved: (unsaved: boolean) => void;
}) {
  const [asked] = useSide().rest.split("/");
  const box = useRef<HTMLDivElement>(null);
  const parts: [string, string, ReactNode][] = [];
  if (data.prefs)
    parts.push(
      ["subs", "Sub requests", <SubRequests key="subs" data={data} />],
      ["reminders", "Reminders", <Reminders key="reminders" data={data} />],
    );
  if (data.teams.length)
    parts.push(["duties", "Duties", <Duties key="duties" data={data} />]);
  parts.push(
    ["positions", "Positions", <Positions key="positions" data={data} />],
    [
      "phone",
      "Phone",
      <PhoneNumber key="phone" data={data} onUnsaved={onUnsaved} />,
    ],
    ["more", "More", more],
  );
  const part = (id: string) =>
    box.current?.querySelector<HTMLElement>(`[data-part="${id}"]`);
  useLayoutEffect(() => {
    // Only a part of the list: the address is anybody's words.
    const id = SCROLLED.find((name) => name === asked);
    if (id)
      box.current
        ?.querySelector(`[data-part="${id}"]`)
        ?.scrollIntoView({ block: "start" });
  }, [asked]);
  return (
    <div ref={box}>
      <nav className="stride-settings__index" aria-label="Settings">
        {parts.map(([id, name]) => (
          <Button
            key={id}
            onClick={() => {
              const calm = matchMedia("(prefers-reduced-motion: reduce)");
              const to = part(id);
              to?.focus({ preventScroll: true });
              to?.scrollIntoView({
                block: "start",
                behavior: calm.matches ? "auto" : "smooth",
              });
            }}
          >
            {name}
          </Button>
        ))}
      </nav>
      {parts.map(([id, name, content]) => (
        <section
          key={id}
          className="stride-settings__part"
          data-part={id}
          aria-label={name}
          tabIndex={-1}
        >
          {content}
        </section>
      ))}
    </div>
  );
}

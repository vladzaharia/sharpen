import { Temporal } from "@js-temporal/polyfill";
import { CircleAlert } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { dayOfDate } from "../../src/core/game-clock";
import { LOCKER_ROOM_MAX, OPPONENT_MAX, RINK_MAX } from "../../src/team/limits";
import { DEFAULT_TIMEZONE } from "../../src/zones";
import { Crest, clubCrest } from "../brand";
import { Button, Field, Form, Notice, SelectField } from "../ui";
import { foldChoices, wall, zoneLabel } from "./format";
import { Segmented } from "./segmented";

/** The add and edit forms of a game, shared by the dashboard and Game Day; each caller owns the container, the write and the toast. */

export type ScheduleError = (Error & { field?: string }) | null;
export const pickOf = (error: ScheduleError) =>
  /Pick (\S+) or (\S+?)\./.exec(error?.message ?? "");

export type GameFormTeam = {
  id: string;
  name: string;
  logo: string | null;
  color?: string;
};

const KINDS = [
  { value: "scrimmage", label: "Scrimmage" },
  { value: "practice", label: "Practice" },
  { value: "game", label: "Game" },
];

function TeamName({ team }: { team: GameFormTeam }) {
  return (
    <span className="logo-name">
      <Crest team={clubCrest(team)} size={22} decorative />
      {team.name}
    </span>
  );
}

function GameType({
  kind,
  onChange,
}: {
  kind: string;
  onChange: (kind: string) => void;
}) {
  return (
    <Segmented label="Game type" hideLabel fill>
      {KINDS.map((item) => (
        <Button
          key={item.value}
          aria-pressed={kind === item.value}
          onClick={() => onChange(item.value)}
        >
          {item.label}
        </Button>
      ))}
    </Segmented>
  );
}

/** A time-zone choice belongs to one local start. Keep it through a second
 * validation (for example, a nearby league game), never a different start. */
function useSchedule(
  error: ScheduleError,
  initial?: { date: string; time: string },
) {
  const [date, setDate] = useState(initial?.date ?? "");
  const [time, setTime] = useState(initial?.time ?? "");
  const [pick, setPick] = useState("");
  const [submitted, setSubmitted] = useState<{
    date: string;
    time: string;
    team?: string;
  }>();
  const same = submitted?.date === date && submitted.time === time;
  const problem =
    error && (error.field === "time" || error.field === "pick") ? error : null;
  return {
    date,
    time,
    pick,
    setPick,
    setDate: (next: string) => {
      setDate(next);
      setPick("");
    },
    setTime: (next: string) => {
      setTime(next);
      setPick("");
    },
    submit(team?: string) {
      setSubmitted({ date, time, team });
      return pick ? { pick } : {};
    },
    problem: same ? problem : null,
    refusal: problem ? null : error,
    nearby: same && error?.field === "force" ? submitted.team : null,
  };
}

function StartFields({
  schedule,
  timeZone,
}: {
  schedule: ReturnType<typeof useSchedule>;
  timeZone: string;
}) {
  const { date, time, pick, setPick, problem } = schedule;
  const when = useRef<HTMLInputElement>(null);
  const fold = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!problem) return;
    const field =
      fold.current?.querySelector<HTMLButtonElement>('[role="combobox"]') ??
      when.current;
    field?.focus();
  }, [problem]);
  const names = pickOf(problem);
  const choices = names && foldChoices(time, [names[1] ?? "", names[2] ?? ""]);
  return (
    <>
      <Field label="Date">
        <input
          name="date"
          type="date"
          required
          value={date}
          onChange={(event) => schedule.setDate(event.target.value)}
        />
      </Field>
      <Field
        label="Time"
        suffix={zoneLabel(timeZone)}
        error={pick && problem?.field === "pick" ? null : problem?.message}
      >
        <input
          ref={when}
          name="time"
          type="time"
          required
          value={time}
          onChange={(event) => schedule.setTime(event.target.value)}
        />
      </Field>
      {problem?.field === "pick" && choices && (
        <div className="field--wide" ref={fold}>
          <SelectField
            label="Time zone"
            required
            value={pick}
            onValueChange={setPick}
            options={choices}
            renderValue={(value) => (
              <span>
                {value
                  ? choices.find((choice) => choice.value === value)?.label
                  : "Choose"}
              </span>
            )}
          />
        </div>
      )}
    </>
  );
}

const text = (form: FormData, name: string) =>
  String(form.get(name) ?? "").trim();

type Bound = {
  value?: string;
  onChange?: (event: { target: { value: string } }) => void;
};

/** When and where a game is played, in the order adding and editing both show. */
function GameFields({
  schedule,
  timeZone,
  bound = () => ({}),
  dress,
  opponent,
  length,
}: {
  schedule: ReturnType<typeof useSchedule>;
  timeZone: string;
  /** What a field holds and how it changes, where the form keeps it. */
  bound?: (key: "rink" | "lockerRoom" | "dressMinutes" | "minutes") => Bound;
  dress: boolean;
  opponent: ReactNode;
  length: boolean;
}) {
  return (
    <div className="form-grid form-grid--two form-grid--top">
      <StartFields schedule={schedule} timeZone={timeZone} />
      <Field label="Rink">
        <input name="rink" maxLength={RINK_MAX} {...bound("rink")} />
      </Field>
      <Field label="Locker room">
        <input
          name="lockerRoom"
          maxLength={LOCKER_ROOM_MAX}
          {...bound("lockerRoom")}
        />
      </Field>
      {dress && (
        <Field label="Dressed before start (min)" className="field--wide">
          <input
            type="number"
            inputMode="numeric"
            min="0"
            max="180"
            name="dressMinutes"
            {...bound("dressMinutes")}
          />
        </Field>
      )}
      {opponent}
      {length && (
        <Field label="Length" suffix="min">
          <input
            name="minutes"
            type="number"
            inputMode="numeric"
            min={15}
            max={240}
            placeholder="75"
            {...bound("minutes")}
          />
        </Field>
      )}
    </div>
  );
}

export function AddGameForm({
  id,
  teams,
  chooseTeam,
  initialTeam,
  initialDate,
  timeZone,
  error,
  pending,
  onSubmit,
}: {
  id: string;
  teams: GameFormTeam[];
  /** Show the Team select; a Captain of one team has nothing to choose. */
  chooseTeam: boolean;
  initialTeam: string;
  initialDate?: string;
  timeZone: string;
  error: ScheduleError;
  pending: boolean;
  /** The fields of a `game-add`; `force` is set when the person chose Add anyway. */
  onSubmit: (fields: Record<string, unknown>) => void;
}) {
  const [team, setTeam] = useState(initialTeam);
  const [kind, setKind] = useState("game");
  const [opponentTeam, setOpponentTeam] = useState("");
  const [opponent, setOpponent] = useState("");
  const schedule = useSchedule(error, { date: initialDate ?? "", time: "" });
  const force = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (schedule.nearby === team)
      force.current?.scrollIntoView({ block: "center" });
  }, [schedule.nearby, team]);
  const others = teams.filter((item) => item.id !== team);
  const submit = (form: FormData, force = false) => {
    const minutes = text(form, "minutes");
    const locker = text(form, "lockerRoom");
    const dress = text(form, "dressMinutes");
    onSubmit({
      teamId: team,
      kind,
      date: text(form, "date"),
      time: text(form, "time"),
      ...schedule.submit(team),
      ...(minutes ? { minutes: Number(minutes) } : {}),
      ...(kind === "practice"
        ? {}
        : opponentTeam
          ? { opponentTeamId: opponentTeam }
          : { opponent: text(form, "opponent") }),
      rink: text(form, "rink"),
      ...(locker ? { lockerRoom: locker } : {}),
      ...(dress ? { dressMinutes: Number(dress) } : {}),
      ...(force ? { force: true } : {}),
    });
  };
  return (
    <Form
      id={id}
      className="stack game-form"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        submit(new FormData(event.currentTarget));
      }}
    >
      {schedule.refusal && schedule.refusal.field !== "force" && (
        <Notice tone="error">{schedule.refusal.message}</Notice>
      )}
      {chooseTeam && (
        <SelectField
          label="Team"
          required
          value={team}
          onValueChange={(next) => {
            setTeam(next);
            if (next === opponentTeam) setOpponentTeam("");
          }}
          options={teams.map((item) => ({
            value: item.id,
            label: item.name,
            content: <TeamName team={item} />,
          }))}
          renderValue={(value) => {
            const picked = teams.find((item) => item.id === value);
            return picked ? <TeamName team={picked} /> : <span>Team</span>;
          }}
        />
      )}
      <GameType kind={kind} onChange={setKind} />
      <GameFields
        schedule={schedule}
        timeZone={timeZone}
        dress
        length
        opponent={
          kind !== "practice" && (
            <>
              {others.length > 0 && (
                <SelectField
                  label="Opponent"
                  value={opponentTeam}
                  onValueChange={setOpponentTeam}
                  empty="Other team"
                  options={others.map((item) => ({
                    value: item.id,
                    label: item.name,
                    content: <TeamName team={item} />,
                  }))}
                  renderValue={(value) => {
                    const picked = others.find((item) => item.id === value);
                    return picked ? (
                      <TeamName team={picked} />
                    ) : (
                      <span>Other team</span>
                    );
                  }}
                />
              )}
              {!opponentTeam && (
                <Field label="Team name">
                  <input
                    name="opponent"
                    required
                    maxLength={OPPONENT_MAX}
                    value={opponent}
                    onChange={(event) => setOpponent(event.target.value)}
                  />
                </Field>
              )}
            </>
          )
        }
      />
      {schedule.nearby === team && (
        <Notice tone="warning">
          <span>{schedule.refusal?.message}</span>
          <Button
            ref={force}
            disabled={pending}
            onClick={(event) => {
              // An implicit Enter in a field must never confirm a duplicate.
              const form = event.currentTarget.form;
              if (!form) return;
              if (!form.checkValidity()) {
                form.querySelector<HTMLElement>(":invalid")?.focus();
                return;
              }
              submit(new FormData(form), true);
            }}
          >
            Add anyway
          </Button>
        </Notice>
      )}
    </Form>
  );
}

/** A game as the edit form shows it, whichever page read it. */
export type EditableGame = {
  kind: string;
  source: string;
  date: string;
  time: string;
  rink: string;
  lockerRoom: string;
  dressMinutes?: number | null;
  opponent: string;
  /** The opponent is a server team: its name is not edited here. */
  opponentIsTeam: boolean;
  minutes: number;
};

const draftOf = (game: EditableGame) => ({
  kind: game.kind,
  date: game.date,
  time: game.time,
  rink: game.rink,
  lockerRoom: game.lockerRoom,
  opponent: game.opponent,
  minutes: String(game.minutes),
  dressMinutes: game.dressMinutes == null ? "" : String(game.dressMinutes),
});
type Draft = ReturnType<typeof draftOf>;

const minutesWords = (value: string) => `${value} min`;
/** The order and the words of what the two sides are compared by. */
const COMPARED: [keyof Draft, string, ((value: string) => string)?][] = [
  [
    "kind",
    "Game type",
    (value) => KINDS.find((item) => item.value === value)?.label ?? value,
  ],
  ["opponent", "Opponent"],
  [
    "date",
    "Date",
    (value) => dayOfDate(value, Temporal.Now.plainDateISO(DEFAULT_TIMEZONE)),
  ],
  ["time", "Time", wall],
  ["rink", "Rink"],
  ["lockerRoom", "Locker room"],
  ["minutes", "Length", minutesWords],
  ["dressMinutes", "Dressed before start", minutesWords],
];
const differs = (one: Draft, other: Draft) =>
  COMPARED.some(([key]) => one[key] !== other[key]);

/** Somebody saved first: theirs beside yours, and nothing is sent until one is chosen. */
function Changed({
  name,
  base,
  saved,
  mine,
  onUse,
  onKeep,
}: {
  name: string;
  base: Draft;
  saved: Draft;
  mine: Draft;
  onUse: () => void;
  onKeep: () => void;
}) {
  const block = useRef<HTMLDivElement>(null);
  useEffect(() => block.current?.scrollIntoView({ block: "nearest" }), []);
  return (
    <div className="game-form__stale" role="alert" ref={block}>
      <p>
        <CircleAlert aria-hidden size={20} />
        <strong>{name} changed while you were editing</strong>
      </p>
      <table>
        <thead>
          <tr>
            <td />
            <th scope="col">Saved</th>
            <th scope="col">Yours</th>
          </tr>
        </thead>
        <tbody>
          {COMPARED.filter(
            ([key]) => saved[key] !== base[key] || mine[key] !== base[key],
          ).map(([key, label, words]) => {
            const say = (value: string) =>
              value ? (words?.(value) ?? value) : "None";
            return (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td data-changed={saved[key] !== base[key] || undefined}>
                  {say(saved[key])}
                </td>
                <td>
                  {mine[key] === base[key] ? (
                    <small>Not edited</small>
                  ) : (
                    say(mine[key])
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="game-form__stale-do">
        <Button onClick={onUse}>Use saved</Button>
        <Button onClick={onKeep}>Keep mine</Button>
      </div>
    </div>
  );
}

export function EditGameForm({
  id,
  game: initial,
  timeZone,
  error,
  pending,
  onSubmit,
  onMoved,
  compare,
}: {
  id: string;
  /** Whether what is typed now moves the game. */
  onMoved?: (moved: boolean) => void;
  game: EditableGame;
  timeZone: string;
  error: ScheduleError;
  pending: boolean;
  /** Only the fields that changed, or null when nothing did. */
  onSubmit: (fields: Record<string, unknown> | null) => void;
  /** Shows a save made elsewhere beside what is typed, before anything is sent. */
  compare?: {
    name: string;
    reread: () => Promise<EditableGame | undefined>;
    onStale: (stale: boolean) => void;
  };
}) {
  // Only send changes against the snapshot used to populate this form.
  // A background refresh must never turn untouched fields into edits.
  const [game, setGame] = useState(initial);
  const [typed, setTyped] = useState(() => draftOf(initial));
  const schedule = useSchedule(error, game);
  const manual = game.source === "manual";
  const { kind } = typed;
  const type = (key: keyof Draft) => (value: string) =>
    setTyped((now) => ({ ...now, [key]: value }));
  const field = (key: keyof Draft) => ({
    value: typed[key],
    onChange: (event: { target: { value: string } }) =>
      type(key)(event.target.value),
  });
  const base = draftOf(game);
  const saved = draftOf(initial);
  const mine = { ...typed, date: schedule.date, time: schedule.time };
  const stale = Boolean(compare) && !pending && differs(saved, base);
  const chosen = useRef(false);
  const checking = useRef(false);
  const tell = compare?.onStale;
  const moved = mine.date !== game.date || mine.time !== game.time;
  useEffect(() => onMoved?.(moved), [moved, onMoved]);
  useEffect(() => {
    tell?.(stale);
    if (stale || !chosen.current) return;
    chosen.current = false;
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLButtonElement>(`button[form="${id}"]`)
        ?.focus({ preventScroll: true }),
    );
  }, [stale, tell, id]);
  /** The saved game is the new base; `keep` leaves what the person typed. */
  const settle = (keep: boolean) => {
    const next = { ...saved };
    if (keep)
      for (const [key] of COMPARED)
        if (mine[key] !== base[key]) next[key] = mine[key];
    chosen.current = true;
    setGame(initial);
    setTyped(next);
    schedule.setDate(next.date);
    schedule.setTime(next.time);
  };
  const submit = async (form: FormData) => {
    if (stale || checking.current) return;
    const patch: Record<string, unknown> = {};
    if (text(form, "date") !== game.date) patch.date = text(form, "date");
    if (text(form, "time") !== game.time) patch.time = text(form, "time");
    if (text(form, "rink") !== game.rink) patch.rink = text(form, "rink");
    if (text(form, "lockerRoom") !== game.lockerRoom)
      patch.lockerRoom = text(form, "lockerRoom");
    if (form.has("dressMinutes")) {
      const value = text(form, "dressMinutes");
      const minutes = value ? Number(value) : null;
      if (minutes !== game.dressMinutes) patch.dressMinutes = minutes;
    }
    if (form.has("opponent") && text(form, "opponent") !== game.opponent)
      patch.opponent = text(form, "opponent");
    if (text(form, "minutes") && Number(text(form, "minutes")) !== game.minutes)
      patch.minutes = Number(text(form, "minutes"));
    if (kind !== game.kind) patch.kind = kind;
    if (Object.keys(patch).length === 0) {
      onSubmit(null);
      return;
    }
    if (compare) {
      checking.current = true;
      const now = await compare.reread();
      checking.current = false;
      if (now && differs(draftOf(now), base)) return;
    }
    onSubmit({
      ...patch,
      ...schedule.submit(),
    });
  };
  return (
    <Form
      id={id}
      className="stack game-form"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        void submit(new FormData(event.currentTarget));
      }}
    >
      {compare && stale && (
        <Changed
          name={compare.name}
          base={base}
          saved={saved}
          mine={mine}
          onUse={() => settle(false)}
          onKeep={() => settle(true)}
        />
      )}
      {schedule.refusal && (
        <Notice tone="error">{schedule.refusal.message}</Notice>
      )}
      {manual && <GameType kind={kind} onChange={type("kind")} />}
      <GameFields
        schedule={schedule}
        timeZone={timeZone}
        bound={field}
        dress={game.dressMinutes !== undefined}
        length={manual}
        opponent={
          !game.opponentIsTeam &&
          kind !== "practice" && (
            <Field label="Opponent">
              <input
                name="opponent"
                maxLength={OPPONENT_MAX}
                {...field("opponent")}
              />
            </Field>
          )
        }
      />
    </Form>
  );
}

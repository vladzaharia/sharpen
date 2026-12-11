import { useState } from "react";
import { LOCKER_ROOM_MAX, OPPONENT_MAX, RINK_MAX } from "../../src/team/limits";
import { TeamLogo } from "../teams";
import { Button, Field, Form, Notice, SelectField } from "../ui";
import { foldChoices, zoneLabel } from "./format";
import { Segmented } from "./segmented";

/** The add and edit forms of a game, shared by the dashboard and Game Day; each caller owns the container, the write and the toast. */

export type ScheduleError = (Error & { field?: string }) | null;
export const pickOf = (error: ScheduleError) =>
  /Pick (\S+) or (\S+?)\./.exec(error?.message ?? "");

export type GameFormTeam = { id: string; name: string; logo: string | null };

const KINDS = [
  { value: "scrimmage", label: "Scrimmage" },
  { value: "practice", label: "Practice" },
  { value: "game", label: "Game" },
];

function TeamName({ team }: { team: GameFormTeam }) {
  return (
    <span className="logo-name">
      <TeamLogo src={team.logo ?? undefined} size={20} />
      {team.name}
    </span>
  );
}

/** What the server says about a time that is ambiguous, near a league game or otherwise refused. */
export function ScheduleErrors({
  error,
  pick,
  setPick,
  pending,
  onForce,
  time,
}: {
  time: string;
  error: ScheduleError;
  pick: string;
  setPick: (value: string) => void;
  pending: boolean;
  /** Only a form that adds a game can add it anyway. */
  onForce?: () => void;
}) {
  const names = pickOf(error);
  const choices = foldChoices(time, [names?.[1] ?? "", names?.[2] ?? ""]);
  return (
    <>
      {error?.field === "pick" && names && (
        <SelectField
          label="Time zone"
          required
          value={pick}
          onValueChange={setPick}
          options={choices}
          renderValue={(value) => (
            <span>
              {choices.find((choice) => choice.value === value)?.label ?? ""}
            </span>
          )}
        />
      )}
      {error?.field === "force" && onForce && (
        <Notice tone="warning">
          <span>{error.message}</span>
          <Button disabled={pending} onClick={onForce}>
            Add anyway
          </Button>
        </Notice>
      )}
      {error &&
        !(error.field === "force" && onForce) &&
        !["time", "pick"].includes(error.field ?? "") && (
          <Notice tone="error">{error.message}</Notice>
        )}
    </>
  );
}

const text = (form: FormData, name: string) =>
  String(form.get(name) ?? "").trim();

export function AddGameForm({
  id,
  teams,
  chooseTeam,
  initialTeam,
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
  timeZone: string;
  error: ScheduleError;
  pending: boolean;
  /** The fields of a `game-add`; `force` is set when the person chose Add anyway. */
  onSubmit: (fields: Record<string, unknown>) => void;
}) {
  const [team, setTeam] = useState(initialTeam);
  const [kind, setKind] = useState("scrimmage");
  const [opponentTeam, setOpponentTeam] = useState("");
  const [pick, setPick] = useState("");
  const [time, setTime] = useState("");
  const abbreviations = pickOf(error);
  const others = teams.filter((item) => item.id !== team);
  const submit = (form: FormData, force = false) => {
    const minutes = text(form, "minutes");
    onSubmit({
      teamId: team,
      kind,
      date: text(form, "date"),
      time: text(form, "time"),
      ...(pick && abbreviations ? { pick } : {}),
      ...(minutes ? { minutes: Number(minutes) } : {}),
      ...(kind === "practice"
        ? {}
        : opponentTeam
          ? { opponentTeamId: opponentTeam }
          : { opponent: text(form, "opponent") }),
      rink: text(form, "rink"),
      ...(force ? { force: true } : {}),
    });
  };
  return (
    <Form
      id={id}
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        submit(new FormData(event.currentTarget));
      }}
    >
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
      <Segmented label="Game type" hideLabel>
        {KINDS.map((item) => (
          <Button
            key={item.value}
            aria-pressed={kind === item.value}
            onClick={() => setKind(item.value)}
          >
            {item.label}
          </Button>
        ))}
      </Segmented>
      {kind !== "practice" && (
        <div className="form-grid form-grid--two form-grid--top">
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
              <input name="opponent" required maxLength={OPPONENT_MAX} />
            </Field>
          )}
        </div>
      )}
      <div className="form-grid form-grid--two form-grid--top">
        <Field label="Date">
          <input name="date" type="date" required />
        </Field>
        <Field
          label="Time"
          suffix={zoneLabel(timeZone)}
          error={
            error?.field === "time" || error?.field === "pick"
              ? error.message
              : null
          }
        >
          <input
            name="time"
            type="time"
            required
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </Field>
        <Field label="Length" suffix="min">
          <input
            name="minutes"
            type="number"
            inputMode="numeric"
            min={15}
            max={240}
            placeholder="75"
          />
        </Field>
        <Field label="Rink">
          <input name="rink" maxLength={RINK_MAX} />
        </Field>
      </div>
      <ScheduleErrors
        error={error}
        time={time}
        pick={pick}
        setPick={setPick}
        pending={pending}
        onForce={() => {
          const form = document.getElementById(id) as HTMLFormElement | null;
          if (form) submit(new FormData(form), true);
        }}
      />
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
  opponent: string;
  /** The opponent is a server team: its name is not edited here. */
  opponentIsTeam: boolean;
  minutes: number;
};

export function EditGameForm({
  id,
  game,
  timeZone,
  error,
  pending,
  onSubmit,
}: {
  id: string;
  game: EditableGame;
  timeZone: string;
  error: ScheduleError;
  pending: boolean;
  /** Only the fields that changed, or null when nothing did. */
  onSubmit: (fields: Record<string, unknown> | null) => void;
}) {
  const [kind, setKind] = useState(game.kind);
  const [pick, setPick] = useState("");
  const [time, setTime] = useState(game.time);
  const manual = game.source === "manual";
  const submit = (form: FormData, force = false) => {
    const patch: Record<string, unknown> = {};
    if (text(form, "date") !== game.date) patch.date = text(form, "date");
    if (text(form, "time") !== game.time) patch.time = text(form, "time");
    if (text(form, "rink") !== game.rink) patch.rink = text(form, "rink");
    if (text(form, "lockerRoom") !== game.lockerRoom)
      patch.lockerRoom = text(form, "lockerRoom");
    if (form.has("opponent") && text(form, "opponent") !== game.opponent)
      patch.opponent = text(form, "opponent");
    if (text(form, "minutes") && Number(text(form, "minutes")) !== game.minutes)
      patch.minutes = Number(text(form, "minutes"));
    if (kind !== game.kind) patch.kind = kind;
    if (Object.keys(patch).length === 0) {
      onSubmit(null);
      return;
    }
    onSubmit({
      ...patch,
      ...(pick && pickOf(error) ? { pick } : {}),
      ...(force ? { force: true } : {}),
    });
  };
  return (
    <Form
      id={id}
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        submit(new FormData(event.currentTarget));
      }}
    >
      {manual && (
        <Segmented label="Game type" hideLabel>
          {KINDS.map((item) => (
            <Button
              key={item.value}
              aria-pressed={kind === item.value}
              onClick={() => setKind(item.value)}
            >
              {item.label}
            </Button>
          ))}
        </Segmented>
      )}
      <div className="form-grid form-grid--two form-grid--top">
        <Field label="Date">
          <input name="date" type="date" required defaultValue={game.date} />
        </Field>
        <Field
          label="Time"
          suffix={zoneLabel(timeZone, game.date)}
          error={error?.field === "time" ? error.message : null}
        >
          <input
            name="time"
            type="time"
            required
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </Field>
        <Field label="Rink">
          <input name="rink" maxLength={RINK_MAX} defaultValue={game.rink} />
        </Field>
        <Field label="Locker room">
          <input
            name="lockerRoom"
            maxLength={LOCKER_ROOM_MAX}
            defaultValue={game.lockerRoom}
          />
        </Field>
        {!game.opponentIsTeam && kind !== "practice" && (
          <Field label="Opponent">
            <input
              name="opponent"
              maxLength={OPPONENT_MAX}
              defaultValue={game.opponent}
            />
          </Field>
        )}
        {manual && (
          <Field label="Length" suffix="min">
            <input
              name="minutes"
              type="number"
              inputMode="numeric"
              min={15}
              max={240}
              defaultValue={game.minutes}
            />
          </Field>
        )}
      </div>
      <ScheduleErrors
        error={error}
        time={time}
        pick={pick}
        setPick={setPick}
        pending={pending}
      />
    </Form>
  );
}

import { useId, useState } from "react";
import {
  Failure,
  Form,
  Pending,
  TextField,
  toast,
} from "../../../packages/ui/src";
import { OPPONENT_FALLBACK } from "../../../src/copy";
import {
  LOCKER_ROOM_MAX,
  OPPONENT_MAX,
  RINK_MAX,
} from "../../../src/team/limits";
import { useRinkDay } from "../../session-clock";
import { Task } from "../../shell/side";
import { dayLabel, fieldZone, GAME_KINDS } from "../../team/format";
import { CancelIt } from "./change-event";
import { type CalendarRead, readFailure } from "./data";
import { editFields, type GameDraft, twiceOf } from "./entry-model";
import {
  EntrySheet,
  FoldSlab,
  KindSlab,
  MinutesField,
  Pair,
} from "./entry-parts";
import { safeDate } from "./event-form";
import {
  GAME_TELLS,
  otherRink,
  SaveTells,
  useGameOp,
  useListSend,
  useOneGame,
} from "./game-actions";
import { gameTitle } from "./gameday";
import type { Game } from "./ops";
import { RinkField } from "./rink-field";

const draftOf = (game: Game): GameDraft => ({
  kind: String(game.kind),
  date: game.date,
  time: String(game.time),
  pick: "",
  rink: String(game.rink ?? ""),
  lockerRoom: String(game.lockerRoom ?? ""),
  ...(game.dressMinutes !== undefined && {
    dressMinutes: String(game.dressMinutes ?? ""),
  }),
  opponent: game.opponent ? String(game.opponent) : "",
  minutes: String(game.minutes),
});

function GameForm({
  game,
  guild,
  onSaved,
  onClose,
}: {
  game: Game;
  guild: string;
  onSaved: (day: string) => void;
  onClose: () => void;
}) {
  const id = useId();
  const op = useGameOp(useListSend(guild));
  // Changes count against the game this form opened with, never a later read.
  const [before] = useState(() => draftOf(game));
  const [now, setNow] = useState(before);
  const set =
    (field: keyof GameDraft) => (event: { target: { value: string } }) => {
      const start = field === "date" || field === "time";
      if (start) op.reset();
      setNow({
        ...now,
        [field]: event.target.value,
        ...(start && { pick: "" }),
      });
    };
  const zone = game.timeZone;
  const own = game.source === "manual";
  const moved = now.date !== before.date || now.time !== before.time;
  const today = useRinkDay(zone, game.serverClock);
  const twice = moved ? twiceOf(now.date, now.time, zone, today) : null;
  const field = (op.error as { field?: string } | null)?.field;
  const atTime = field === "time" || field === "pick";
  return (
    <EntrySheet
      title={now.kind === "practice" ? "Edit practice" : "Edit game"}
      unsaved={JSON.stringify(now) !== JSON.stringify(before)}
      form={id}
      action="Save"
      refusal={atTime ? null : op.error?.message}
      error={op.error}
      busy={op.pending}
      onClose={onClose}
    >
      <Form
        id={id}
        className="rally-entry__form"
        onSubmit={(event) => {
          event.preventDefault();
          const fields = editFields(before, now);
          if (!fields) return onClose();
          void op.run(
            { action: "game-edit", gameId: game.id, ...fields },
            () => {
              const told =
                (moved || otherRink(before.rink, now.rink)) &&
                game.status === "scheduled" &&
                game.startsAt * 1000 > Date.now() &&
                game.answers?.some(({ status }) => status !== "out");
              toast(
                `${now.kind === "practice" ? "Practice" : "Game"} saved.${told ? " Players told." : ""}`,
              );
              onClose();
              if (now.date !== before.date) onSaved(now.date);
            },
          );
        }}
      >
        {own && (
          <KindSlab
            label="Type"
            options={GAME_KINDS}
            value={now.kind}
            onChange={(kind) => setNow({ ...now, kind })}
          />
        )}
        {!game.opponentTeamId && now.kind !== "practice" && (
          <TextField
            label="Opponent"
            maxLength={OPPONENT_MAX}
            autoComplete="off"
            value={now.opponent}
            onChange={set("opponent")}
          />
        )}
        <Pair>
          <TextField
            label="Date"
            type="date"
            required
            value={now.date}
            onChange={set("date")}
          />
          <TextField
            label="Time"
            suffix={fieldZone(zone, safeDate(now.date))}
            type="time"
            required
            error={atTime ? op.error?.message : null}
            value={now.time}
            onChange={set("time")}
          />
        </Pair>
        {twice && (
          <FoldSlab
            twice={twice}
            value={now.pick}
            onChange={(pick) => setNow({ ...now, pick })}
          />
        )}
        <RinkField
          label="Rink"
          guild={guild}
          max={RINK_MAX}
          value={now.rink}
          onValue={(rink) => setNow({ ...now, rink })}
        />
        <Pair>
          <TextField
            label="Locker room"
            maxLength={LOCKER_ROOM_MAX}
            autoComplete="off"
            value={now.lockerRoom}
            onChange={set("lockerRoom")}
          />
          {own && (
            <MinutesField
              label="Length"
              min={15}
              max={240}
              value={now.minutes}
              onChange={set("minutes")}
            />
          )}
          {now.dressMinutes !== undefined && (
            <MinutesField
              label="Dressed before"
              min={0}
              max={180}
              value={now.dressMinutes}
              onChange={set("dressMinutes")}
            />
          )}
        </Pair>
        <SaveTells
          game={game}
          moved={moved || otherRink(before.rink, now.rink)}
          dated={now.date !== before.date}
        />
      </Form>
    </EntrySheet>
  );
}

/** A game or practice of the calendar, read afresh before it is changed. */
export function ChangeGame({
  guild,
  team,
  id,
  onSaved,
  onClose,
}: {
  guild: string;
  team: string;
  id: string;
  onSaved: (day: string) => void;
  onClose: () => void;
}) {
  const read = useOneGame(guild, team, id);
  if (read.data && !read.error)
    return (
      <GameForm
        game={read.data}
        guild={guild}
        onSaved={onSaved}
        onClose={onClose}
      />
    );
  return (
    <Task title="Edit game" onClose={onClose} className="rally-entry">
      {read.error ? (
        <Failure
          error={readFailure(
            read.error,
            navigator.onLine,
            "Couldn’t load the game",
          )}
          retry={() => void read.refetch()}
        />
      ) : (
        <Pending />
      )}
    </Task>
  );
}

export function CancelGame({
  game,
  team,
  guild,
  zone,
  onClose,
}: {
  game: CalendarRead["games"][number];
  team: string;
  guild: string;
  zone: string;
  onClose: () => void;
}) {
  const op = useGameOp(useListSend(guild));
  return (
    <CancelIt
      what={game.kind === "practice" ? "practice" : "game"}
      name={
        game.kind === "practice"
          ? `${team} practice`
          : gameTitle({ team: { name: team }, opponent: game.opponent })
      }
      said={game.standing?.in}
      told={`${GAME_TELLS}.`}
      busy={op.pending}
      error={op.error}
      onClose={onClose}
      onConfirm={() =>
        void op.run({ action: "game-cancel", gameId: game.id }, () => {
          onClose();
          toast(
            `${game.kind === "practice" ? "Practice" : `vs ${game.opponent || OPPONENT_FALLBACK}`}, ${dayLabel(game.startsAt, Date.now() / 1000, game.timeZone || zone)} cancelled${game.standing?.in ? ". Players told." : ""}`,
          );
        })
      }
    />
  );
}

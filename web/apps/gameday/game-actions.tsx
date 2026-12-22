import { Temporal } from "@js-temporal/polyfill";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Users } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { DayBlock } from "../../brand";
import { ApiError, get, post, workspaceKey } from "../../client";
import { clock, dayLabel, plural } from "../../team/format";
import {
  AddGameForm,
  EditGameForm,
  type ScheduleError,
} from "../../team/game-form";
import {
  Button,
  ConfirmDialog,
  Failure,
  Pending,
  Sheet,
  toast,
} from "../../ui";
import { useCurrentPage } from "../../use-current-page";
import { scopedSearch } from "../../workspace";
import { RulebookLink } from "../rulebook-link";
import { gameKey, retryRead, todayKey, todayQuery } from "./data";
import { gameTitle } from "./gameday";
import { nudgeSent, nudgeWords } from "./nudge-words";
import { type Game, type GamePayload, sendFresh, type Today } from "./ops";
import type { GameStep } from "./steps";

export { todayKey };

const calledOff = (game: { status: string }) =>
  game.status === "cancelled" || game.status === "postponed";

/** One Game Day op sent in order behind what is queued; a refusal comes back to the form that sent it. */
function useGameOp(
  send: (payload: GamePayload) => Promise<unknown>,
  onDone?: (result: unknown) => void,
) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const run = async (payload: GamePayload, then: (result: unknown) => void) => {
    setPending(true);
    setError(null);
    try {
      const result = await send(payload);
      then(result);
      onDone?.(result);
    } catch (failure) {
      setError(failure as Error);
    } finally {
      setPending(false);
    }
  };
  return { pending, error, run, reset: () => setError(null) };
}

/** The ids a nudge reaches, without the person sending it. */
export const nudgeTargets = (game: Game) =>
  game.nudgeable.filter((id) => id !== game.viewer?.personId);

/** Add game, as a sheet: a Captain or Alternate adds a game for a team they lead. */
export function AddGameSheet({
  guild,
  teamId,
  initialDate,
  onSaved,
  onClose,
  stay = false,
}: {
  guild: string;
  /** The team the form starts on. */
  teamId?: string;
  initialDate?: string;
  onSaved?: (day: string, team: string) => void;
  onClose: () => void;
  /** Stay on the page that opened the form instead of opening the new game. */
  stay?: boolean;
}) {
  const navigate = useNavigate();
  const isCurrent = useCurrentPage();
  const search = useSearch({ strict: false });
  const client = useQueryClient();
  const list = useQuery({
    ...todayQuery(guild),
    staleTime: 30_000,
  });
  // The form belongs to whoever it opened for.
  const owner = useRef("");
  owner.current ||= list.data?.viewer?.discordId ?? "";
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const write = useMutation({
    // Keep the originating visit even if the mutation options change mid-save.
    onMutate: () => isCurrent,
    mutationFn: (fields: Record<string, unknown>) => {
      const payload = { action: "game-add", ...fields };
      const serialized = JSON.stringify(payload);
      // A retry of the same form is the same op, so a lost answer never adds a second game.
      if (attempt.current?.payload !== serialized)
        attempt.current = { payload: serialized, id: crypto.randomUUID() };
      const opId = attempt.current.id;
      return sendFresh(
        owner.current,
        list.data,
        async () => {
          const fresh = await list.refetch();
          if (fresh.error) throw fresh.error;
          return fresh.data;
        },
        (csrf) =>
          post<{ current: { gameId: string } }>(
            "/api/gameday/action",
            guild,
            csrf,
            { ...payload, opId },
          ),
      );
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status < 500)
        attempt.current = null;
      if (accessLost(error))
        void client.invalidateQueries({ queryKey: todayKey(guild) });
    },
    onSuccess: (result, fields, stillHere) => {
      attempt.current = null;
      toast("Game added.");
      void client.invalidateQueries({ queryKey: todayKey(guild) });
      if (!stillHere()) return;
      onClose();
      onSaved?.(String(fields.date), String(fields.teamId));
      if (!stay)
        void navigate({
          to: "/apps/gameday/$gameId",
          params: { gameId: result.current.gameId },
          search: scopedSearch(search, guild),
        });
    },
  });
  const teams = list.data?.teams ?? [];
  return (
    <Sheet
      title="Add game"
      onClose={onClose}
      busy={write.isPending}
      footer={
        <Button
          type="submit"
          form="add-game"
          variant="primary"
          disabled={write.isPending || !list.data || !!list.error}
        >
          Add game
        </Button>
      }
    >
      {list.data && !list.error ? (
        <AddGameForm
          id="add-game"
          teams={teams}
          chooseTeam={teams.length > 1}
          initialTeam={
            teams.find((team) => team.id === teamId)?.id ?? teams[0]?.id ?? ""
          }
          initialDate={initialDate}
          timeZone={list.data.timeZone}
          error={write.error as ScheduleError}
          pending={write.isPending}
          onSubmit={(fields) => write.mutate(fields)}
        />
      ) : list.error ? (
        <Failure error={list.error} retry={() => void list.refetch()} />
      ) : (
        <Pending />
      )}
    </Sheet>
  );
}

const accessLost = (error: unknown) =>
  error instanceof ApiError && [401, 403, 404].includes(error.status);

/** Sends one op straight from the list, which has no game queue: the person waits for the answer. */
export function useListSend(guild: string) {
  const client = useQueryClient();
  const today = () => client.getQueryData<Today>(todayKey(guild));
  // The list on screen was read for this person.
  const owner = useRef("");
  owner.current ||= today()?.viewer?.discordId ?? "";
  return async (payload: GamePayload) => {
    const opId = crypto.randomUUID();
    // A move can cross several cached windows and change a linked event's
    // fixture. Refresh all active lists and mark the other dates stale.
    const refresh = () => {
      void client.invalidateQueries({ queryKey: todayKey(guild) });
      void client.invalidateQueries({
        queryKey: gameKey(guild, payload.gameId),
      });
    };
    try {
      const result = await sendFresh(
        owner.current,
        today(),
        async () => {
          await client.refetchQueries(
            { queryKey: todayKey(guild), exact: true },
            { throwOnError: true },
          );
          return today();
        },
        (csrf) =>
          post("/api/gameday/action", guild, csrf, { ...payload, opId }),
      );
      refresh();
      return result;
    } catch (error) {
      if (accessLost(error)) refresh();
      throw error;
    }
  };
}

type SendOp = (payload: GamePayload) => Promise<unknown>;
type EditableGame = Game;

/** The edit form of one game, with Save changes and, when given, the way to call the game off. */
export function EditGameSheet({
  game,
  send,
  onClose,
  onCancel,
  onSaved,
}: {
  game: EditableGame;
  onSaved?: (day: string) => void;
  send: SendOp;
  onClose: () => void;
  onCancel?: () => void;
}) {
  const op = useGameOp(send);
  return (
    <Sheet
      title="Edit game"
      onClose={onClose}
      busy={op.pending}
      footer={
        <>
          <Button
            type="submit"
            form="edit-game"
            variant="primary"
            disabled={op.pending}
          >
            Save changes
          </Button>
          {onCancel && (
            <Button variant="danger" disabled={op.pending} onClick={onCancel}>
              Cancel game
            </Button>
          )}
        </>
      }
    >
      <EditGameForm
        id="edit-game"
        game={{
          kind: String(game.kind),
          source: String(game.source),
          date: game.date,
          time: String(game.time),
          rink: String(game.rink ?? ""),
          lockerRoom: String(game.lockerRoom ?? ""),
          dressMinutes: game.dressMinutes ?? null,
          opponent: game.opponent ? String(game.opponent) : "",
          opponentIsTeam: Boolean(game.opponentTeamId),
          minutes: game.minutes,
        }}
        timeZone={game.timeZone}
        error={op.error as ScheduleError}
        pending={op.pending}
        onSubmit={(fields) => {
          if (!fields) {
            onClose();
            return;
          }
          void op.run(
            { action: "game-edit", gameId: game.id, ...fields },
            () => {
              toast("Game saved.");
              onClose();
              if (typeof fields.date === "string") onSaved?.(fields.date);
            },
          );
        }}
      />
    </Sheet>
  );
}

/** Whether to call a game off: which game, and that the players are told. */
export function CancelGameDialog({
  game,
  send,
  onClose,
  onDone,
}: {
  game: Pick<
    Game,
    "id" | "team" | "opponent" | "startsAt" | "rink" | "timeZone"
  >;
  send: SendOp;
  onClose: () => void;
  onDone?: () => void;
}) {
  const op = useGameOp(send);
  const zoned = Temporal.Instant.fromEpochMilliseconds(
    game.startsAt * 1000,
  ).toZonedDateTimeISO(game.timeZone);
  return (
    <ConfirmDialog
      title="Cancel this game?"
      confirm="Cancel game"
      cancel="Keep game"
      tone="danger"
      busy={op.pending}
      error={op.error}
      onClose={onClose}
      onConfirm={() =>
        void op.run({ action: "game-cancel", gameId: game.id }, () => {
          onClose();
          onDone?.();
        })
      }
    >
      <div className="gd-cancel-game">
        <DayBlock
          weekday={dayLabel(game.startsAt, game.timeZone).slice(0, 3)}
          date={zoned.day}
        />
        <span>
          <strong>{gameTitle(game)}</strong>
          <small>
            {[clock(game.startsAt, game.timeZone), game.rink]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </span>
      </div>
      <p className="gd-told">
        <Users size={16} aria-hidden /> Players are told it's cancelled
      </p>
    </ConfirmDialog>
  );
}

/** Edit or Cancel for a game on Home's list: the game is read first, and each op goes out at once. */
export function GameLayer({
  kind,
  id,
  guild,
  onKind,
  onClose,
  team,
  onSaved,
}: {
  team: string;
  onSaved?: (day: string) => void;
  kind: "edit" | "cancel";
  id: string;
  guild: string;
  onKind: (kind: "edit" | "cancel") => void;
  onClose: () => void;
}) {
  const send = useListSend(guild);
  const read = useQuery({
    queryKey: [...workspaceKey(guild), "gameday-home-game", team, id],
    queryFn: async ({ signal }) => {
      const game = await get<Game>("/api/gameday/game", {
        guild,
        values: { id },
        signal,
      });
      if (game.teamId !== team || game.guildId !== guild)
        throw new ApiError("Game not found.", 404);
      return game;
    },
    retry: retryRead,
    gcTime: 0,
    staleTime: 0,
  });
  if (!read.data || read.error)
    return (
      <Sheet title="Edit game" onClose={onClose}>
        {read.error ? (
          <Failure error={read.error} retry={() => void read.refetch()} />
        ) : (
          <Pending />
        )}
      </Sheet>
    );
  const game = read.data;
  return kind === "edit" ? (
    <EditGameSheet
      game={game}
      send={send}
      onClose={onClose}
      onSaved={onSaved}
      onCancel={() => onKind("cancel")}
    />
  ) : (
    <CancelGameDialog
      game={game}
      send={send}
      onClose={onClose}
      onDone={() =>
        toast(
          `${dayLabel(game.startsAt, game.timeZone)} cancelled. Players told.`,
        )
      }
    />
  );
}

/**
 * Edit, Cancel, Restore and Add for the game on screen: the buttons for its Options
 * sheet and the sheet and dialogs they open, which live outside the Options sheet.
 */
export function useGameActions({
  game,
  guild,
  sendInOrder,
  online,
  step,
}: {
  game: Game;
  guild: string;
  sendInOrder: (payload: GamePayload) => Promise<unknown>;
  online: boolean;
  step?: GameStep;
}) {
  const [layer, setLayer] = useState<"edit" | "cancel" | "restore" | "add">();
  const close = () => setLayer(undefined);
  const op = useGameOp(sendInOrder);
  const closed = calledOff(game);
  const open = (next: NonNullable<typeof layer>, hide: () => void) => () => {
    op.reset();
    hide();
    setLayer(next);
  };
  // The screen shows the new state, so no toast repeats it.
  const act = (action: "game-cancel" | "game-restore") =>
    void op.run({ action, gameId: game.id }, close);
  const menu = (hide: () => void): ReactNode => (
    <>
      <RulebookLink game team={game.teamId} tab={step} />
      {!closed && (
        <Button disabled={!online} onClick={open("edit", hide)}>
          Edit game
        </Button>
      )}
      {closed ? (
        game.restorable && (
          <Button disabled={!online} onClick={open("restore", hide)}>
            Restore game
          </Button>
        )
      ) : (
        <Button
          variant="danger"
          disabled={!online}
          onClick={open("cancel", hide)}
        >
          Cancel game
        </Button>
      )}
      <Button disabled={!online} onClick={open("add", hide)}>
        Add game
      </Button>
    </>
  );
  const restore = game.restorable ? (
    <Button
      variant="primary"
      disabled={!online || op.pending}
      onClick={open("restore", () => {})}
    >
      Restore game
    </Button>
  ) : null;
  const layers = (
    <>
      {layer === "edit" && (
        <EditGameSheet game={game} send={sendInOrder} onClose={close} />
      )}
      {layer === "cancel" && (
        <CancelGameDialog game={game} send={sendInOrder} onClose={close} />
      )}
      {layer === "restore" && (
        <ConfirmDialog
          title={`Restore ${gameTitle(game)}?`}
          confirm="Restore game"
          cancel={
            game.status === "postponed" ? "Keep postponed" : "Keep cancelled"
          }
          busy={op.pending}
          error={op.error}
          onClose={close}
          onConfirm={() => act("game-restore")}
        />
      )}
      {layer === "add" && (
        <AddGameSheet guild={guild} teamId={game.teamId} onClose={close} />
      )}
    </>
  );
  return { menu, layers, restore };
}

/** Nudge the players who have not answered; the label says how many will get a message. */
export function NudgeButton({
  game,
  online,
  send,
}: {
  game: Game;
  online: boolean;
  send: (payload: GamePayload) => Promise<unknown>;
}) {
  const op = useGameOp(send);
  const count = nudgeTargets(game).length;
  if (count === 0) return null;
  return (
    <div className="nudge">
      <Button
        variant="primary"
        disabled={!online || op.pending}
        onClick={() =>
          void op.run({ action: "game-nudge", gameId: game.id }, (result) => {
            if (result === undefined) return;
            toast(
              nudgeWords(result, game.timeZone),
              nudgeSent(result) ? "success" : "neutral",
            );
          })
        }
      >
        Nudge {plural(count, "player")}
      </Button>
      {op.error && (
        <p className="field-error" role="alert">
          {op.error.message}
        </p>
      )}
    </div>
  );
}

/** Nudge from Home: the button says how many players get a message, and the answer is toasted. */
export function ListNudge({
  context,
  replies,
  gameId,
  count,
  guild,
  timeZone,
  online,
}: {
  context?: string;
  replies?: boolean;
  gameId: string;
  count: number;
  guild: string;
  timeZone: string;
  online: boolean;
}) {
  const send = useListSend(guild);
  const [busy, setBusy] = useState(false);
  return (
    <Button
      data-tour={replies ? "gd-no-reply" : undefined}
      aria-label={context ? `Nudge ${count} for ${context}` : undefined}
      disabled={!online || busy}
      onClick={() => {
        setBusy(true);
        send({ action: "game-nudge", gameId })
          .then((result) =>
            toast(
              nudgeWords(result, timeZone),
              nudgeSent(result) ? "success" : "neutral",
            ),
          )
          .catch((error: Error) => toast(error.message, "error"))
          .finally(() => setBusy(false));
      }}
    >
      Nudge {count}
    </Button>
  );
}

/** Bring a called-off game back from Home's list. */
export function RestoreButton({
  context,
  gameId,
  guild,
  online,
}: {
  context?: string;
  gameId: string;
  guild: string;
  online: boolean;
}) {
  const send = useListSend(guild);
  const [busy, setBusy] = useState(false);
  return (
    <Button
      aria-label={context ? `Restore ${context}` : undefined}
      disabled={!online || busy}
      onClick={() => {
        setBusy(true);
        send({ action: "game-restore", gameId })
          .then(() => toast("Game restored."))
          .catch((error: Error) => toast(error.message, "error"))
          .finally(() => setBusy(false));
      }}
    >
      Restore
    </Button>
  );
}

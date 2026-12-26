import { Temporal } from "@js-temporal/polyfill";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, Users } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Menu, MenuItem } from "../../../packages/ui/src";
import { SAVE } from "../../../src/copy";
import { DayBlock } from "../../brand";
import { ApiError, get, post, workspaceKey } from "../../client";
import { accessRefused } from "../../query-client";
import { Task, type TaskProps } from "../../shell/side";
import { clock, dayLabel, plural } from "../../team/format";
import {
  AddGameForm,
  EditGameForm,
  refusalOf,
  type ScheduleError,
} from "../../team/game-form";
import {
  Button,
  ConfirmDialog,
  Failure,
  Notice,
  Pending,
  toast,
} from "../../ui";
import { useAddGame } from "./add-game";
import { gameKey, readFailure, retryRead, todayKey } from "./data";
import { gameTitle } from "./gameday";
import { nudgeSent, nudgeWords } from "./nudge-words";
import { type Game, type GamePayload, sendFresh, type Today } from "./ops";

export { todayKey };

const calledOff = (game: { status: string }) =>
  game.status === "cancelled" || game.status === "postponed";

/** One Game Day op sent in order behind what is queued; a refusal comes back to the form that sent it. */
export function useGameOp(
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

/** Who hears of a game that is cancelled, or moved in time or to another rink. */
export const GAME_TELLS = "Players who said in or maybe get a message";

const Told = ({ children }: { children: ReactNode }) => (
  <p className="gd-told">
    <Users size={16} aria-hidden /> <span>{children}</span>
  </p>
);

/** What saving a changed game sends, before it is saved. */
export function SaveTells({
  game,
  moved,
  dated,
}: {
  game: Pick<Game, "status" | "startsAt">;
  /** Another time, another date or another rink. */
  moved: boolean;
  /** Another date may be among it. */
  dated: boolean;
}) {
  if (!moved && !dated) return null;
  const tells =
    moved && game.status === "scheduled" && game.startsAt * 1000 > Date.now();
  return (
    <div role="status">
      {tells && <Told>{GAME_TELLS}</Told>}
      {dated && <Told>A new date asks everyone again</Told>}
    </div>
  );
}

/** The ids a nudge reaches, without the person sending it. */
export const nudgeTargets = (game: Game) =>
  game.nudgeable.filter((id) => id !== game.viewer?.personId);

/** Add game, at the side: a Captain or Alternate adds a game for a team they lead. */
export function AddGameSheet({
  guild,
  teamId,
  initialDate,
  onSaved,
  onClose,
  stay = false,
  back,
}: {
  guild: string;
  /** The team the form starts on. */
  teamId?: string;
  initialDate?: string;
  onSaved?: (day: string, team: string) => void;
  onClose: () => void;
  /** Stay on the page that opened the form instead of opening the new game. */
  stay?: boolean;
  /** Opened from inside another side: the step back to it. */
  back?: TaskProps["back"];
}) {
  const { list, write } = useAddGame({ guild, stay, onSaved, onClose });
  const teams = list.data?.teams ?? [];
  const refusal = refusalOf(write.error as ScheduleError, true);
  return (
    <Task
      title="Add game"
      back={back}
      onClose={onClose}
      busy={write.isPending}
      footer={
        <>
          {refusal && <Notice tone="error">{refusal}</Notice>}
          <Button
            type="submit"
            form="add-game"
            variant="primary"
            working={write.isPending}
            disabled={!list.data || !!list.error}
          >
            Add game
          </Button>
        </>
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
        <Failure
          error={readFailure(
            list.error,
            navigator.onLine,
            "Couldn’t load the game",
          )}
          retry={() => void list.refetch()}
        />
      ) : (
        <Pending />
      )}
    </Task>
  );
}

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
      if (accessRefused(error)) refresh();
      throw error;
    }
  };
}

/** From one rink to another. A first rink, or none, is no move. */
export const otherRink = (before: string | null | undefined, now: string) =>
  !!before && !!now.trim() && before !== now.trim();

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
  const [moved, setMoved] = useState(false);
  const [date, setDate] = useState(game.date);
  const [rink, setRink] = useState(game.rink ?? "");
  const refusal = refusalOf(op.error as ScheduleError);
  return (
    <Task
      title="Edit game"
      onClose={onClose}
      busy={op.pending}
      footer={
        <>
          {refusal && <Notice tone="error">{refusal}</Notice>}
          <Button
            type="submit"
            form="edit-game"
            variant="primary"
            working={op.pending}
          >
            {SAVE}
          </Button>
          {onCancel && (
            <Button variant="danger" disabled={op.pending} onClick={onCancel}>
              Cancel game
            </Button>
          )}
        </>
      }
    >
      <div
        className="gd-edit-game"
        onInput={({ target }) => {
          if (!(target instanceof HTMLInputElement)) return;
          if (target.name === "rink") setRink(target.value);
          if (target.name === "date") setDate(target.value);
        }}
      >
        <EditGameForm
          id="edit-game"
          onMoved={setMoved}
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
      </div>
      <SaveTells
        game={game}
        moved={moved || otherRink(game.rink, rink)}
        dated={date !== game.date}
      />
    </Task>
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
      title={`Cancel ${gameTitle(game)}?`}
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
          weekday={dayLabel(
            game.startsAt,
            Date.now() / 1000,
            game.timeZone,
          ).slice(0, 3)}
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
      <Told>{GAME_TELLS}</Told>
    </ConfirmDialog>
  );
}

/** One game as it is now, for the form that changes it. */
export function useOneGame(guild: string, team: string, id: string) {
  return useQuery({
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
  const read = useOneGame(guild, team, id);
  if (!read.data || read.error)
    return (
      <Task title="Edit game" onClose={onClose}>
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
          `${dayLabel(game.startsAt, Date.now() / 1000, game.timeZone)} cancelled. Players told.`,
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
}: {
  game: Game;
  guild: string;
  sendInOrder: (payload: GamePayload) => Promise<unknown>;
  online: boolean;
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
      <Menu
        label="More"
        trigger={
          <Button>
            <Ellipsis aria-hidden />
            More
          </Button>
        }
      >
        <MenuItem disabled={!online} onClick={open("add", hide)}>
          Add game
        </MenuItem>
      </Menu>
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
        >
          <Told>Answers stand</Told>
        </ConfirmDialog>
      )}
      {layer === "add" && (
        <AddGameSheet guild={guild} teamId={game.teamId} onClose={close} />
      )}
    </>
  );
  return { menu, layers, restore };
}

/** Nudge from Home: the button says how many players get a message, and the answer is toasted. */
export function ListNudge({
  context,
  replies,
  main,
  gameId,
  count,
  guild,
  timeZone,
  online,
}: {
  context?: string;
  replies?: boolean;
  /** The one main thing of its page: filled, and as wide as the page. */
  main?: boolean;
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
      {...(main ? MAIN : {})}
      data-tour={replies ? "gd-no-reply" : undefined}
      aria-label={`Nudge ${plural(count, "player")}${context ? ` for ${context}` : ""}`}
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
      Nudge {plural(count, "player")}
    </Button>
  );
}

const MAIN = { variant: "primary", size: "big", wide: true } as const;

/** Bring a called-off game back from Home's list. */
export function RestoreButton({
  context,
  main,
  gameId,
  guild,
  online,
}: {
  context?: string;
  main?: boolean;
  gameId: string;
  guild: string;
  online: boolean;
}) {
  const send = useListSend(guild);
  const [busy, setBusy] = useState(false);
  return (
    <Button
      {...(main ? MAIN : {})}
      aria-label={context ? `Restore ${context}` : undefined}
      disabled={!online || busy}
      onClick={() => {
        setBusy(true);
        send({ action: "game-restore", gameId })
          .then(() => toast("Game restored. Answers stand."))
          .catch((error: Error) => toast(error.message, "error"))
          .finally(() => setBusy(false));
      }}
    >
      Restore
    </Button>
  );
}

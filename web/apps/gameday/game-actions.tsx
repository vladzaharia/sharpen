import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type ReactNode, useRef, useState } from "react";
import { ApiError, get, post, workspaceKey } from "../../client";
import { clock, dayLabel, plural } from "../../team/format";
import {
  AddGameForm,
  EditGameForm,
  type ScheduleError,
} from "../../team/game-form";
import {
  Badge,
  Button,
  ConfirmDialog,
  Empty,
  Failure,
  Pending,
  Sheet,
  toast,
} from "../../ui";
import { scopedSearch } from "../../workspace";
import { gameTitle } from "./gameday";
import { type Game, type GamePayload, sendFresh, type Today } from "./ops";

export const todayKey = (guild: string) => [
  ...workspaceKey(guild),
  "gameday-today",
];
export const loadToday = (guild: string, signal?: AbortSignal) =>
  get<Today>("/api/gameday/today", { guild, signal });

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

/** The words a nudge's answer is told in. */
export function nudgeWords(result: unknown, timeZone: string) {
  const { queued, at, quiet } = ((result as { current?: object } | undefined)
    ?.current ?? {}) as { queued?: number; at?: number; quiet?: boolean };
  if (!queued) return "Already nudged";
  if (quiet && at)
    return `${plural(queued, "nudge")} held until ${clock(at, timeZone)}`;
  return `Nudged ${plural(queued, "player")}`;
}

/** Add game, as a sheet: a Captain or Alternate adds a game for a team they lead. */
export function AddGameSheet({
  guild,
  teamId,
  onClose,
}: {
  guild: string;
  /** The team the form starts on. */
  teamId?: string;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const search = useSearch({ strict: false });
  const client = useQueryClient();
  const list = useQuery({
    queryKey: todayKey(guild),
    queryFn: ({ signal }) => loadToday(guild, signal),
    staleTime: 30_000,
  });
  const csrf = useRef("");
  if (list.data) csrf.current = list.data.csrf;
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const write = useMutation({
    mutationFn: (fields: Record<string, unknown>) => {
      const payload = { action: "game-add", ...fields };
      const serialized = JSON.stringify(payload);
      // A retry of the same form is the same op, so a lost answer never adds a second game.
      if (attempt.current?.payload !== serialized)
        attempt.current = { payload: serialized, id: crypto.randomUUID() };
      const opId = attempt.current.id;
      return sendFresh(
        () =>
          post<{ current: { gameId: string } }>(
            "/api/gameday/action",
            guild,
            csrf.current,
            { ...payload, opId },
          ),
        async () => {
          const fresh = await list.refetch();
          if (fresh.data?.csrf) csrf.current = fresh.data.csrf;
        },
      );
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status < 500)
        attempt.current = null;
    },
    onSuccess: (result) => {
      attempt.current = null;
      toast("Game added.");
      void client.invalidateQueries({ queryKey: todayKey(guild) });
      onClose();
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
          disabled={write.isPending || !list.data}
        >
          Add game
        </Button>
      }
    >
      {list.data ? (
        <AddGameForm
          id="add-game"
          teams={teams}
          chooseTeam={teams.length > 1}
          initialTeam={
            teams.find((team) => team.id === teamId)?.id ?? teams[0]?.id ?? ""
          }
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

/** Sends one op straight from the list, which has no game queue: the person waits for the answer. */
export function useListSend(guild: string) {
  const client = useQueryClient();
  return (payload: GamePayload) => {
    const opId = crypto.randomUUID();
    const csrf = () => client.getQueryData<Today>(todayKey(guild))?.csrf ?? "";
    return sendFresh(
      () => post("/api/gameday/action", guild, csrf(), { ...payload, opId }),
      () => client.refetchQueries({ queryKey: todayKey(guild) }),
    );
  };
}

/** Games a Captain called off, to bring back from the list. */
export function CalledOffList({
  games,
  guild,
  timeZone,
}: {
  games: Today["calledOff"];
  guild: string;
  timeZone: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const client = useQueryClient();
  const send = useListSend(guild);
  return (
    <section className="called-off-section">
      <h3 className="player-group">Called off</h3>
      <ul className="called-off">
        {games.map((game) => (
          <li className="called-off-row" key={game.id}>
            <span className="work-option-label">
              <strong>{gameTitle(game)}</strong>
              <small>
                {dayLabel(game.startsAt, timeZone)},{" "}
                {clock(game.startsAt, timeZone)}
              </small>
            </span>
            <Badge>
              {game.status === "postponed" ? "Postponed" : "Cancelled"}
            </Badge>
            <Button
              disabled={busy !== null}
              onClick={() => {
                setBusy(game.id);
                send({ action: "game-restore", gameId: game.id })
                  .then(() => {
                    toast("Game restored.");
                    void client.invalidateQueries({
                      queryKey: todayKey(guild),
                    });
                  })
                  .catch((error: Error) => toast(error.message, "error"))
                  .finally(() => setBusy(null));
              }}
            >
              Restore
            </Button>
          </li>
        ))}
      </ul>
    </section>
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
        <Button disabled={!online} onClick={open("restore", hide)}>
          Restore game
        </Button>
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
  const restore = (
    <Button
      variant="primary"
      disabled={!online || op.pending}
      onClick={open("restore", () => {})}
    >
      Restore game
    </Button>
  );
  const layers = (
    <>
      {layer === "edit" && (
        <Sheet
          title="Edit game"
          onClose={close}
          busy={op.pending}
          footer={
            <Button
              type="submit"
              form="edit-game"
              variant="primary"
              disabled={op.pending}
            >
              Save
            </Button>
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
              opponent: game.opponent ? String(game.opponent) : "",
              opponentIsTeam: Boolean(game.opponentTeamId),
              minutes: game.minutes,
            }}
            timeZone={game.timeZone}
            error={op.error as ScheduleError}
            pending={op.pending}
            onSubmit={(fields) => {
              if (!fields) {
                close();
                return;
              }
              void op.run(
                { action: "game-edit", gameId: game.id, ...fields },
                () => {
                  toast("Game saved.");
                  close();
                },
              );
            }}
          />
        </Sheet>
      )}
      {layer === "cancel" && (
        <ConfirmDialog
          title={`Cancel ${gameTitle(game)}?`}
          confirm="Cancel game"
          cancel="Keep game"
          tone="danger"
          busy={op.pending}
          error={op.error}
          onClose={close}
          onConfirm={() => act("game-cancel")}
        >
          <p>Who's in is marked Cancelled and players who answered are told.</p>
        </ConfirmDialog>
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
          <p>Who's in opens again with the answers kept.</p>
        </ConfirmDialog>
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
            toast(nudgeWords(result, game.timeZone));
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

/** What the chooser shows when no game is upcoming, with Add game beside the way out. */
export function NoGames({ action }: { action: ReactNode }) {
  return <Empty action={action}>No upcoming games.</Empty>;
}

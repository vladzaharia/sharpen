import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import {
  WAITLIST_DOWN,
  WAITLIST_EMPTY,
  WAITLIST_LATEST_IN,
  WAITLIST_MOVE_IN,
  WAITLIST_MOVE_IN_ANYWAY,
  WAITLIST_TO_WAITLIST,
  WAITLIST_UP,
} from "../../../src/copy";
import type { WaitlistRead } from "../../../src/team/gameday-bench";
import { get } from "../../client";
import { LIVE_POLL_MS } from "../../poll";
import { clock, dayLabel } from "../../team/format";
import { Button, ConfirmDialog, Empty, Failure } from "../../ui";
import { retryRead, waitlistKey } from "./data";
import type { Game, WaitlistPayload } from "./ops";
import { isWaitlistPayload } from "./ops";
import { PlayerRow } from "./parts";
import { useRallyQueues } from "./queues";

type Read = WaitlistRead & { timeZone: string };
type Row = Read["whoIsIn"]["groups"][number]["rows"][number];

/**
 * The game's waitlist as the server reads it: who waits, the seat counts, and what each row may do.
 * One read on entry, again whenever the game's answers change, and every 10 seconds only while the panel is open.
 */
export function useWaitlist(game: Game, online: boolean, open: boolean) {
  const client = useQueryClient();
  const answers = useMemo(() => JSON.stringify(game.answers), [game.answers]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the answers are the signal
  useEffect(() => {
    void client.invalidateQueries({
      queryKey: waitlistKey(game.guildId, game.id),
    });
  }, [answers, client, game.guildId, game.id]);
  return useQuery({
    queryKey: waitlistKey(game.guildId, game.id),
    queryFn: ({ signal }) =>
      get<Read>("/api/gameday/bench/waitlist", {
        guild: game.guildId,
        values: { team: game.teamId, game: game.id },
        signal,
      }),
    refetchInterval: open && online ? LIVE_POLL_MS : false,
    refetchIntervalInBackground: false,
    retry: retryRead,
  });
}

/** The people waiting, both seats. */
export const waitingCount = (read: Read | undefined) =>
  read
    ? read.whoIsIn.groups
        .filter(
          (group) => group.key === "waitlist" || group.key === "goalieWaitlist",
        )
        .reduce((sum, group) => sum + group.rows.length, 0)
    : null;

const ordinal = (place: number) => {
  const rest = place % 100;
  if (rest >= 11 && rest <= 13) return `${place}th`;
  return `${place}${["th", "st", "nd", "rd"][place % 10] ?? "th"}`;
};

const SEATS = [
  { key: "waitlist", title: "Skaters", seat: "skaters" },
  { key: "goalieWaitlist", title: "Goalies", seat: "goalies" },
] as const;
const IN_KEYS = new Set(["goalies", "C", "W", "D", "any"]);

/** The waitlist as one panel: who waits for each seat in order, then the last to answer In while a seat is over its maximum. */
export function WaitlistPanel({
  game,
  online,
  frozen,
  ops,
  send,
}: {
  game: Game;
  online: boolean;
  frozen: boolean;
  ops: { payload: object }[];
  send: (payload: WaitlistPayload) => Promise<unknown>;
}) {
  const list = useWaitlist(game, online, true);
  const {
    game: { confirmations, offline },
  } = useRallyQueues();
  const pending = confirmations.records.find(
    (item) => item.payload.gameId === game.id,
  );
  const anyway = pending?.payload;
  const clearAnyway = () => {
    if (pending) void confirmations.remove(offline.store, pending.opId);
  };
  const read = list.data;
  if (!read)
    return list.error ? (
      <Failure error={list.error} retry={() => void list.refetch()} />
    ) : (
      <div className="gd-wait-hold" aria-busy="true" />
    );

  const queued = ops
    .map((op) => op.payload as WaitlistPayload)
    .filter(
      (payload) => isWaitlistPayload(payload) && payload.gameId === game.id,
    );
  const queuedFor = new Set(queued.map((payload) => payload.personId));
  const busy = frozen || queued.length > 0 || list.isFetching;
  const stamp = (id: string) => {
    const at = read.answered[id]?.at;
    return at
      ? `${dayLabel(at, read.timeZone).split(" ")[0]} ${clock(at, read.timeZone)}`
      : null;
  };
  const move = (
    action: WaitlistPayload["action"],
    row: { personId: string },
    over = false,
  ) =>
    void send({
      action,
      gameId: game.id,
      team: game.teamId,
      personId: row.personId,
      expectedVersion: read.answered[row.personId]?.version ?? null,
      ...(over ? { anyway: true } : {}),
    });
  const asked =
    anyway &&
    read.whoIsIn.groups
      .flatMap((g) => g.rows)
      .find((r) => r.personId === anyway.personId);
  const detail = (row: Row, lead?: string) =>
    [lead, row.position === "S" ? null : row.position, stamp(row.personId)]
      .filter(Boolean)
      .join(" · ");

  const waiting = SEATS.map((seat) => ({
    ...seat,
    rows: read.whoIsIn.groups.find((g) => g.key === seat.key)?.rows ?? [],
  })).filter((seat) => seat.rows.length);
  const latest = read.whoIsIn.groups
    .filter((group) => IN_KEYS.has(group.key))
    .flatMap((group) => group.rows)
    .filter((row) => read.may[row.personId]?.toWaitlist)
    .sort(
      (a, b) =>
        (read.answered[b.personId]?.at ?? 0) -
        (read.answered[a.personId]?.at ?? 0),
    )
    .slice(0, 3);

  if (waiting.length === 0 && latest.length === 0) {
    const { skaters, goalies } = read.bench;
    return (
      <Empty>
        {WAITLIST_EMPTY}
        {" · "}
        {skaters.max === null
          ? `Skaters ${skaters.in}`
          : `Skaters ${skaters.in} of ${skaters.max}`}
        {goalies.max === null
          ? `, goalies ${goalies.in}`
          : `, goalies ${goalies.in} of ${goalies.max}`}
      </Empty>
    );
  }

  return (
    <div className="player-panel gd-waitlist">
      {waiting.map((seat) => {
        return (
          <section className="player-section" key={seat.key}>
            <h3 className="player-group">
              {seat.title} · {seat.rows.length}
            </h3>
            <ul className="player-rows">
              {seat.rows.map((row) => {
                const may = read.may[row.personId];
                return (
                  <PlayerRow
                    key={row.personId}
                    className={queuedFor.has(row.personId) ? "is-queued" : ""}
                    number={row.numeral}
                    name={row.name}
                    detail={detail(row, ordinal(row.place ?? 1))}
                    trailing={
                      <span className="gd-wait-actions">
                        <Button
                          disabled={busy || !may?.moveIn}
                          onClick={() => move("move-in", row)}
                        >
                          {WAITLIST_MOVE_IN}
                        </Button>
                        <Button
                          aria-label={`Move up: ${row.name}`}
                          disabled={busy || !may?.moveUp}
                          onClick={() => move("move-up", row)}
                        >
                          {WAITLIST_UP}
                        </Button>
                        <Button
                          aria-label={`Move down: ${row.name}`}
                          disabled={busy || !may?.moveDown}
                          onClick={() => move("move-down", row)}
                        >
                          {WAITLIST_DOWN}
                        </Button>
                      </span>
                    }
                  />
                );
              })}
            </ul>
          </section>
        );
      })}
      {latest.length > 0 && (
        <section className="player-section">
          <h3 className="player-group">
            {WAITLIST_LATEST_IN} · {latest.length}
          </h3>
          <ul className="player-rows">
            {latest.map((row) => (
              <PlayerRow
                key={row.personId}
                className={queuedFor.has(row.personId) ? "is-queued" : ""}
                number={row.numeral}
                name={row.name}
                detail={detail(row)}
                trailing={
                  <span className="gd-wait-actions">
                    <Button
                      disabled={busy}
                      onClick={() => move("to-waitlist", row)}
                    >
                      {WAITLIST_TO_WAITLIST}
                    </Button>
                  </span>
                }
              />
            ))}
          </ul>
        </section>
      )}
      {!frozen && anyway && asked && (
        <ConfirmDialog
          title={`${anyway.seat === "goalies" ? "Goalies" : "Skaters"} ${anyway.in + 1} of ${anyway.max}`}
          confirm={WAITLIST_MOVE_IN_ANYWAY}
          onConfirm={() => {
            move("move-in", anyway, true);
            clearAnyway();
          }}
          onClose={clearAnyway}
        >
          <strong>{asked.name}</strong>
        </ConfirmDialog>
      )}
    </div>
  );
}

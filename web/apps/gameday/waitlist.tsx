import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useMemo } from "react";
import {
  Group,
  IconButton,
  ListRow,
  Plate,
  Poster,
  RowList,
} from "../../../packages/ui/src";
import {
  POSITION_NAMES,
  WAITLIST_EMPTY,
  WAITLIST_LATEST_IN,
  WAITLIST_MOVE_IN,
  WAITLIST_MOVE_IN_ANYWAY,
  WAITLIST_TO_WAITLIST,
} from "../../../src/copy";
import type { WaitlistRead } from "../../../src/team/gameday-bench";
import { get } from "../../client";
import { LIVE_POLL_MS } from "../../poll";
import { clock, dayLabel, plural } from "../../team/format";
import { Button, ConfirmDialog, Failure } from "../../ui";
import { readFailure, retryRead, waitlistKey } from "./data";
import { firstName } from "./day/words";
import type { Game, WaitlistPayload } from "./ops";
import { isWaitlistPayload } from "./ops";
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
      <Failure
        error={readFailure(list.error, online, "Couldn’t load the waitlist")}
        retry={() => void list.refetch()}
      />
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
      ? `${dayLabel(at, Date.now() / 1000, read.timeZone).split(" ")[0]} ${clock(at, read.timeZone)}`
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
  const detail = (row: Row) =>
    [
      row.position === "S"
        ? null
        : ((POSITION_NAMES as Record<string, string>)[row.position] ??
          row.position),
      stamp(row.personId),
    ]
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

  const { skaters, goalies } = read.bench;
  const seats = { skaters, goalies };
  const taken = ({ in: there, max }: (typeof seats)["skaters"]) =>
    max === null ? `${there} in` : `${there} of ${max} in`;
  if (waiting.length === 0 && latest.length === 0) {
    return (
      <div className="gd-waitlist">
        <Poster lines={[WAITLIST_EMPTY]} />
        <RowList label="Places" cells={{ fact: true }}>
          {SEATS.map(({ key, title, seat }) => (
            <ListRow
              key={key}
              item={key}
              name={title}
              fact={taken(seats[seat])}
            />
          ))}
        </RowList>
      </div>
    );
  }

  return (
    <div className="gd-waitlist">
      {latest.length > 0 && (
        <Group name={WAITLIST_LATEST_IN} heading="h3">
          <RowList
            label={WAITLIST_LATEST_IN}
            cells={{ lead: true, action: true }}
          >
            {latest.map((row) => (
              <ListRow
                key={row.personId}
                item={row.personId}
                data-queued={queuedFor.has(row.personId) || undefined}
                lead={<Plate name={row.name} number={row.numeral} />}
                name={row.name}
                meta={detail(row)}
                action={
                  <Button
                    aria-label={`${WAITLIST_TO_WAITLIST}: ${row.name}`}
                    disabled={busy}
                    onClick={() => move("to-waitlist", row)}
                  >
                    {WAITLIST_TO_WAITLIST}
                  </Button>
                }
              />
            ))}
          </RowList>
        </Group>
      )}
      {waiting.map((seat) => {
        return (
          <Group
            key={seat.key}
            name={seat.title}
            fact={taken(seats[seat.seat])}
            heading="h3"
          >
            <RowList label={seat.title} cells={{ lead: true, action: true }}>
              {seat.rows.map((row) => {
                const may = read.may[row.personId];
                return (
                  <ListRow
                    key={row.personId}
                    item={row.personId}
                    data-queued={queuedFor.has(row.personId) || undefined}
                    lead={
                      <span className="gd-order">
                        <b>{row.place ?? 1}</b>
                        <Plate name={row.name} number={row.numeral} />
                      </span>
                    }
                    name={row.name}
                    meta={detail(row)}
                    action={
                      <span className="gd-moves">
                        <IconButton
                          variant="quiet"
                          label={`Move up: ${row.name}`}
                          disabled={busy || !may?.moveUp}
                          onClick={() => move("move-up", row)}
                        >
                          <ChevronUp aria-hidden />
                        </IconButton>
                        <IconButton
                          variant="quiet"
                          label={`Move down: ${row.name}`}
                          disabled={busy || !may?.moveDown}
                          onClick={() => move("move-down", row)}
                        >
                          <ChevronDown aria-hidden />
                        </IconButton>
                        <Button
                          aria-label={`${WAITLIST_MOVE_IN}: ${row.name}`}
                          disabled={busy || !may?.moveIn}
                          onClick={() => move("move-in", row)}
                        >
                          {WAITLIST_MOVE_IN}
                        </Button>
                      </span>
                    }
                  />
                );
              })}
            </RowList>
          </Group>
        );
      })}
      {!frozen && anyway && asked && (
        <ConfirmDialog
          title={`Move ${firstName(asked.name)} in anyway?`}
          confirm={WAITLIST_MOVE_IN_ANYWAY}
          onConfirm={() => {
            move("move-in", anyway, true);
            clearAnyway();
          }}
          onClose={clearAnyway}
        >
          <p>
            That makes{" "}
            {plural(
              anyway.in + 1,
              anyway.seat === "goalies" ? "goalie" : "skater",
            )}{" "}
            for {plural(anyway.max, "place")}
          </p>
        </ConfirmDialog>
      )}
    </div>
  );
}

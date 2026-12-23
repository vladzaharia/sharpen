import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { type CSSProperties, useMemo, useState } from "react";
import {
  ANSWERED,
  DUTIES_HEADING,
  DUTY_FAILED,
  DUTY_NAMES,
  DUTY_NO_ONE_IN,
  DUTY_NOBODY,
  DUTY_OPEN,
  DUTY_SAVING,
  DUTY_SET,
  DUTY_SKIPPED,
  DUTY_TOLD,
  gamesOf,
  NO_SHOWS,
} from "../../../src/copy";
import type {
  duties as dutiesRead,
  playerReliability,
} from "../../../src/team/gameday-bench";
import { ApiError, get } from "../../client";
import { Button, Failure, InFlight, Pending, Sheet, toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { retryRead } from "./data";
import { todayKey } from "./game-actions";
import { classifyGameday } from "./ops";
import { Jersey } from "./parts";
import { type QueueSession, useRallyQueues } from "./queues";

type Read = ReturnType<typeof dutiesRead> & {
  csrf: string;
  viewer?: { discordId?: string | null };
};
type Duty = Read["duties"][number];
type Held = {
  duty?: string;
  holder?: string | null;
  version?: number | null;
  skipped?: boolean;
};
type Seat = Read["eligible"][number];
type Person = { id: string; name: string; number: string };

/** Set, clear or skip one duty of one game; sent to the bench action, replayed by the op's id. */
type DutyOp = {
  action: "set-duty" | "clear-duty" | "skip-duty" | "unskip-duty";
  team: string;
  game: string;
  duty: string;
  personId?: string | null;
  /** The version the sender saw; the server answers with its own holder when the duty has moved on. Absent after an earlier change of the same duty still waits. */
  expectedVersion?: number | null;
};

export const dutyName = (duty: string) =>
  DUTY_NAMES[duty as keyof typeof DUTY_NAMES] ?? duty;
const byName = (a: Seat, b: Seat) => a.name.localeCompare(b.name);

const dutyKey = (guild: string, team: string, game: string) => [
  ...todayKey(guild),
  "duties",
  team,
  game,
];
export function useDutyQueue(session: QueueSession) {
  const { guild, viewer } = session;
  const client = useQueryClient();
  return useOfflineQueue<unknown>(
    "gameday",
    `${guild}:${viewer?.discordId}:duties`,
    (payload, requestId, signal) =>
      session.post(
        "/api/gameday/bench/action",
        { ...payload, requestId },
        signal,
      ),
    {
      classify: classifyGameday,
      onResult(op, result) {
        const payload = op.payload as DutyOp;
        const key = dutyKey(guild, payload.team, payload.game);
        const answer = result as {
          current?: Held;
          conflict?: { current?: Held };
        };
        const current = answer.current ?? answer.conflict?.current;
        // Show the server's holder now; the read after it is the truth.
        if (current && current.duty === payload.duty)
          client.setQueryData<Read>(key, (before) =>
            before
              ? holding(
                  before,
                  payload.duty,
                  current.holder ?? null,
                  current.version ?? null,
                  current.skipped ?? false,
                )
              : before,
          );
        void client.invalidateQueries({ queryKey: key });
      },
      onDrop(op, error) {
        const payload = op.payload as DutyOp;
        const key = dutyKey(guild, payload.team, payload.game);
        toast((error as Error).message || DUTY_FAILED, "error");
        void client.invalidateQueries({ queryKey: key });
      },
      onHold(_op, error) {
        toast((error as Error).message || DUTY_FAILED, "error");
      },
    },
    session.ready,
  );
}

/**
 * A game's duties, each with who has it here and now. A Set goes through the offline queue (its own list, since the
 * game screen's queue posts elsewhere) and shows at once; the answer, or a fresh read, is what stays.
 */
export function useDuties({
  guild,
  team,
  gameId,
  people,
}: {
  guild: string;
  team: string;
  gameId: string;
  people: readonly Person[];
}) {
  const read = useQuery({
    queryKey: dutyKey(guild, team, gameId),
    queryFn: ({ signal }) =>
      get<Read>("/api/gameday/bench/duties", {
        guild,
        values: { team, game: gameId },
        signal,
      }),
    refetchOnMount: "always",
    retry: retryRead,
  });
  const { duties: offline } = useRallyQueues();

  // What waits to be sent: the newest per duty, so a Set shows at once.
  const waiting = useMemo(() => {
    const held = new Map<string, DutyOp>();
    for (const op of offline.ops) {
      const payload = op.payload as DutyOp;
      if (payload.team === team && payload.game === gameId)
        held.set(payload.duty, payload);
    }
    return held;
  }, [offline.ops, gameId, team]);

  const eligible = read.data?.eligible;
  const held = read.data?.duties;
  const nameOf = (id: string) =>
    eligible?.find((seat) => seat.personId === id)?.name ??
    people.find((person) => person.id === id)?.name ??
    "";
  return {
    read,
    eligible: eligible ?? [],
    nameOf,
    duties: useMemo(
      () =>
        held?.map((duty) => {
          const sent = waiting.get(duty.duty);
          return {
            ...duty,
            pending: !!sent,
            skipped: sent ? sent.action === "skip-duty" : duty.skipped,
            holder: sent
              ? (sent.personId ?? null)
              : (duty.holder?.personId ?? null),
          };
        }),
      [held, waiting],
    ),
    send(
      duty: Pick<Duty, "duty" | "version">,
      personId: string | null,
    ): Promise<unknown> {
      return offline.queue
        .enqueue({
          action: personId ? "set-duty" : "clear-duty",
          team,
          game: gameId,
          duty: duty.duty,
          personId,
          // A change of mine that still waits has a version I cannot know yet; the server settles that order.
          ...(waiting.has(duty.duty) ? {} : { expectedVersion: duty.version }),
        } satisfies DutyOp)
        .then(() => offline.queue.replay());
    },
    /** Nobody needs to have it for this one game. Taken back, it is open again. */
    skip(
      duty: Pick<Duty, "duty" | "version">,
      skipped: boolean,
    ): Promise<"sent" | "queued" | "moved" | "refused"> {
      return offline.queue
        .send({
          action: skipped ? "skip-duty" : "unskip-duty",
          team,
          game: gameId,
          duty: duty.duty,
          // Taking it back follows my own skip, whose version I cannot know yet.
          ...(skipped && !waiting.has(duty.duty)
            ? { expectedVersion: duty.version }
            : {}),
        } satisfies DutyOp)
        .then(
          (answer) => {
            if (answer === undefined) return "queued" as const;
            return (answer as { conflict?: unknown }).conflict
              ? ("moved" as const)
              : ("sent" as const);
          },
          (error: Error) => {
            toast(error.message || DUTY_FAILED, "error");
            void read.refetch();
            return "refused" as const;
          },
        );
    },
  };
}

/**
 * A game's duties on Home: each one with who has it, and Set to give it to a player who is in.
 * A Set goes through the offline queue (its own list, since the game screen's queue posts elsewhere) and shows
 * at once, marked as saving until the server answers; the answer, or a fresh read, is what stays.
 */
export function DutiesPanel({
  guild,
  team,
  gameId,
  count,
  beforeStart,
  people,
}: {
  guild: string;
  team: string;
  gameId: string;
  /** How many duties the team has on, known from Home, so the panel holds its height while its read is out. */
  count: number;
  beforeStart: boolean;
  people: Person[];
}) {
  const { read, duties, eligible, nameOf, send } = useDuties({
    guild,
    team,
    gameId,
    people,
  });
  const [choosing, setChoosing] = useState<string | null>(null);

  const numbers = useMemo(
    () => new Map(people.map((person) => [person.id, person.number])),
    [people],
  );

  if (read.error instanceof ApiError && read.error.status === 403) return null;
  if ((read.error || read.isPaused) && !read.data) {
    return (
      <section
        className="player-panel gd-panel gd-duties"
        aria-labelledby="duties-heading"
        data-failed=""
        style={{ "--duty-rows": count } as CSSProperties}
      >
        <header className="gd-panel-head">
          <h3 id="duties-heading">{DUTIES_HEADING}</h3>
        </header>
        <Failure
          error={
            read.error instanceof ApiError && read.error.status !== 0
              ? read.error
              : new Error("You are offline.")
          }
          retry={() => void read.refetch()}
        />
      </section>
    );
  }
  if (!duties) return count ? <Holding count={count} /> : null;
  if (!duties.length) return null;
  const picking =
    beforeStart &&
    duties.find((duty) => duty.mayEdit && duty.duty === choosing);

  return (
    <>
      <section
        className="player-panel gd-panel gd-duties"
        aria-labelledby="duties-heading"
      >
        <header className="gd-panel-head">
          <h3 id="duties-heading">{DUTIES_HEADING}</h3>
        </header>
        <ul className="gd-duty-rows">
          {duties.map((duty) => {
            const { pending, holder } = duty;
            return (
              <li
                key={duty.duty}
                className="gd-duty"
                data-open={holder ? undefined : ""}
                data-pending={pending ? "" : undefined}
              >
                <span className="gd-line-label">{dutyName(duty.duty)}</span>
                <span className="gd-duty-who">
                  {holder ? (
                    <Jersey number={numbers.get(holder)} size={24} />
                  ) : (
                    <span className="gd-duty-gap" aria-hidden />
                  )}
                  <span className="gd-duty-text">
                    {holder ? (
                      <span className="gd-duty-name">{nameOf(holder)}</span>
                    ) : (
                      <span className="gd-open">
                        {duty.skipped ? DUTY_SKIPPED : DUTY_OPEN}
                      </span>
                    )}
                    {pending && (
                      <small className="gd-duty-saving" role="status">
                        <InFlight>{DUTY_SAVING}</InFlight>
                      </small>
                    )}
                  </span>
                </span>
                {beforeStart && duty.mayEdit && (
                  <Button
                    aria-label={`${DUTY_SET} ${dutyName(duty.duty)}`}
                    onClick={() => setChoosing(duty.duty)}
                  >
                    {DUTY_SET}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      {picking && (
        <Picker
          title={dutyName(picking.duty)}
          seats={eligible}
          numbers={numbers}
          holder={picking.holder}
          onChoose={(personId) => {
            setChoosing(null);
            void send(picking, personId);
          }}
          onClose={() => setChoosing(null)}
        />
      )}
    </>
  );
}

/** The panel while its read is out: its heading and one row of the same height for each duty, so nothing below moves when it fills. */
function Holding({ count }: { count: number }) {
  return (
    <section
      className="player-panel gd-panel gd-duties"
      aria-labelledby="duties-heading"
      aria-busy="true"
    >
      <header className="gd-panel-head">
        <h3 id="duties-heading">{DUTIES_HEADING}</h3>
      </header>
      <ul className="gd-duty-rows">
        {Array.from({ length: count }, (_, n) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders
          <li key={n} className="gd-duty" data-waiting="">
            <span className="gd-line-label" aria-hidden />
            <span className="gd-duty-who">{n === 0 && <Pending />}</span>
            <Button aria-hidden tabIndex={-1} disabled>
              {DUTY_SET}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The players who are in, as they were when the sheet opened, so a late read never moves a row under a finger. */
function Picker({
  title,
  seats,
  numbers,
  holder,
  onChoose,
  onClose,
}: {
  title: string;
  seats: Seat[];
  numbers: Map<string, string>;
  holder: string | null;
  onChoose: (personId: string | null) => void;
  onClose: () => void;
}) {
  const [list] = useState(() => [...seats].sort(byName));
  return (
    <Sheet title={title} onClose={onClose}>
      {list.length ? (
        <>
          <p className="gd-duty-told">{DUTY_TOLD}</p>
          <ul className="gd-duty-pick">
            {list.map((seat) => (
              <li key={seat.personId}>
                <button
                  type="button"
                  aria-pressed={seat.personId === holder}
                  onClick={() => onChoose(seat.personId)}
                >
                  <Jersey number={numbers.get(seat.personId)} size={24} />
                  <span>{seat.name}</span>
                  {seat.personId === holder && <Check size={18} aria-hidden />}
                </button>
              </li>
            ))}
            {holder && (
              <li>
                <button
                  type="button"
                  aria-pressed={false}
                  onClick={() => onChoose(null)}
                >
                  <span className="gd-duty-gap" aria-hidden />
                  <span>{DUTY_NOBODY}</span>
                </button>
              </li>
            )}
          </ul>
        </>
      ) : (
        <p className="gd-duty-told">{DUTY_NO_ONE_IN}</p>
      )}
    </Sheet>
  );
}

/** The cached read with one duty's holder replaced by the answer the server gave. */
function holding(
  before: Read,
  duty: string,
  holder: string | null,
  version: number | null,
  skipped: boolean,
): Read {
  const found = before.eligible.find((seat) => seat.personId === holder);
  return {
    ...before,
    duties: before.duties.map((row) =>
      row.duty === duty
        ? {
            ...row,
            version,
            skipped,
            holder: holder
              ? {
                  personId: holder,
                  name: found?.name ?? row.holder?.name ?? "",
                }
              : null,
          }
        : row,
    ),
  };
}

type Tally = ReturnType<typeof playerReliability>["reliability"];

/**
 * A player's record on the team as the server counts it: games answered before the start of those they were asked
 * about, and no-shows of the games they were marked at. Two facts, never a score. A reader who may not see it gets nothing.
 */
export function ReliabilityRows({
  guild,
  team,
  personId,
}: {
  guild: string;
  team: string;
  personId: string;
}) {
  const read = useQuery({
    queryKey: [...todayKey(guild), "reliability", team, personId],
    queryFn: ({ signal }) =>
      get<{ reliability: Tally }>("/api/gameday/bench/reliability", {
        guild,
        values: { team, person: personId },
        signal,
      }),
    retry: false,
  });
  const record = read.data?.reliability;
  if (!record) return null;
  const rows = [
    ...(record.of ? [[ANSWERED, gamesOf(record.answered, record.of)]] : []),
    ...(record.played
      ? [[NO_SHOWS, gamesOf(record.noShows, record.played)]]
      : []),
  ];
  return rows.map(([label, value]) => (
    <div key={label}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  ));
}

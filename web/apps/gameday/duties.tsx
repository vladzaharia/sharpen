import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { type CSSProperties, useMemo, useRef, useState } from "react";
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
  DUTY_TOLD,
  gamesOf,
  NO_SHOWS,
} from "../../../src/copy";
import type {
  duties as dutiesRead,
  playerReliability,
} from "../../../src/team/gameday-bench";
import { ApiError, get, post } from "../../client";
import { Button, Failure, InFlight, Pending, Sheet, toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { todayKey } from "./game-actions";
import { classifyGameday, sendFresh } from "./ops";
import { Jersey } from "./parts";

type Read = ReturnType<typeof dutiesRead> & {
  csrf: string;
  viewer?: { discordId?: string | null };
};
type Duty = Read["duties"][number];
type Held = { duty?: string; holder?: string | null; version?: number | null };
type Seat = Read["eligible"][number];
type Person = { id: string; name: string; number: string };

/** Set or clear one duty of one game; sent to the bench action, replayed by the op's id. */
type DutyOp = {
  action: "set-duty" | "clear-duty";
  team: string;
  game: string;
  duty: string;
  personId: string | null;
  /** The version the sender saw; the server answers with its own holder when the duty has moved on. Absent after an earlier change of the same duty still waits. */
  expectedVersion?: number | null;
};

const dutyName = (duty: string) =>
  DUTY_NAMES[duty as keyof typeof DUTY_NAMES] ?? duty;
const byName = (a: Seat, b: Seat) => a.name.localeCompare(b.name);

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
  people,
}: {
  guild: string;
  team: string;
  gameId: string;
  /** How many duties the team has on, known from Home, so the panel holds its height while its read is out. */
  count: number;
  people: Person[];
}) {
  const client = useQueryClient();
  const key = useMemo(
    () => [...todayKey(guild), "duties", team, gameId],
    [guild, team, gameId],
  );
  const read = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      get<Read>("/api/gameday/bench/duties", {
        guild,
        values: { team, game: gameId },
        signal,
      }),
    refetchOnMount: "always",
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
  });
  const csrf = useRef("");
  if (read.data?.csrf) csrf.current = read.data.csrf;
  const viewer = read.data?.viewer?.discordId ?? "";
  const [choosing, setChoosing] = useState<string | null>(null);

  const offline = useOfflineQueue<unknown>(
    "gameday",
    `${guild}:${viewer}:duties`,
    (payload, opId, signal) =>
      sendFresh(
        () =>
          post(
            "/api/gameday/bench/action",
            guild,
            csrf.current,
            { ...payload, requestId: opId },
            signal,
          ),
        async () => {
          const fresh = await read.refetch();
          if (fresh.data?.csrf) csrf.current = fresh.data.csrf;
        },
      ),
    {
      classify: classifyGameday,
      onResult(op, result) {
        const payload = op.payload as DutyOp;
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
                )
              : before,
          );
        void client.invalidateQueries({ queryKey: key });
      },
      onDrop(_op, error) {
        toast((error as Error).message || DUTY_FAILED, "error");
        void client.invalidateQueries({ queryKey: key });
      },
      onHold(op, error) {
        toast((error as Error).message || DUTY_FAILED, "error");
        void offline.queue.remove([op.opId]);
        void client.invalidateQueries({ queryKey: key });
      },
    },
    Boolean(csrf.current && viewer),
  );

  // What waits to be sent: the newest per duty, so a Set shows at once.
  const waiting = useMemo(() => {
    const held = new Map<string, string | null>();
    for (const op of offline.ops) {
      const payload = op.payload as DutyOp;
      if (payload.game === gameId)
        held.set(
          payload.duty,
          payload.action === "clear-duty" ? null : payload.personId,
        );
    }
    return held;
  }, [offline.ops, gameId]);

  const numbers = useMemo(
    () => new Map(people.map((person) => [person.id, person.number])),
    [people],
  );

  if (read.error && !read.data) {
    // A reader who may not open it (a player, a team that is not theirs) sees no panel at all.
    if (read.error instanceof ApiError && read.error.status === 403)
      return null;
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
  const data = read.data;
  if (!data) return count ? <Holding count={count} /> : null;
  if (!data.duties.length) return null;
  const { duties, eligible } = data;
  const names = new Map(eligible.map((seat) => [seat.personId, seat.name]));
  const nameOf = (id: string) =>
    names.get(id) ?? people.find((person) => person.id === id)?.name ?? "";
  const picking = duties.find((duty) => duty.duty === choosing);

  const send = (duty: Duty, personId: string | null) => {
    setChoosing(null);
    void offline.queue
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
  };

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
            const pending = waiting.has(duty.duty);
            const holder = pending
              ? (waiting.get(duty.duty) ?? null)
              : (duty.holder?.personId ?? null);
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
                      <span className="gd-open">{DUTY_OPEN}</span>
                    )}
                    {pending && (
                      <small className="gd-duty-saving" role="status">
                        <InFlight>{DUTY_SAVING}</InFlight>
                      </small>
                    )}
                  </span>
                </span>
                {duty.mayEdit && (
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
          holder={
            waiting.has(picking.duty)
              ? (waiting.get(picking.duty) ?? null)
              : (picking.holder?.personId ?? null)
          }
          onChoose={(personId) => send(picking, personId)}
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
): Read {
  const found = before.eligible.find((seat) => seat.personId === holder);
  return {
    ...before,
    duties: before.duties.map((row) =>
      row.duty === duty
        ? {
            ...row,
            version,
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

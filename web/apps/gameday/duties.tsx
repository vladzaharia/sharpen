import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, MessageSquare } from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { Foot, Group, ListRow, Plate, RowList } from "../../../packages/ui/src";
import {
  ANSWERED,
  DUTIES_HEADING,
  DUTY_FAILED,
  DUTY_NAMES,
  DUTY_NO_ONE_IN,
  DUTY_NOBODY,
  DUTY_OPEN,
  DUTY_SAVING,
  DUTY_SKIPPED,
  DUTY_UNSKIP,
  dutyTold,
  dutyTurnsOf,
  gamesOf,
  NO_SHOWS,
} from "../../../src/copy";
import { monthDay } from "../../../src/core/game-clock";
import type {
  duties as dutiesRead,
  playerReliability,
} from "../../../src/team/gameday-bench";
import { ApiError, get } from "../../client";
import { Task } from "../../shell/side";
import { Button, Failure, InFlight, Pending, toast } from "../../ui";
import { useOfflineQueue } from "../queue";
import { readFailure, retryRead } from "./data";
import { dutySign } from "./day/glyphs";
import { firstName, markLetter } from "./day/words";
import { todayKey } from "./game-actions";
import { classifyGameday } from "./ops";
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
type Person = {
  id: string;
  name: string;
  number: string;
  mark?: "captain" | "alternate" | null;
};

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

/** What became of a duty given away: somebody else may have been first, and the server may refuse. */
type Given =
  | { state: "sent" | "queued" }
  | { state: "moved"; holder: string | null }
  | { state: "refused"; words: string };

export const dutyName = (duty: string) =>
  DUTY_NAMES[duty as keyof typeof DUTY_NAMES] ?? duty;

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
    /** Give it to somebody, or to nobody, and hear what became of it. */
    give(
      duty: Pick<Duty, "duty" | "version">,
      personId: string | null,
    ): Promise<Given> {
      return offline.queue
        .send({
          action: personId ? "set-duty" : "clear-duty",
          team,
          game: gameId,
          duty: duty.duty,
          personId,
          ...(waiting.has(duty.duty) ? {} : { expectedVersion: duty.version }),
        } satisfies DutyOp)
        .then(
          (answer): Given => {
            if (answer === undefined) return { state: "queued" };
            const { conflict } = answer as { conflict?: { current?: Held } };
            return conflict
              ? { state: "moved", holder: conflict.current?.holder ?? null }
              : { state: "sent" };
          },
          (error: Error): Given => {
            void read.refetch();
            return { state: "refused", words: error.message || DUTY_FAILED };
          },
        );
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

type Duties = ReturnType<typeof useDuties>;
type Shown = NonNullable<Duties["duties"]>[number];

/** The duty inside a sentence: "water", "the score". */
export const dutyWord = (duty: string) =>
  duty === "scorekeeper" ? "the score" : dutyName(duty).toLowerCase();
/** Who has it now, as a sentence. */
export const heldWords = (duty: string, holder: string) =>
  holder
    ? `${firstName(holder)} has ${dutyWord(duty)}`
    : `${duty === "scorekeeper" ? "The score" : dutyName(duty)} is open`;

/**
 * Gives a duty away and says so once the server has: with Undo, which goes by the duty as it stands when it is
 * pressed. `moved` hears that somebody else was first. Answers with the server's words when it refuses.
 */
export function useGiving(
  all: Duties,
  moved: (duty: string, holder: string) => void,
) {
  const latest = useRef(all);
  latest.current = all;
  const choose = async (
    { duty }: Pick<Shown, "duty">,
    to: string | null,
    undoing = false,
  ): Promise<string | null> => {
    const { duties, give, nameOf } = latest.current;
    const now = duties?.find((row) => row.duty === duty);
    if (!now) return DUTY_FAILED;
    const before = now.holder;
    const answer = await give(now, to);
    if (answer.state === "refused") {
      if (undoing) toast(answer.words, "error");
      return answer.words;
    }
    if (answer.state === "moved")
      moved(duty, answer.holder ? nameOf(answer.holder) : "");
    if (answer.state === "sent")
      toast(
        heldWords(duty, to ? nameOf(to) : ""),
        "success",
        undoing
          ? undefined
          : { undo: () => void choose({ duty }, before, true) },
      );
    return null;
  };
  return choose;
}

/** Who has it: everybody who is in, whose turn it is first and those with a duty that night last. Pressing a name gives it to him. */
export function GiveDuty({
  duty,
  day,
  zone,
  all,
  people,
  choose,
  onClose,
}: {
  duty: Shown;
  day?: string;
  zone?: string;
  all: Duties;
  people: readonly Person[];
  choose: ReturnType<typeof useGiving>;
  onClose: () => void;
}) {
  // As it was when the pane opened, so a late read never moves a row under a finger.
  const [list] = useState(() => {
    const turns = new Map(
      all.read.data?.turns.map((one) => [one.personId, one]),
    );
    return all.eligible
      .map((seat) => ({
        ...seat,
        turns: turns.get(seat.personId)?.turns ?? 0,
        last: turns.get(seat.personId)?.last ?? null,
        other: all.duties?.find(
          (row) => row.duty !== duty.duty && row.holder === seat.personId,
        )?.duty,
      }))
      .sort(
        (a, b) =>
          Number(!!a.other) - Number(!!b.other) ||
          Number(b.personId === duty.next) - Number(a.personId === duty.next) ||
          a.turns - b.turns ||
          (a.last ?? 0) - (b.last ?? 0) ||
          a.name.localeCompare(b.name),
      );
  });
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState<{
    to: string | null;
    words: string;
  }>();
  const give = async (to: string | null) => {
    setRefused(undefined);
    setSending(true);
    const words = await choose(duty, to);
    setSending(false);
    if (words) setRefused({ to, words });
    else onClose();
  };
  const row = (
    to: string | null,
    sign: ReactNode,
    name: string,
    small?: string,
  ) => (
    <li key={to ?? "nobody"}>
      <button
        type="button"
        aria-pressed={to === duty.holder}
        disabled={sending}
        onClick={() => (to === duty.holder ? onClose() : void give(to))}
      >
        {sign}
        <span>
          <b>{name}</b>
          {small && <small>{small}</small>}
        </span>
      </button>
      {refused && refused.to === to && (
        <p role="alert">
          <CircleAlert aria-hidden /> {refused.words}
        </p>
      )}
    </li>
  );
  return (
    <Task
      title={`Who has ${dutyWord(duty.duty)}?`}
      fact={day}
      onClose={onClose}
      footer={
        <Foot>
          <Button
            size="big"
            wide
            disabled={sending}
            onClick={async () => {
              setSending(true);
              const answer = await all.skip(duty, !duty.skipped);
              setSending(false);
              if (answer !== "refused") onClose();
            }}
          >
            {duty.skipped ? DUTY_UNSKIP : "Skip this game"}
          </Button>
        </Foot>
      }
    >
      {list.length ? (
        <>
          {list.every(({ told }) => told) && (
            <p className="gd-give__told">
              <MessageSquare aria-hidden /> {dutyTold("They")}
            </p>
          )}
          <ul className="gd-give">
            {list.map((seat) => {
              const person = people.find((one) => one.id === seat.personId);
              return row(
                seat.personId,
                <Plate
                  number={person?.number}
                  letter={markLetter(person?.mark)}
                  size={38}
                />,
                seat.name,
                seat.other
                  ? `Has ${dutyWord(seat.other)}`
                  : dutyTurnsOf(
                      seat.turns,
                      seat.last && zone && monthDay(seat.last, zone),
                    ),
              );
            })}
            {duty.holder &&
              row(null, <Plate state="open" size={38} />, DUTY_NOBODY)}
          </ul>
        </>
      ) : (
        <p className="gd-give__told">{DUTY_NO_ONE_IN.replace(/\.$/, "")}</p>
      )}
    </Task>
  );
}

/** A game's duties among its details: who has each, and a press to give it. */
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
  /** How many duties the team has on, known from Home, so the list holds its height while its read is out. */
  count: number;
  beforeStart: boolean;
  people: Person[];
}) {
  const all = useDuties({ guild, team, gameId, people });
  const { read, duties, nameOf } = all;
  const [picked, setPicked] = useState<string | null>(null);
  const choose = useGiving(all, (duty, holder) =>
    toast(heldWords(duty, holder), "neutral"),
  );
  if (read.error instanceof ApiError && read.error.status === 403) return null;
  if (duties ? !duties.length : !count) return null;
  const failed = (read.error || read.isPaused) && !read.data;
  const giving =
    beforeStart && duties?.find((duty) => duty.mayEdit && duty.duty === picked);
  return (
    <>
      <Group name={DUTIES_HEADING}>
        {failed ? (
          <Failure
            error={readFailure(read.error, !read.isPaused)}
            retry={() => void read.refetch()}
          />
        ) : duties ? (
          <RowList label={DUTIES_HEADING} cells={{ lead: true, fact: true }}>
            {duties.map((duty) => {
              const person = people.find((one) => one.id === duty.holder);
              return (
                <ListRow
                  key={duty.duty}
                  lead={dutySign(duty.duty)}
                  name={dutyName(duty.duty)}
                  meta={
                    duty.holder
                      ? nameOf(duty.holder)
                      : duty.skipped
                        ? DUTY_SKIPPED
                        : DUTY_OPEN
                  }
                  fact={
                    duty.pending ? (
                      <InFlight>{DUTY_SAVING}</InFlight>
                    ) : (
                      duty.holder && <Plate number={person?.number} size={34} />
                    )
                  }
                  open={
                    beforeStart && duty.mayEdit ? (
                      <button
                        type="button"
                        onClick={() => setPicked(duty.duty)}
                      />
                    ) : undefined
                  }
                />
              );
            })}
          </RowList>
        ) : (
          <div className="gd-duties-hold" data-rows={count}>
            <Pending />
          </div>
        )}
      </Group>
      {giving && (
        <GiveDuty
          duty={giving}
          all={all}
          people={people}
          choose={choose}
          onClose={() => setPicked(null)}
        />
      )}
    </>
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

import type { Env } from "../env";
import { type Deletion, poolsOf } from "../server-deletion";
import { type NotedClaim, releaseNoted } from "../team/ask-claims";
import { holdsStale } from "../team/coaching/record/bodies";
import { holdsAgain } from "../team/coaching/record/making";
import type { Removal } from "./api";
import type { KindCount } from "./look";
import { clearAgain, Left } from "./store";

/**
 * What a removal does after the one change to the store. In this order; each step can run twice, the row moves
 * on only after it succeeded, and a failure waits an hour.
 */
const STEPS = [
  "asks",
  "pools",
  "directory",
  "record",
  "proof",
  "done",
] as const;
type Step = (typeof STEPS)[number];
const RETRY_MS = 3600_000;

type Row = {
  id: string;
  operator: string;
  at: number;
  count: number;
  /** `store` when the change has just ended. */
  step: Step;
  ids: string | null;
  /** Their hours at the ledgers that this server held. */
  claims: string | null;
  /** What the last search still found, by kind. */
  remains: string | null;
};

export type RemovalHost = {
  storage: DurableObjectStorage;
  env: Env;
  serverId: string;
};

const RUN: Record<
  Exclude<Step, "done">,
  (host: RemovalHost, row: Row, ids: string[]) => unknown
> = {
  // By name: what they hold through other servers stays.
  asks: ({ env }, { claims }) =>
    releaseNoted(env, JSON.parse(claims ?? "[]") as NotedClaim[]),
  async pools({ storage, env, serverId }, _, ids) {
    for (const pool of poolsOf(storage, serverId))
      await env.EQUIPMENT_POOLS.getByName(pool).forgetPeople(serverId, ids);
  },
  directory: ({ env, serverId }, _, ids) =>
    env.WORKSHOPS.getByName("member-directory").platformForgetAudit(
      serverId,
      ids,
    ),
  record: ({ env, serverId }, { id, operator, at, count }) =>
    env.WORKSHOPS.getByName("member-directory").platformRemovedPerson({
      operatorId: operator,
      guildId: serverId,
      removal: id,
      records: count,
      at: at * 1000,
    }),
  proof({ storage }, _, ids) {
    clearAgain(storage, ids);
    // The files are not in the store: the server's alarm takes them away.
    if (holdsStale(storage.sql)) throw new Left(["hone_bodies"]);
    if (holdsAgain(storage.sql)) throw new Left(["hone_replay_cleanup"]);
  },
};

/** A store without the team part has no table for removals. */
const rows = (sql: SqlStorage, where: string, ...values: string[]) =>
  sql.exec("SELECT 1 FROM sqlite_schema WHERE name='person_removals'").toArray()
    .length
    ? sql
        .exec<Row>(
          `SELECT * FROM person_removals WHERE ${where} ORDER BY at,rowid`,
          ...values,
        )
        .toArray()
    : [];

/** The hour a failed removal waits is kept beside its row. */
const waitKey = (id: string) => `removal-wait:${id}`;

/** When a removal next has something to do. The server's own deletion takes the row with the store. */
export function removalWake({
  sql,
  kv,
}: DurableObjectStorage): number | undefined {
  if (kv.get<Deletion>("deletion")?.step) return;
  const times = rows(sql, "step<>'done'").map(
    ({ id }) => kv.get<number>(waitKey(id)) ?? Date.now(),
  );
  return times.length ? Math.min(...times) : undefined;
}

export async function continueRemovals(host: RemovalHost) {
  const { sql, kv } = host.storage;
  if (kv.get<Deletion>("deletion")?.step) return;
  for (const row of rows(sql, "step<>'done'")) {
    if ((kv.get<number>(waitKey(row.id)) ?? 0) > Date.now()) continue;
    let step = row.step;
    const ids = JSON.parse(row.ids ?? "[]") as string[];
    try {
      while (step !== "done") {
        await RUN[step](host, row, ids);
        step = STEPS[STEPS.indexOf(step) + 1] as Step;
        sql.exec(
          step === "done"
            ? "UPDATE person_removals SET step=?,ids=NULL,claims=NULL,remains=NULL WHERE id=?"
            : "UPDATE person_removals SET step=? WHERE id=?",
          step,
          row.id,
        );
      }
      kv.delete(waitKey(row.id));
    } catch (error) {
      if (error instanceof Left)
        sql.exec(
          "UPDATE person_removals SET remains=? WHERE id=?",
          JSON.stringify(error.counts()),
          row.id,
        );
      console.error(
        JSON.stringify({
          event: "person_removal_waits",
          step,
          ...(error instanceof Left
            ? { table: error.tables[0] || "the stored keys" }
            : {}),
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
      kv.put(waitKey(row.id), Date.now() + RETRY_MS);
    }
  }
}

/** What the page reads while the outside steps run. The first search came out clean, or there would be no row. */
export function removalOf(sql: SqlStorage, id: string): Removal | undefined {
  const [row] = rows(sql, "id=?", id);
  if (!row) return;
  const remains = JSON.parse(row.remains ?? "[]") as KindCount[];
  return {
    id: row.id,
    name: "",
    records: row.count,
    left: remains.reduce((sum, { count }) => sum + count, 0),
    kinds: remains.map(({ kind }) => kind),
    step: row.step,
  };
}

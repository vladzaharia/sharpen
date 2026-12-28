import { isMutationId } from "../../core/ledger";
import { checkFilmCredits, filmCharge } from "../../credits/film";
import type { Env } from "../../env";
import { InputError } from "../../errors";
import { BudgetError, debitStaging, quoteBudget } from "./budget";
import { LongFilmError, likelyRinkFilmMinutes } from "./budget-pricing";
import { expectVideo } from "./evidence";
import { filmLimited } from "./film-standing";
import {
  type Camera,
  cameraBudget,
  cameraInput,
  cameraPermission,
  HELD_FOR,
} from "./goalie-camera";
import { filmReady, mediaPermission, uploadPath } from "./resources";
import { PART_SIZE, SOURCE_LIMIT } from "./staging";
import type { RunRequest } from "./video-api";
import type { CoachingActor } from "./view";

export { PART_SIZE, SOURCE_LIMIT };
export const SOURCE_AGE = 12 * 3600;
// A player's share of the team's upload window: a third, so two more can still send theirs.
const PLAYER_FILES = 12;
const PLAYER_BYTES = SOURCE_LIMIT;
type Sql = Pick<SqlStorage, "exec">;
type State =
  | "starting"
  | "open"
  | "writing"
  | "finishing"
  | "complete"
  | "aborted"
  | "failed";
type Row = {
  id: string;
  bytes: number;
  upload: string | null;
  parts: string;
  goalie_camera: string | null;
  held: string | null;
  completed: number | null;
  job: string | null;
  level: RunRequest["level"] | null;
  state: State | null;
};
type Ticket = { id: string; key: string; uploadId: string; part: number };
type Start = { id: string; chunk: number; stagingMicros: number };
export type UploadReply = { ticket: Ticket } | Start | { ok: true };

const failures = {
  start: "Couldn’t start the upload.",
  finish: "Couldn’t finish the upload.",
  abort: "Couldn’t remove the upload.",
};

export class UploadError extends InputError {
  constructor(readonly code: keyof typeof failures) {
    super(failures[code]);
    this.name = "UploadError";
  }
}

function transition(sql: Sql, id: string, from: State, to: State) {
  const changed = sql.exec(
    "UPDATE hone_budget_staging SET state=? WHERE id=? AND state=?",
    to,
    id,
    from,
  );
  if (!changed.rowsWritten) throw new BudgetError("conflict");
}

function current(
  sql: Sql,
  a: CoachingActor,
  id: unknown,
  camera = false,
  receipt = false,
) {
  expectVideo(isMutationId(id));
  const row = sql
    .exec<Row>(
      `SELECT u.id,u.bytes,u.upload,u.parts,u.completed,u.job,u.goalie_camera,u.held,s.level,s.state
       FROM hone_uploads u LEFT JOIN hone_budget_staging s ON s.id=u.id AND s.team_id=u.team_id
       WHERE u.id=? AND u.team_id=? AND u.owner=? AND u.created>=?`,
      id,
      a.teamId,
      a.userId,
      a.now - SOURCE_AGE,
    )
    .toArray()[0];
  expectVideo(
    row &&
      (!row.job || (camera && receipt && row.job === id)) &&
      !!row.goalie_camera === camera,
    "Upload unavailable.",
  );
  if (row.goalie_camera) {
    cameraPermission(sql, a);
    const source = JSON.parse(row.goalie_camera) as Camera;
    expectVideo(
      source.staff === a.staff && (a.staff || source.personId === a.personId),
      "Upload unavailable.",
    );
  }
  return row;
}

export function checkedBytes(
  sql: Sql,
  a: CoachingActor,
  id: unknown,
  level: RunRequest["level"],
  camera = false,
) {
  const row = current(sql, a, id, camera);
  expectVideo(row.completed, "Finish uploading first.");
  if (row.level && (row.level === "own") !== (level === "own"))
    throw new BudgetError("conflict");
  return row.bytes;
}

export function acceptPart(
  sql: Sql,
  a: CoachingActor,
  id: unknown,
  part: number,
  bytes: number,
  camera = false,
): Ticket {
  const row = current(sql, a, id, camera);
  expectVideo(row.upload && !row.completed);
  const pieces = JSON.parse(row.parts) as R2UploadedPart[];
  expectVideo(
    Number.isSafeInteger(part) &&
      part === pieces.length + 1 &&
      bytes === Math.min(PART_SIZE, row.bytes - (part - 1) * PART_SIZE) &&
      bytes > 0,
    "Upload size changed.",
  );
  return {
    id: row.id,
    key: uploadPath(a.guildId, a.teamId, row.id, !!row.held),
    uploadId: row.upload,
    part,
  };
}

export function receivedPart(
  sql: Sql,
  a: CoachingActor,
  id: string,
  part: R2UploadedPart,
  camera = false,
) {
  const row = current(sql, a, id, camera);
  const pieces = JSON.parse(row.parts) as R2UploadedPart[];
  expectVideo(
    !row.completed &&
      row.upload &&
      (!row.state || row.state === "writing") &&
      part.partNumber === pieces.length + 1 &&
      !!part.etag,
  );
  sql.exec(
    "UPDATE hone_uploads SET parts=? WHERE id=?",
    JSON.stringify([...pieces, part]),
    id,
  );
  if (row.state) transition(sql, id, "writing", "open");
}

type Stale = Pick<Row, "id" | "upload" | "held">;
function prepare(
  storage: DurableObjectStorage,
  a: CoachingActor,
  env: Env,
  body: Record<string, unknown>,
  camera = false,
): { reply: Start; stale?: Stale[]; held?: boolean } {
  const { sql } = storage;
  const { bytes, level, id: requestId, ceiling } = body;
  const { teamId, now, userId } = a;
  expectVideo(
    isMutationId(requestId) &&
      (ceiling === undefined ||
        (typeof ceiling === "number" &&
          Number.isSafeInteger(ceiling) &&
          ceiling >= 0)) &&
      (level === "own" || level === "medium" || level === "deep") &&
      typeof bytes === "number" &&
      Number.isSafeInteger(bytes) &&
      bytes >= 1024 &&
      bytes <= SOURCE_LIMIT,
  );
  expectVideo(camera ? level === "own" : body.camera === undefined);
  const source = camera ? cameraInput(storage, a, body.camera) : undefined;
  const metadata = source ? JSON.stringify(source) : null;
  const prior = sql
    .exec<{ id: string; micros: number }>(
      "SELECT id,micros FROM hone_budget_staging WHERE team_id=? AND request_id=?",
      teamId,
      requestId,
    )
    .toArray()[0];
  if (prior) {
    const row = current(sql, a, prior.id, camera);
    if (row.goalie_camera !== metadata) throw new BudgetError("conflict");
    if (row.bytes !== bytes || (row.level === "own") !== (level === "own"))
      throw new BudgetError("conflict");
    if (ceiling !== undefined && prior.micros > ceiling)
      throw new BudgetError("exceeded");
    if (row.state === "starting") throw new BudgetError("pending");
    expectVideo(
      row.state === "open" ||
        row.state === "writing" ||
        row.state === "complete",
      "Upload unavailable.",
    );
    return {
      reply: { id: row.id, chunk: PART_SIZE, stagingMicros: prior.micros },
    };
  }

  const cutoff = now - SOURCE_AGE;
  const usage = sql
    .exec<{ total: number; files: number; mine: number; own: number }>(
      `SELECT coalesce(sum(bytes),0) total,count(*) files,
        coalesce(sum(bytes) FILTER (WHERE owner=?3),0) mine,count(*) FILTER (WHERE owner=?3) own
       FROM hone_uploads WHERE team_id=?1 AND (created>=?2 OR (held='waiting' AND completed IS NOT NULL AND created>=?4))`,
      teamId,
      cutoff,
      userId,
      now - HELD_FOR,
    )
    .one();
  expectVideo(
    usage.total + bytes <= SOURCE_LIMIT * 3 &&
      usage.files < 36 &&
      (a.staff ||
        (usage.mine + bytes <= PLAYER_BYTES && usage.own < PLAYER_FILES)),
    "Upload limit reached.",
  );
  const id = crypto.randomUUID();
  const stagingMicros = debitStaging(
    sql,
    { teamId, requestId, id, level, bytes, ceiling },
    now,
    filmReady(env),
  );
  // Check the whole review before asking for any bytes. Admission checks
  // again at completion, since another game may have spent capacity.
  // A held clip spends no credits until a Captain says yes.
  if (source) {
    if (source.seconds > likelyRinkFilmMinutes * 60 && filmLimited(sql, a))
      throw new LongFilmError("upload", true);
    const quote = quoteBudget(
      sql,
      cameraBudget(a, id, source),
      now,
      filmReady(env),
    );
    if (!source.held)
      checkFilmCredits(
        sql,
        a,
        filmCharge(a, quote, { kind: "goalie", goalieSeconds: source.seconds }),
        false,
      );
  }
  sql.exec(
    "INSERT INTO hone_uploads(id,team_id,owner,created,bytes,parts,goalie_camera,held) VALUES(?,?,?,?,?,'[]',?,?)",
    id,
    teamId,
    userId,
    now,
    bytes,
    metadata,
    source?.held ? "waiting" : null,
  );

  // Leave claimed objects to the runner. Claim a bounded batch of expired
  // unclaimed sources once. The R2 lifecycle covers crashes and cleanup errors.
  sql.exec(
    "DELETE FROM hone_uploads WHERE team_id=? AND job IS NOT NULL AND created<?",
    teamId,
    cutoff,
  );
  const stale = sql
    .exec<Stale>(
      `DELETE FROM hone_uploads WHERE id IN (
       SELECT id FROM hone_uploads WHERE team_id=?1 AND job IS NULL AND created<?2
         AND (held IS NULL OR created<?3) ORDER BY created LIMIT 8
     ) RETURNING id, upload, held`,
      teamId,
      cutoff,
      // Kept a second week, so that the goalie reads that it was not confirmed.
      now - 2 * HELD_FOR,
    )
    .toArray();
  return {
    reply: { id, chunk: PART_SIZE, stagingMicros },
    stale,
    held: !!source?.held,
  };
}

async function cleanup(bucket: R2Bucket, a: CoachingActor, stale: Stale[]) {
  if (!stale.length) return;
  const keys = stale.map(({ id, held }) =>
    uploadPath(a.guildId, a.teamId, id, !!held),
  );
  await Promise.allSettled(
    stale.map(async ({ upload }, i) => {
      const key = keys[i];
      if (upload && key)
        await bucket.resumeMultipartUpload(key, upload).abort();
    }),
  );
  await bucket.delete(keys).catch(() => {});
}

async function start(
  storage: DurableObjectStorage,
  a: CoachingActor,
  env: Env,
  body: Record<string, unknown>,
  camera = false,
) {
  const { sql } = storage;
  const { reply, stale, held } = storage.transactionSync(() =>
    prepare(storage, a, env, body, camera),
  );
  if (!stale) return reply;
  const { id } = reply;
  await cleanup(env.HONE_FILM, a, stale);
  try {
    const active = await env.HONE_FILM.createMultipartUpload(
      uploadPath(a.guildId, a.teamId, id, held),
      {
        httpMetadata: {
          contentType: "application/octet-stream",
          cacheControl: "private, no-store",
        },
      },
    );
    storage.transactionSync(() => {
      sql.exec(
        "UPDATE hone_uploads SET upload=? WHERE id=?",
        active.uploadId,
        id,
      );
      transition(sql, id, "starting", "open");
    });
    return reply;
  } catch {
    transition(sql, id, "starting", "failed");
    throw new UploadError("start");
  }
}

export async function uploadOperation(
  storage: DurableObjectStorage,
  a: CoachingActor,
  env: Env,
  body: Record<string, unknown>,
  camera = false,
): Promise<UploadReply> {
  const sql = storage.sql;
  if (camera) cameraPermission(sql, a);
  else mediaPermission(sql, a);
  const { action, id } = body;
  if (action === "start") return start(storage, a, env, body, camera);
  if (action === "part") {
    return storage.transactionSync(() => {
      const ticket = acceptPart(
        sql,
        a,
        id,
        Number(body.part),
        Number(body.bytes),
        camera,
      );
      // A lost receipt cannot be distinguished from an attempted R2 write.
      // Never reissue the same ticket. Abort or expiry handles the upload.
      transition(sql, ticket.id, "open", "writing");
      return { ticket };
    });
  }
  expectVideo(action === "finish" || action === "abort");
  const row = current(sql, a, id, camera, action === "finish");
  if (
    (row.completed && action === "finish") ||
    (row.state === "aborted" && action === "abort")
  )
    return { ok: true };
  expectVideo(row.upload && !row.completed);
  const key = uploadPath(a.guildId, a.teamId, row.id, !!row.held);
  if (action === "abort") {
    const { state } = row;
    expectVideo(state === "open" || state === "writing" || state === "failed");
    storage.transactionSync(() => {
      transition(sql, row.id, state, "aborted");
      sql.exec(
        "UPDATE hone_uploads SET upload=NULL,parts='[]' WHERE id=?",
        row.id,
      );
    });
    try {
      await env.HONE_FILM.resumeMultipartUpload(key, row.upload).abort();
    } catch {
      // Cancellation is terminal even if R2 loses the acknowledgement.
      throw new UploadError("abort");
    }
  } else {
    const pieces = JSON.parse(row.parts) as R2UploadedPart[];
    expectVideo(
      row.state === "open" &&
        pieces.length === Math.ceil(row.bytes / PART_SIZE),
      "The recording is incomplete.",
    );
    transition(sql, row.id, "open", "finishing");
    try {
      const object = await env.HONE_FILM.resumeMultipartUpload(
        key,
        row.upload,
      ).complete(pieces);
      expectVideo(object.size === row.bytes, "The recording is incomplete.");
      storage.transactionSync(() => {
        sql.exec(
          "UPDATE hone_uploads SET completed=?,upload=NULL,parts='[]' WHERE id=?",
          a.now,
          row.id,
        );
        transition(sql, row.id, "finishing", "complete");
      });
    } catch {
      transition(sql, row.id, "finishing", "failed");
      throw new UploadError("finish");
    }
  }
  return { ok: true };
}

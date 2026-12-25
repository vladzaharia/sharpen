import { hex } from "../../bytes";
import { sha256Hex } from "../../sha256";
import { clearFilm, stillsWait } from "./replay-transfer";
import { archivePrefix } from "./replays";
import type { VideoDispatch } from "./video-api";

/** What made one review, and what is kept of its doubts. */
export type RunReceipt = {
  versions: Record<string, string> | null;
  settings: string;
  commit: string | null;
  seconds: number;
  evidence: "stored" | "missing" | "none";
  files: number;
  bytes: number;
  digest: string | null;
};
type Sql = Pick<SqlStorage, "exec">;
type EvidenceFile = { name: string; bytes: number; sha256: string };

export const evidenceFiles = 32;
export const evidenceBytes = 512 * 1024;
// The one shape a file may have. `video/processor/evidence.py` writes it.
const columns: Record<string, string> = {
  select:
    "clip input angle start end at score quality route offered outcome published",
  review:
    "clip reader phase quality relevance event eventConfidence eventFrames",
  reads:
    "clip reader side metric before decision after observed confidence sideConfidence number sweater numberConfidence kit unit digits",
  control: "clip reader view at state same carrier number sweater visible",
  "clip-tracks": "clip track first last seen side number color withheld",
  tracks: "input track first last seen quality number color withheld",
};
const words = new Set(
  "clip angle route outcome phase event side metric observed state track withheld".split(
    " ",
  ),
);
const sha = /^[0-9a-f]{64}$/;
const model = /^[a-z0-9][a-z0-9.-]{0,39}$/;
const versionParts: Record<string, RegExp> = {
  finder: sha,
  numbers: sha,
  prompts: sha,
  topics: sha,
  rules: sha,
  reader: model,
  checker: model,
};
const whole = (n: unknown, max: number): n is number =>
  Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= max;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function validVersions(value: unknown): value is Record<string, string> {
  if (!record(value)) return false;
  return (
    ["prompts", "topics", "rules", "reader", "checker"].every(
      (k) => k in value,
    ) &&
    Object.entries(value).every(
      ([k, v]) =>
        Object.hasOwn(versionParts, k) &&
        typeof v === "string" &&
        versionParts[k]?.test(v),
    )
  );
}

export function validEvidenceList(value: unknown): value is EvidenceFile[] {
  return (
    Array.isArray(value) &&
    value.length <= evidenceFiles &&
    new Set(value.map((f) => f?.name)).size === value.length &&
    value.every(
      (f) =>
        record(f) &&
        Object.keys(f).length === 3 &&
        typeof f.name === "string" &&
        partOf(f.name) !== undefined &&
        whole(f.bytes, evidenceBytes) &&
        f.bytes > 0 &&
        typeof f.sha256 === "string" &&
        sha.test(f.sha256),
    )
  );
}
function partOf(name: string) {
  const part = /^([a-z]+(?:-[a-z]+)?)-(?:\d|[12]\d|3[01])$/.exec(name)?.[1];
  return part && Object.hasOwn(columns, part) ? part : undefined;
}

// A word is short and never only digits, so it cannot be an account's id.
const cell = (value: unknown, column: string) =>
  value === null ||
  typeof value === "boolean" ||
  (typeof value === "number" &&
    Number.isFinite(value) &&
    Math.abs(value) <= 1e9) ||
  (typeof value === "string" &&
    words.has(column) &&
    /^(?!\d+$)[a-zA-Z0-9_-]{1,80}$/.test(value)) ||
  (Array.isArray(value) &&
    value.length <= 32 &&
    value.every((n) => whole(n, 1000)));

export function validEvidence(name: string, value: unknown) {
  const part = partOf(name);
  if (!part || !record(value) || Object.keys(value).length !== 4) return false;
  const names = columns[part]?.split(" ") ?? [];
  return (
    value.format === 1 &&
    value.part === part &&
    JSON.stringify(value.columns) === JSON.stringify(names) &&
    Array.isArray(value.rows) &&
    value.rows.length > 0 &&
    value.rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length === names.length &&
        row.every((v, i) => cell(v, names[i] ?? "")),
    )
  );
}

/** The choices a review ran with, without its game, players or credentials. */
export const settingsHash = ({ level, quote, request }: VideoDispatch) =>
  sha256Hex(
    new TextEncoder().encode(
      JSON.stringify([
        quote.protocol,
        level,
        quote.profile ?? null,
        quote.clips,
        !!quote.upgrade,
        !!request.goalieCamera,
        !!request.sessionId,
      ]),
    ),
  );

const evidencePrefix = (
  guild: string,
  team: string,
  job: string,
  own: boolean,
) => `${archivePrefix(guild, team, job, own)}evidence/`;

/** Copies the listed files beside the film. Never throws: a review that is
 * paid for is published without them. `staged` hears of each key before it is written. */
export async function copyEvidence(
  bucket: R2Bucket,
  fetch: (path: string, init?: RequestInit) => Promise<Response>,
  job: VideoDispatch,
  listed: unknown,
  staged: (key: string) => void,
): Promise<Pick<RunReceipt, "evidence" | "files" | "bytes" | "digest">> {
  const empty = { files: 0, bytes: 0, digest: null };
  if (!validEvidenceList(listed)) return { evidence: "missing", ...empty };
  if (!listed.length) return { evidence: "none", ...empty };
  const prefix = evidencePrefix(
    job.guildId,
    job.teamId,
    job.id,
    job.level === "own",
  );
  const written: string[] = [];
  try {
    // One wait for all of them.
    const signal = AbortSignal.timeout(stillsWait);
    for (const { name, bytes, sha256 } of listed) {
      const file = await fetch(`/evidence/${name}`, { signal });
      if (
        file.status !== 200 ||
        file.headers.get("Content-Length") !== String(bytes)
      ) {
        await file.body?.cancel();
        throw new Error("Unexpected evidence");
      }
      const body = await file.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", body);
      if (
        body.byteLength !== bytes ||
        hex(new Uint8Array(digest)) !== sha256 ||
        !validEvidence(name, JSON.parse(new TextDecoder().decode(body)))
      )
        throw new Error("Unexpected evidence");
      const key = `${prefix}${name}.json`;
      staged(key);
      written.push(key);
      await bucket.put(key, body, {
        httpMetadata: {
          contentType: "application/json",
          cacheControl: "private, no-store",
        },
      });
    }
  } catch {
    // What cannot be cleared now goes with the film.
    await clearFilm(bucket, written).catch(() => {});
    return { evidence: "missing", ...empty };
  }
  return {
    evidence: "stored",
    files: listed.length,
    bytes: listed.reduce((sum, f) => sum + f.bytes, 0),
    digest: sha256Hex(
      new TextEncoder().encode(
        JSON.stringify(listed.map((f) => [f.name, f.sha256])),
      ),
    ),
  };
}

/** Written with the review itself. One from an older runner has no receipt. */
export function saveRun(
  sql: Sql,
  job: { id: string; kind: string },
  mode: "film" | "reread",
  receipt: RunReceipt | undefined,
  now: number,
) {
  sql.exec(
    `INSERT OR REPLACE INTO hone_runs(job,mode,kind,versions,settings,commit_sha,seconds,evidence,files,bytes,digest,at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    job.id,
    mode,
    job.kind,
    receipt?.versions ? JSON.stringify(receipt.versions) : null,
    receipt?.settings ?? null,
    receipt?.commit ?? null,
    receipt?.seconds ?? 0,
    receipt?.evidence ?? "missing",
    receipt?.files ?? 0,
    receipt?.bytes ?? 0,
    receipt?.digest ?? null,
    now,
  );
}

/** On request, before the rows that lead here change: what was kept beside the
 * film of every review this person was matched in, and their place in each play. */
export async function forgetRuns(
  sql: Sql,
  bucket: R2Bucket,
  guild: string,
  person: string,
) {
  if (
    !sql
      .exec(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='hone_runs'",
      )
      .toArray().length
  )
    return;
  const runs = sql
    .exec<{ id: string; team_id: string; level: string }>(
      `SELECT DISTINCT j.id,j.team_id,j.level FROM hone_runs r JOIN hone_jobs j ON j.id=r.job
       JOIN hone_numbers n ON n.job=j.id WHERE n.person_id=? AND r.evidence<>'none'`,
      person,
    )
    .toArray();
  for (const { id, team_id, level } of runs) {
    const prefix = evidencePrefix(guild, team_id, id, level === "own");
    const { objects } = await bucket.list({ prefix });
    // A refused delete leaves the row, so the next request finds it again.
    if (objects.length) await bucket.delete(objects.map((o) => o.key));
    sql.exec(
      "UPDATE hone_runs SET evidence='none',files=0,bytes=0,digest=NULL WHERE job=?",
      id,
    );
  }
  sql.exec(
    `UPDATE hone_reads SET role='unknown' FROM hone_clips c JOIN hone_numbers n ON n.job=c.job
     WHERE c.id=hone_reads.clip AND n.person_id=? AND hone_reads.jersey=n.number+100*n.color`,
    person,
  );
}

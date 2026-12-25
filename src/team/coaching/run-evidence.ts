import weights from "../../../video/weights.json";
import { hex } from "../../bytes";
import { sha256Hex } from "../../sha256";
import { filmFolder, forgottenIn } from "./forgotten";
import { stillsWait } from "./replay-transfer";
import { archivePrefix, historyPrefix } from "./replays";
import { sameSession } from "./scrimmage-conflicts";
import type { ScrimmageReport } from "./scrimmage-types";
import { hasRecording } from "./storage";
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
/** Marks an outbox row that clears a job's evidence and leaves its film. */
export const evidenceTarget = "/evidence";
const clipDays = 30;
// The one shape a file may have. `video/processor/evidence.py` writes it.
const columns: Record<string, string> = {
  select:
    "clip input angle start end at score quality route offered outcome published",
  review:
    "clip reader phase quality relevance event eventConfidence eventFrames",
  reads:
    "clip reader side metric before decision after observed confidence sideConfidence number sweater numberConfidence kit unit digits",
  control: "clip reader view at state same carrier number sweater visible",
  "clip-tracks": "clip track first last seen side number color",
  tracks: "input track first last seen quality number color",
  // The last file says what the limit left out.
  cut: "part kept files",
};
const words = new Set(
  "part angle route outcome phase event side metric observed state".split(" "),
);
const ids: Record<string, RegExp> = {
  clip: /^(?:rink|goalie)-\d{1,3}-\d{1,9}-[0-9a-f]{16}$/,
  track: /^t\d{1,3}-\d{1,9}$/,
};
const sha = /^[0-9a-f]{64}$/;
const model = /^[a-z0-9][a-z0-9.-]{0,39}$/;
const versionParts: Record<string, RegExp> = {
  // Every part the store may hand a model to, as weights.json names them.
  ...Object.fromEntries(Object.keys(weights).map((part) => [part, sha])),
  // The number reader that reached its time and read no further.
  "numbers-stopped": sha,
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
    (ids[column]?.test(value) ??
      (words.has(column) && /^(?!\d+$)[a-zA-Z0-9_-]{1,80}$/.test(value)))) ||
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

export const evidencePrefix = (
  guild: string,
  team: string,
  job: string,
  own: boolean,
) => `${archivePrefix(guild, team, job, own)}evidence/`;

/** Copies the listed files beside the film. Never throws: a review that is
 * paid for is published without them. `staged` hears of each key before it is
 * written, and the caller clears those when the answer is not "stored". */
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
  const digests: [string, string][] = [];
  let total = 0;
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
      if (body.byteLength !== bytes || hex(new Uint8Array(digest)) !== sha256)
        throw new Error("Unexpected evidence");
      const value: unknown = JSON.parse(new TextDecoder().decode(body));
      // Only what was checked is kept. The text can say more than its value.
      const checked = new TextEncoder().encode(JSON.stringify(value));
      if (!validEvidence(name, value) || checked.byteLength > evidenceBytes)
        throw new Error("Unexpected evidence");
      total += checked.byteLength;
      digests.push([name, sha256Hex(checked)]);
      const key = `${prefix}${name}.json`;
      staged(key);
      await bucket.put(key, checked, {
        httpMetadata: {
          contentType: "application/json",
          cacheControl: "private, no-store",
        },
      });
    }
  } catch {
    return { evidence: "missing", ...empty };
  }
  return {
    evidence: "stored",
    files: listed.length,
    bytes: total,
    digest: sha256Hex(new TextEncoder().encode(JSON.stringify(digests))),
  };
}

/** Every camera and every new review of one game shows the same people. A
 * review without a game stands alone. */
const sameGame = (a: string, b: string) =>
  `${a}.team_id=${b}.team_id AND coalesce(${a}.game_id,${a}.id)=coalesce(${b}.game_id,${b}.id)`;

/** Whether somebody who asked to be forgotten was in this review's game. After
 * the request there is no link any more, only the mark. */
function leftOut(sql: Sql, job: { id: string; team_id: string }) {
  if (
    sql
      .exec(
        `SELECT 1 FROM hone_jobs j JOIN hone_jobs o ON ${sameGame("o", "j")}
         JOIN hone_numbers n ON n.job=o.id JOIN lineup_excluded x ON x.person_id=n.person_id
         WHERE j.id=? LIMIT 1`,
        job.id,
      )
      .toArray().length
  )
    return true;
  const films = sql
    .exec<{ id: string }>(
      `SELECT o.id FROM hone_jobs j JOIN hone_jobs o ON ${sameGame("o", "j")} WHERE j.id=?`,
      job.id,
    )
    .toArray()
    .map(({ id }) => `game-${id}`);
  // A scrimmage's own recording has its mark under another name.
  for (const { report } of sql.exec<{ report: string }>(
    `SELECT s.report FROM hone_jobs j JOIN games g ON g.id=j.game_id
     JOIN hone_scrimmages s ON ${sameSession} WHERE j.id=? AND ${hasRecording("s")}`,
    job.id,
  ))
    films.push(
      filmFolder(
        historyPrefix("", job.team_id, JSON.parse(report) as ScrimmageReport),
      ),
    );
  return films.some((name) => forgottenIn(sql, job.team_id, name).length > 0);
}

/** Written with the review itself. One from an older runner has no receipt.
 * Nothing is kept of a game with a person who asked to be forgotten. */
export function saveRun(
  sql: Sql,
  job: { id: string; kind: string; team_id: string; level: string },
  mode: "film" | "reread",
  receipt: RunReceipt | undefined,
  now: number,
) {
  const stored = receipt?.evidence === "stored";
  sql.exec(
    `INSERT OR REPLACE INTO hone_runs(job,mode,kind,versions,settings,commit_sha,seconds,evidence,files,bytes,digest,at,expires)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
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
    // A scouting review's files sit with its clips and end with them.
    stored && job.level !== "own" ? now + clipDays * 86400 : null,
  );
  let drop = true;
  try {
    drop = leftOut(sql, job);
  } catch {
    // Without an answer the review stands and its evidence goes.
  }
  if (drop) dropEvidence(sql, job);
}

/** The outbox deletes the files and tries again until they are gone. */
function dropEvidence(
  sql: Sql,
  job: { id: string; team_id: string; level: string },
) {
  if (
    sql
      .exec("SELECT 1 FROM hone_runs WHERE job=? AND evidence='none'", job.id)
      .toArray().length
  )
    return;
  sql.exec(
    "UPDATE hone_runs SET evidence='none',files=0,bytes=0,digest=NULL,expires=NULL WHERE job=?",
    job.id,
  );
  sql.exec(
    `INSERT INTO hone_replay_cleanup(team_id,kind,target) VALUES(?,?,?)
     ON CONFLICT(team_id,kind,target) DO UPDATE SET leased=0,next_attempt=0`,
    job.team_id,
    job.level === "own" ? "own" : "scout",
    job.id + evidenceTarget,
  );
}

/** On request, with the mark that keeps later reviews clear: what is kept
 * beside the film of every game this person was matched in, by a review or by
 * a scrimmage's date. A review can have files without a row, from a delivery
 * during a release. It finds them through the links, so it goes before those. */
export function forgetRuns(sql: Sql, person: string) {
  if (
    !sql
      .exec(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='hone_runs'",
      )
      .toArray().length
  )
    return;
  for (const job of sql
    .exec<{ id: string; team_id: string; level: string }>(
      `SELECT j.id,j.team_id,j.level FROM hone_jobs j
       WHERE EXISTS (SELECT 1 FROM hone_numbers n JOIN hone_jobs o ON o.id=n.job
         WHERE n.person_id=?1 AND ${sameGame("o", "j")})
       OR j.game_id IN (SELECT g.id FROM games g JOIN hone_scrimmages s ON ${sameSession}
         WHERE EXISTS (SELECT 1 FROM hone_scrimmage_links l
           WHERE l.team_id=s.team_id AND l.local_date=s.local_date AND l.person_id=?1)
         OR EXISTS (SELECT 1 FROM hone_scrimmage_roster r JOIN player_league_links k
           ON r.slot->>0=k.provider AND r.slot->>1=k.league_ref AND r.slot->>4=k.player_ref
           WHERE r.team_id=s.team_id AND r.local_date=s.local_date AND k.person_id=?1))`,
      person,
    )
    .toArray())
    dropEvidence(sql, job);
}

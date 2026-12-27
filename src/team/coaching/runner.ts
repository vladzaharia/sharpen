import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../env";
import { sha256Hex } from "../../sha256";
import {
  answerAsks,
  askedFor,
  askedMost,
  asksVersion,
  clearAsks,
  openAsks,
  validKey,
} from "./asks";
import type { BudgetUsage } from "./budget";
import {
  emptyUsage,
  filmProtocol,
  minimumRunSeconds,
  processingWindow,
} from "./budget-pricing";
import {
  canonicalBlocks,
  handInWindow,
  type RecordingQuote,
} from "./coordinator";
import { expectVideo, jobKey } from "./evidence";
import { iceRink } from "./ice-rinks";
import {
  type Dispatch,
  type FilmNumbers,
  privateSession,
  type Reply,
  sources,
  type Ticket,
  type Update,
} from "./jobs";
import type { BodyJob } from "./record/bodies";
import { BodyWork } from "./record/body-work";
import type { NumberRow } from "./record/carry";
import { type Head, jobHead } from "./record/form";
import {
  clearRecord,
  lateWait,
  storedPaths,
  storeTally,
  storeWait,
  transferRecord,
  within,
} from "./record/store";
import {
  cachedClipCount,
  mapBytes,
  movieBytes,
  type ReplayManifest,
} from "./replay-format";
import { type ReplayHighlight, validHighlights } from "./replay-highlights";
import { validColor } from "./replay-print";
import type { ReplayPuckPath } from "./replay-puck";
import {
  clearFilm,
  copyStills,
  DeliveryError,
  delivery,
  forStorage,
  keysForReplay,
  masterIndex,
  ready,
  startTransfer,
  stillsWait,
  stripNumbers,
  type Transfer,
  transferParts,
} from "./replay-transfer";
import { archivePrefix } from "./replays";
import { cachePath, clipPath, type Runtime, stillsPath } from "./resources";
import {
  copyEvidence,
  evidencePrefix,
  settingsHash,
  validEvidenceList,
  validVersions,
} from "./run-evidence";
import { type SaveJob, SaveWork } from "./save-work";
import { forReview, readSaved, type SavedFilm, savedFilm } from "./saver";
import { checkedScreening } from "./screening";
import { maySignIn } from "./sign-in-hold";
import {
  clipStillBytes,
  clipStillLimit,
  replayStillBytes,
  validStills,
} from "./stills";
import type {
  Coverage,
  PassedOver,
  ReviewedClip,
  ScreenReceipt,
} from "./video-api";
import { type Handover, handover, handWeights, liveWeights } from "./weights";

type Debits = {
  openaiMicros: number;
  anthropicMicros?: number;
  downloads: number;
};
type Complete = Debits & {
  state: "complete";
  protocol?: number;
  screening?: ScreenReceipt;
  reviewed: number;
  offered?: number;
  passedOver?: PassedOver;
  crossChecks?: number;
  verificationMicros?: number;
  clips: ReviewedClip[];
  highlights?: ReplayHighlight[];
  puckPaths?: ReplayPuckPath[];
  coverage: Coverage;
  cache: boolean;
  cachedClips?: number;
  replay?: ReplayManifest;
  stills?: unknown;
  versions?: unknown;
  evidence?: unknown;
  record?: unknown;
  numbers?: unknown;
};
type Status =
  | {
      state: "empty";
      protocol?: number;
      asks?: number;
      cheapFirst?: boolean;
      saved?: boolean;
      passOver?: boolean;
    }
  | { state: "running"; downloads?: number; master?: ReplayManifest }
  | RecordingQuote
  | Complete
  | (Debits & {
      state: "failed";
      protocol?: number;
      error: string;
      uncertain: boolean;
      replay?: ReplayManifest;
      record?: unknown;
      numbers?: unknown;
      /** False: it ended before the job's film was ready to be watched. */
      committed?: boolean;
    });
type Run = {
  ticket: Ticket;
  token: string;
  job?: Dispatch;
  deadline?: number;
  started?: number;
  launched?: boolean;
  staged: number;
  // The model files already tried, and until when more may be.
  weights?: Handover;
  received: number;
  stored: string[];
  // Clips whose stills were written, and whether to stop trying for them.
  pictured?: string[];
  unpictured?: boolean;
  replay?: Transfer;
  master?: Transfer;
  // The film before its record was read, and how far the record got. Without
  // a head there is none, or it was left out.
  revision?: string;
  /** A finished review, while its game's record is still being taken. */
  review?: Update;
  record?: {
    head?: Head;
    next: number | "done";
    fails: number;
    until: number;
  };
  /** Tries in a row for one file, and how many files were through at the last. */
  deliveryRetries?: number;
  triedAt?: number;
  /** The call that failed last, and how often in a row. */
  unanswered?: { call: string; times: number };
  resultVersion?: string;
  /** The container's result is in: handing it in has its own time. */
  done?: boolean;
  // The evidence list first seen. A later one leaves the review as it was.
  evidenceVersion?: string;
  expires?: number;
  receipt?: Update;
  waiting?: boolean;
  admitted?: boolean;
  recorded?: number;
  partial?: Debits;
  known?: BudgetUsage;
  /** The film the store has for this job. Null: it buys its own. */
  saved?: SavedFilm | null;
  /** The container still has to go, and its place, before the job begins again. */
  clearing?: boolean;
};
// The coordinator may hold a place, or a turn in line, for this run. A deadline
// means it was asked for one, whether or not its answer arrived.
const placed = (run: Run) => !!(run.admitted || run.waiting || run.deadline);
/** The files sent or taken so far. */
const passed = (run: Run) =>
  run.staged + run.received + (run.master?.next ?? 0) + (run.replay?.next ?? 0);
const SECOND = 1000;
// The longest wait between tries and one unanswered call < this < the 60 seconds
// budget-pricing.ts keeps for the end of a job.
const IDLE = 45 * SECOND;
/** How long a game's record may take, and what is left of the job's time for
 * the review to go out after it. */
const recordWindow = 5 * 60 * SECOND;
const publishWindow = 60 * SECOND;
const LONGEST_WAIT = 30 * SECOND;
/** What was counted waits here for our color this long after its job's time, and never longer than a day. */
const tallyWait = 3600 * SECOND;
const tallyLongest = 24 * tallyWait;
type Waiting = { until: number; data: ArrayBuffer };
const CALL_LIMIT = 12 * SECOND;
/** How often a job asks for the saved film without an answer before it buys, and how long it waits for one that is coming. */
const savedTries = 5;
/** Longer than the saver itself waits for the store. */
const savedLimit = storeWait + 10 * SECOND;
const savedWait = 5 * 60 * SECOND;
// A server that always takes longer than the limit would never take a finished
// review, however long it is asked, so a call about one gets longer. Its wait is
// shorter, to keep the sum under IDLE.
const HAND_IN = 20 * SECOND;
const callLimit = (run: Run) => (run.done ? HAND_IN : CALL_LIMIT);
// Each transfer has its own time, so that one that hangs leaves some for another
// try: 10 seconds, and the largest file of its kind at 2 MiB a second.
function transferLimit(name: string) {
  const mib =
    name === "/cache" || name.endsWith(".zip")
      ? 256
      : name.endsWith(".json")
        ? mapBytes / 1024 ** 2
        : name.endsWith(".bin")
          ? replayStillBytes / 1024 ** 2
          : movieBytes / 1024 ** 2;
  return (10 + mib / 2) * SECOND;
}
// A write that hangs fails like any other.
function timed(bucket: R2Bucket) {
  return {
    get: (key: string) => bucket.get(key),
    delete: (keys: string | string[]) => bucket.delete(keys),
    put: (...args: Parameters<R2Bucket["put"]>) =>
      within(bucket.put(...args), AbortSignal.timeout(transferLimit(args[0]))),
  } as R2Bucket;
}
/** Files to clear once more, when a write that was not seen to end has landed.
 * One job names them, so the note is as small as the job. */
type Late = {
  keys: string[];
  strip?: { prefix: string; parts: number };
  /** The job was stopped: nothing of it goes on. */
  stopped?: true;
};
/** Every file a job may have written beside its game's record. */
function written(run: Run, j: Dispatch) {
  const own = j.level === "own";
  const prefix = archivePrefix(j.guildId, j.teamId, j.id, own);
  return [
    ...run.stored,
    ...keysForReplay(prefix, run.master),
    ...keysForReplay(prefix, run.replay),
  ];
}
/** What a finished review staged and never shows: stills of a clip that goes
 * out without them, and evidence that was not all stored. */
function unused(run: Run, j: Dispatch, receipt: Update) {
  if (receipt.action !== "complete") return [];
  const shown = new Set(
    run.pictured?.map((id) => stillsPath(j.guildId, j.teamId, j.id, id)),
  );
  const own = j.level === "own";
  const evidence = evidencePrefix(j.guildId, j.teamId, j.id, own);
  const lost = receipt.receipt?.evidence !== "stored";
  return run.stored.filter((key) =>
    key.endsWith(".stills")
      ? !shown.has(key)
      : lost && key.startsWith(evidence),
  );
}
// A complete receipt must fit atomically alongside the job and transfer
// cursors after eviction. Real full-size reviews use well under 1 MiB.
const maxReceiptBytes = 2 * 1024 ** 2;
export function meter({ quote: q }: Dispatch, result: Debits): BudgetUsage {
  const anthropicMicros =
    q.protocol === filmProtocol && result.anthropicMicros === undefined
      ? 0
      : result.anthropicMicros;
  expectVideo(
    typeof anthropicMicros === "number" &&
      Number.isSafeInteger(anthropicMicros) &&
      anthropicMicros >= 0 &&
      anthropicMicros <= q.anthropicMicros,
  );
  for (const key of ["openaiMicros", "downloads"] as const)
    expectVideo(
      Number.isSafeInteger(result[key]) &&
        result[key] >= 0 &&
        result[key] <= q[key],
    );
  return {
    processingMicros: q.processingMicros,
    attemptMicros: q.attemptMicros,
    footageMinutes: q.footageMinutes,
    openaiMicros: result.openaiMicros,
    anthropicMicros,
    downloads: result.downloads,
    downloadMinutes: 30 * result.downloads,
    // Only a stored hold that paid for recordings holds anything here.
    recordingMicros: result.downloads ? q.recordingMicros : 0,
  };
}

// Construct only at the moment of submission. This body must never go into
// durable storage or an error report. No identity or source object key leaves.
export function envelope(
  j: Dispatch,
  env: Runtime,
  windowSeconds?: number,
  saved?: SavedFilm | null,
) {
  const { assignment, feeds } = j.request;
  let { recording } = j.request;
  // The order keeps the registered labels; the recorder knows the building's own
  // names. A game's rink typed by hand may name no registered sheet.
  const sheet = recording && iceRink(recording);
  if (j.request.sessionId) expectVideo(sheet && recording?.view === "pano");
  if (sheet)
    recording = { venue: sheet.venue, surface: sheet.surface, view: "pano" };
  const session = privateSession(j.kind);
  const {
    openaiMicros,
    footageMinutes,
    downloads,
    clips: maxClips,
    upgrade,
  } = j.quote;
  const provider = downloads
    ? {
        livebarnEmail: env.HONE_LIVEBARN_EMAIL,
        livebarnPassword: env.HONE_LIVEBARN_PASSWORD,
      }
    : {};
  return {
    // A net feed at open ice follows one assigned goalie, even for a
    // drop-in whose shared rink recording would track skaters only.
    kind: j.request.cameraSession ? "practice" : j.kind,
    level: j.level,
    ...(windowSeconds !== undefined && { windowSeconds }),
    ...(j.level === "own" &&
      !j.request.goalieCamera &&
      (j.kind !== "practice" || j.request.sessionId) && { archiveFirst: true }),
    ...(j.request.sessionId && { openIce: true }),
    startsAt: j.startsAt,
    endsAt: j.endsAt,
    expectedSide: assignment.expectedSide,
    numbers:
      j.level === "own" && !j.request.sessionId
        ? assignment.numbers.flatMap(({ number, goalie, color }) => {
            if (!session) return [{ number, goalie }];
            return validColor(color) ? [{ number, goalie, color }] : [];
          })
        : [],
    ...(!session && { jerseyColors: assignment.colors }),
    feeds: upgrade
      ? []
      : feeds.map(({ angle, offset, seconds, panorama }) => ({
          angle,
          offset,
          seconds,
          ...(panorama && { panorama }),
        })),
    recording: upgrade ? undefined : recording,
    ...(saved && {
      saved: saved.pieces.map(({ offset, length }) => ({
        offset,
        seconds: length,
      })),
    }),
    maxClips,
    ...(j.quote.screenWindows !== undefined && {
      screenWindows: j.quote.screenWindows,
      ...(j.quote.profile && { profile: j.quote.profile }),
    }),
    openaiMicros,
    footageMinutes,
    downloads,
    upgrade,
    ...provider,
  };
}
const unconfirmed: Update = { action: "failed", uncertain: true };
const preflight = (run: Run, error: string): Update => ({
  action: "failed",
  uncertain: false,
  error,
  usage:
    run.job && run.started
      ? meter(run.job, { openaiMicros: 0, anthropicMicros: 0, downloads: 0 })
      : emptyUsage(),
});

export class HoneRunner extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    if (ctx.container?.running)
      ctx.blockConcurrencyWhile(
        () => ctx.container?.setInactivityTimeout(IDLE) ?? Promise.resolve(),
      );
    this.dropTally(true);
  }
  /** What was counted is of both sides while it waits: every way out of a job passes here, and `late` ends it by itself. */
  private dropTally(late = false) {
    const { kv } = this.ctx.storage;
    if (late && (kv.get<Waiting>("tally")?.until ?? 0) > Date.now()) return;
    kv.delete("tally");
  }
  /** The bodies of a film are made in an object of their own, which never has a review. */
  private bodies = new BodyWork(() => ({ ctx: this.ctx, env: this.env }));
  startBody(job: BodyJob): Promise<void> {
    return this.bodies.start(job);
  }
  yieldBody(): Promise<void> {
    return this.bodies.yield();
  }
  stopBody(): Promise<void> {
    return this.bodies.stop();
  }
  /** Listed film is saved in an object of its own as well. */
  private saving = new SaveWork(() => ({ ctx: this.ctx, env: this.env }));
  startSave(job: SaveJob): Promise<boolean> {
    return this.saving.start(job);
  }
  yieldSave(): void {
    this.saving.yield();
  }
  async start(ticket: Ticket): Promise<void> {
    const { storage } = this.ctx;
    this.dropTally(true);
    if (storage.kv.get("closed")) return;
    if (!storage.kv.get("run"))
      storage.kv.put<Run>("run", {
        ticket,
        token: crypto.randomUUID(),
        staged: 0,
        received: 0,
        stored: [],
      });
    if ((await storage.getAlarm()) === null)
      await storage.setAlarm(Date.now() + 1);
  }
  /** The server's records are being deleted: this job ends without a result, and what is still under way in it stops. */
  async stop(): Promise<void> {
    const { storage } = this.ctx;
    const run = storage.kv.get<Run>("run");
    storage.kv.put("closed", true);
    this.dropTally();
    // A write under way can land after the server's folders were cleared.
    if (run?.job && this.unsettled()) this.clearLater(written(run, run.job));
    this.stopping.abort();
    await this.ctx.container?.destroy().catch(() => {});
    // A release that fails is told to the caller, who stops the job once more.
    if (run && placed(run))
      await this.answered(
        this.coordinator().release(this.ctx.id.toString(), null, true),
      );
    storage.kv.delete("run");
    storage.kv.delete("numbers");
    storage.kv.delete("held");
    storage.kv.delete("writing");
    clearAsks(storage);
    const late = storage.kv.get<Late>("late");
    if (late) storage.kv.put<Late>("late", { ...late, stopped: true });
    await storage.deleteAlarm();
    await this.sweep();
  }
  /** The film bucket, counting the writes that have not ended. One given up, or
   * cut off by a restart, can still land: the count then stays up. */
  private film(): R2Bucket {
    const { kv } = this.ctx.storage;
    const bucket = this.env.HONE_FILM;
    const count = (by: number) =>
      kv.put("writing", (kv.get<number>("writing") ?? 0) + by);
    return {
      get: (key: string) => bucket.get(key),
      delete: (keys: string | string[]) => bucket.delete(keys),
      put: (...args: Parameters<R2Bucket["put"]>) => {
        this.open();
        count(1);
        const work = bucket.put(...args);
        // Once the job is closed nothing more is kept of it.
        const ended = () => {
          if (!kv.get("closed")) count(-1);
        };
        work.then(ended, ended).catch(() => {});
        return work;
      },
    } as R2Bucket;
  }
  private unsettled() {
    return (this.ctx.storage.kv.get<number>("writing") ?? 0) > 0;
  }
  private clearLater(keys: string[], strip?: Late["strip"]) {
    const { kv } = this.ctx.storage;
    const before = kv.get<Late>("late");
    kv.put<Late>("late", {
      keys: [...new Set([...(before?.keys ?? []), ...keys])],
      strip: strip ?? before?.strip,
    });
  }
  /** Clears the folder a record was written to and the files noted for later,
   * and once more when the last write that could have been under way has
   * landed. */
  private async sweep(last = false) {
    const { storage } = this.ctx;
    const prefix = storage.kv.get<string>("record");
    const late = storage.kv.get<Late>("late");
    if (!prefix && !late) return;
    const bucket = this.env.HONE_FILM;
    try {
      if (prefix)
        await clearRecord(bucket, prefix, storage.kv.get("held") === true);
      if (late) await clearFilm(bucket, late.keys);
      if (late?.strip)
        await stripNumbers(bucket, late.strip.prefix, late.strip.parts);
    } catch {
      last = false;
    }
    if (!last) return storage.setAlarm(Date.now() + lateWait);
    storage.kv.delete("record");
    storage.kv.delete("held");
    storage.kv.delete("late");
  }
  private stopping = new AbortController();
  private open() {
    if (this.ctx.storage.kv.get("closed")) throw new Error("Stopped");
  }
  private async call(run: Run, update: Update): Promise<Reply> {
    this.open();
    return this.answered<Reply>(
      this.env.WORKSHOPS.getByName(run.ticket.guildId).honeLifecycle(
        run.ticket,
        update,
      ),
      callLimit(run),
    );
  }
  // A call that hangs would hold the alarm, and with it the container and the
  // place. Past the limit it is a failed call: what it does later is ignored, so
  // only a call that is safe to repeat goes through here.
  private async answered<T>(asked: PromiseLike<T>, ms = CALL_LIMIT) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("No answer")), ms);
    });
    try {
      return await Promise.race([asked, limit]);
    } finally {
      clearTimeout(timer);
    }
  }
  // Nothing when the call itself failed: the job asks again, until its deadline.
  // A refusal is an answer and is thrown. Every call asked through here is safe
  // to repeat: usage is cumulative, so a cost sent twice charges once.
  private async tried<T>(run: Run, call: string, asked: Promise<T>) {
    const times =
      run.unanswered?.call === call ? run.unanswered.times : undefined;
    try {
      const answer = await asked;
      if (times) delete run.unanswered;
      return answer;
    } catch (error) {
      const { name } = error as Error;
      if (name === "BudgetError" || name === "InputError") throw error;
      run.unanswered = { call, times: (times ?? 0) + 1 };
      return undefined;
    }
  }
  private ask(run: Run, update: Update) {
    return this.tried(run, update.action, this.call(run, update));
  }
  // Longer after each failure in a row, and never past the deadline. A finished
  // review that waits on its record has no deadline left to keep to.
  private again(run: Run) {
    const wait = 5000 * 2 ** ((run.unanswered?.times ?? 1) - 1);
    const left = run.review ? LONGEST_WAIT : (run.deadline ?? 0) - Date.now();
    const longest = run.done ? HAND_IN : LONGEST_WAIT;
    return this.next(run, Math.max(1, Math.min(wait, longest, left)));
  }
  private async next(run: Run, delay: number) {
    this.open();
    this.ctx.storage.kv.put("run", run);
    await this.ctx.storage.setAlarm(Date.now() + delay);
  }
  private coordinator() {
    return this.env.HONE_COORDINATOR.getByName("installation");
  }
  private async checkpoint(run: Run, usage: BudgetUsage) {
    const status = await this.ask(run, { action: "meter", usage });
    if (status) expectVideo(status.state === "running");
    return !!status;
  }
  private async confirm(run: Run, usage: BudgetUsage) {
    // A prior alarm may already have recorded a larger partial debit.
    // Never persist a final receipt until Workshop accepts the checkpoint.
    if (!(await this.checkpoint(run, usage))) return false;
    this.open();
    run.known = usage;
    this.ctx.storage.kv.put("run", run);
    return true;
  }
  private async finish(run: Run, receipt: Update) {
    // No question leaves once its cost can no longer be told.
    this.stopping.abort();
    if (receipt.action === "failed" && receipt.uncertain && run.known)
      receipt = {
        action: "failed",
        uncertain: false,
        usage: run.known,
        error: "delivery",
      };
    // Lost, but its questions were counted here: no more than this was spent.
    const openaiMicros = askedMost(this.ctx.storage);
    if (
      receipt.action === "failed" &&
      receipt.uncertain &&
      run.job &&
      openaiMicros !== undefined
    )
      receipt = {
        action: "failed",
        uncertain: false,
        usage: meter(run.job, {
          openaiMicros,
          anthropicMicros: 0,
          downloads: run.job.quote.downloads,
        }),
        error: "delivery",
      };
    if (receipt.action === "failed" && run.job?.level === "own") {
      const archive = ready(run.replay) ?? ready(run.master);
      if (archive) receipt = { ...receipt, archive };
    }
    run.receipt = receipt;
    // The same terminal receipt can be redelivered after an eviction. No
    // retry ever crosses the provider boundary.
    await this.next(run, 30000);
    await this.ctx.container?.destroy().catch(() => {});
    // Before the place is given up, so that the next recording hears of it.
    if (receipt.action === "failed" && receipt.error === "sign_in_refused")
      await this.answered(this.coordinator().refuseSignIn(), callLimit(run));
    if (receipt.action === "failed" && receipt.error === "sign_in_unanswered")
      await this.answered(
        this.coordinator().unansweredSignIn(this.ctx.id.toString()),
        callLimit(run),
      );
    if (placed(run)) {
      const debit =
        receipt.action === "complete"
          ? receipt.result.usage.downloads
          : receipt.action === "failed" && !receipt.uncertain
            ? receipt.usage?.downloads
            : null;
      await this.answered(
        this.coordinator().release(this.ctx.id.toString(), debit ?? null, true),
        callLimit(run),
      );
    }
    // Read here and not kept in the receipt, which has little room.
    const numbers =
      receipt.action === "complete" || receipt.action === "failed"
        ? await this.numbers(run)
        : undefined;
    const reply = await this.call(
      run,
      numbers && (receipt.action === "complete" || receipt.action === "failed")
        ? { ...receipt, numbers }
        : receipt,
    );
    const paths = run.job ? sources(run.job) : [];
    if (reply.state !== "complete") paths.push(...run.stored);
    else if (run.job) paths.push(...unused(run, run.job, receipt));
    if (reply.state === "complete" && run.job && reply.discard) {
      const j = run.job;
      const staged = new Set(run.stored);
      for (const source of reply.discard) {
        if (!jobKey(source)) continue;
        for (const key of [
          clipPath(j.guildId, j.teamId, j.id, source),
          stillsPath(j.guildId, j.teamId, j.id, source),
        ])
          if (staged.has(key)) paths.push(key);
      }
    }
    let held = false;
    let numbered: { prefix: string; parts: number } | undefined;
    if (run.job && (run.master || run.replay)) {
      const j = run.job;
      const prefix = archivePrefix(
        j.guildId,
        j.teamId,
        j.id,
        j.level === "own",
      );
      const kept =
        reply.state === "complete"
          ? ready(run.replay)
          : reply.archived
            ? receipt.action === "failed"
              ? receipt.archive
              : ready(run.replay)
            : undefined;
      const recorded = reply.record === true;
      const keep = new Set(
        keysForReplay(
          prefix,
          kept && { ...kept, record: recorded ? kept.record : undefined },
        ),
      );
      held = recorded && !!kept?.record;
      if (held && kept?.mapped) numbered = { prefix, parts: kept.parts };
      if (reply.state !== "complete") {
        keep.delete(`${prefix}highlights.json`);
        keep.delete(`${prefix}stills.json`);
        keep.delete(`${prefix}stills.bin`);
        keep.delete(`${prefix}puck.json`);
      }
      // Index last, and retain the base movie only when Workshop has a receipt.
      for (const path of new Set([
        ...keysForReplay(prefix, run.master),
        ...keysForReplay(prefix, run.replay),
      ])) {
        if (!keep.has(path)) paths.push(path);
      }
    }
    if (reply.state === "complete" && run.job?.previous)
      paths.push(
        cachePath(run.ticket.guildId, run.ticket.teamId, run.job.previous),
      );
    // Read before the clearing: a write that ends after this is cleared again.
    const unsettled = this.unsettled();
    if (paths.length) await clearFilm(this.env.HONE_FILM, paths);
    // Only now is the record known to be kept. The review is already out, and
    // the film is cleared first, so a failure here never leaves it behind.
    if (numbered)
      await stripNumbers(this.env.HONE_FILM, numbered.prefix, numbered.parts);
    const record = this.ctx.storage.kv.get<string>("record");
    const waiting = this.ctx.storage.kv.get<Waiting>("tally");
    const made = run.record?.head?.parts.tally;
    if (record && held && waiting && made)
      await storeTally(
        this.env.HONE_FILM,
        record,
        waiting.data,
        reply.own,
        made,
      ).catch(() => {});
    this.dropTally();
    if (record && !held) await clearRecord(this.env.HONE_FILM, record);
    // Only what this job writes can land late, and only what goes is cleared.
    if (unsettled && run.job) {
      const mine = new Set(written(run, run.job));
      const again = paths.filter((key) => mine.has(key));
      if (again.length || numbered) this.clearLater(again, numbered);
    }
    this.ctx.storage.kv.put("closed", true);
    this.ctx.storage.kv.delete("run");
    this.ctx.storage.kv.delete("numbers");
    this.ctx.storage.kv.delete("writing");
    clearAsks(this.ctx.storage);
    if (record) this.ctx.storage.kv.put("held", held);
    else if (!this.ctx.storage.kv.get("late"))
      return this.ctx.storage.deleteAlarm();
    await this.ctx.storage.setAlarm(Date.now() + lateWait);
  }
  private async numbers(run: Run): Promise<FilmNumbers | undefined> {
    const rows = this.ctx.storage.kv.get<NumberRow[]>("numbers");
    if (!rows || !run.job) return;
    const found = { revision: run.revision, rows };
    const head = run.record?.head;
    if (!head || !run.replay?.record) return found;
    const prefix = archivePrefix(
      run.job.guildId,
      run.job.teamId,
      run.job.id,
      true,
    );
    try {
      return {
        ...found,
        ...(await storedPaths(this.env.HONE_FILM, prefix, head)),
      };
    } catch {
      // Without its paths the Workshop takes the numbers and drops the record.
      return found;
    }
  }
  /** A finished review goes out with its game's record if that is in time, and
   * without it otherwise. The record never decides whether it goes out. */
  private async publish(
    run: Run,
    review: Update,
    result: { record?: unknown; numbers?: unknown },
  ) {
    this.open();
    const { replay, job } = run;
    if (job?.level === "own" && replay?.published && replay.mapped) {
      const { numbers } = result;
      // A value of the store holds 2 MiB.
      if (Array.isArray(numbers) && JSON.stringify(numbers).length <= 1024 ** 2)
        this.ctx.storage.kv.put("numbers", numbers);
      run.record = {
        head: jobHead(result.record),
        next: 0,
        fails: 0,
        until: Math.min(
          Date.now() + recordWindow,
          (run.deadline ?? 0) - publishWindow,
        ),
      };
    }
    if (!run.record?.head) return this.finish(run, review);
    run.review = review;
    return this.keep(run, review);
  }
  /** One step of the record, then the review once no step is left. */
  private async keep(run: Run, review: Update): Promise<void> {
    // Also the watchdog, and the names of the files before the first write.
    await this.next(run, 30000);
    const check = await this.ask(run, { action: "check", delivery: true });
    const state = run.record;
    const container = this.ctx.container;
    const left = (state?.until ?? 0) - Date.now();
    // A server that does not answer is asked again only while the record has
    // time. After that the container and the place are not held for it.
    if (!check && left > 0) return this.again(run);
    if (
      check?.allowed &&
      state?.head &&
      state.next !== "done" &&
      left > 0 &&
      container?.running &&
      !(await this.takeRecord(run, state.head, container, left))
    ) {
      return this.next(run, 1);
    }
    delete run.review;
    // The server's records decide what a team that changed still gets, and pays.
    if (state?.next === "done" && run.replay) {
      run.replay.record = true;
      if (review.action === "complete" && review.replay)
        review.replay.record = true;
    }
    return this.finish(run, review);
  }
  /** False while there is more to take. What is not kept, finish() removes. */
  private async takeRecord(
    run: Run,
    head: Head,
    container: Container,
    left: number,
  ) {
    const { job, record } = run;
    if (!job || !record || record.next === "done") return true;
    const prefix = archivePrefix(job.guildId, job.teamId, job.id, true);
    // Noted before the first write: what is cleared later is the whole folder.
    this.ctx.storage.kv.put("record", prefix);
    try {
      const next = await transferRecord(
        this.env.HONE_FILM,
        this.fetcher(run, container),
        prefix,
        head,
        record.next,
        AbortSignal.any([this.stopping.signal, AbortSignal.timeout(left)]),
        (data) => {
          this.open();
          this.ctx.storage.kv.put<Waiting>("tally", {
            until: Math.min(
              (run.deadline ?? 0) + tallyWait,
              Date.now() + tallyLongest,
            ),
            data,
          });
        },
      );
      if (next === "refused") return true;
      record.next = next;
      record.fails = 0;
      return next === "done";
    } catch {
      return ++record.fails >= 3;
    }
  }
  private fetcher(run: Run, container: Container) {
    const port = container.getTcpPort(8080);
    return (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${run.token}`);
      const deadline = AbortSignal.timeout(
        Math.max(1, (run.deadline ?? 0) - Date.now()),
      );
      const signals = [deadline];
      if (init.signal) signals.push(init.signal);
      // The files read from the container, not what is sent to it.
      if (!init.method && /^\/(clip\/|replay\/|cache$)/.test(path))
        signals.push(AbortSignal.timeout(transferLimit(path)));
      return port.fetch(`http://hone.internal${path}`, {
        ...init,
        headers,
        redirect: "error",
        signal: AbortSignal.any(signals),
      });
    };
  }
  private asking?: Promise<void>;
  /** Beside the alarm, which may be hours into a transfer when a question comes. */
  private answer(
    job: Dispatch,
    container: (path: string) => Promise<Response>,
  ) {
    const key = this.env.HONE_OPENAI_API_KEY;
    if (!this.ctx.storage.kv.get("asks") || !validKey(key)) return;
    this.asking ??= answerAsks({
      storage: this.ctx.storage,
      quote: job.quote,
      key,
      container,
      signal: this.stopping.signal,
    }).finally(() => {
      this.asking = undefined;
    });
  }
  /** Whether it is known where the job's film comes from. A film that is coming is waited for without a place. */
  private async lookedFor(run: Run, job: Dispatch) {
    await this.next(run, 30000);
    const found = await this.tried(
      run,
      "saved",
      this.answered(savedFilm(this.env, job), savedLimit),
    );
    if (!found && (run.unanswered?.times ?? 0) < savedTries) {
      await this.next(run, 15000);
      return false;
    }
    if (found?.state === "coming") {
      run.expires = Date.now() + 10 * 3600000;
      if (!run.waiting) {
        await this.call(run, { action: "wait", waiting: true });
        run.waiting = true;
      }
      await this.next(run, savedWait);
      return false;
    }
    delete run.unanswered;
    run.saved = found?.state === "stored" ? forReview(found, job) : null;
    if (run.saved)
      job.quote = {
        ...job.quote,
        downloads: 0,
        downloadMinutes: 0,
        recordingMicros: 0,
      };
    return true;
  }
  /** The saved film did not reach the container, or was no good there: the job begins again and buys its own. */
  private async buyInstead(run: Run, job: Dispatch, { quote }: SavedFilm) {
    job.quote = quote;
    run.saved = null;
    run.staged = 0;
    run.expires = Date.now() + 10 * 3600000;
    run.clearing = true;
    delete run.launched;
    delete run.weights;
    delete run.deliveryRetries;
    // Written before the container goes: after an eviction the job goes on from here.
    await this.next(run, 30000);
    return this.clearAway(run);
  }
  private async clearAway(run: Run) {
    if (run.expires && Date.now() >= run.expires)
      return this.finish(run, preflight(run, "expired"));
    const { container } = this.ctx;
    if (container) await this.answered(container.destroy()).catch(() => {});
    // The old one has files of the first try: nothing begins while it runs.
    if (container?.running) return this.next(run, 15000);
    const left = await this.tried(
      run,
      "leave",
      this.answered(this.coordinator().leave(this.ctx.id.toString())).then(
        () => true,
      ),
    );
    if (!left) return this.next(run, 15000);
    clearAsks(this.ctx.storage);
    delete run.clearing;
    delete run.admitted;
    delete run.deadline;
    delete run.started;
    return this.next(run, 2000);
  }
  private async progress(run: Run, job: Dispatch, container: Container) {
    const fetch = this.fetcher(run, container);
    // A body that is cut off is a failed call like any other.
    const result = await fetch("/status")
      .then((r) => (r.ok ? r.json<Status>() : null))
      .catch(() => null);
    if (!result) {
      if (Date.now() - (run.started ?? 0) < 90000 || run.launched)
        return this.next(run, 5000);
      return this.finish(run, preflight(run, "expired"));
    }
    if (!run.launched && result.state !== "empty")
      return this.finish(run, preflight(run, "incompatible"));
    if (result.state === "empty") {
      if (run.launched) return this.finish(run, unconfirmed);
      // A rolling release can briefly serve the previous image. Never stage
      // private film or a cache for a job that image cannot process.
      if (
        result.protocol !== filmProtocol ||
        result.asks !== asksVersion ||
        job.quote.protocol !== filmProtocol
      )
        return this.finish(run, preflight(run, "incompatible"));
      if (!validKey(this.env.HONE_OPENAI_API_KEY))
        return this.finish(run, preflight(run, "missing_key"));
      if (run.saved && !result.saved)
        return this.buyInstead(run, job, run.saved);
      const paths = job.previous
        ? [cachePath(job.guildId, job.teamId, job.previous)]
        : sources(job);
      const key = paths[run.staged];
      if (key) {
        const file = await delivery(() => this.env.HONE_FILM.get(key));
        if (!file) return this.finish(run, preflight(run, "input"));
        const objectId = sha256Hex(
          new TextEncoder().encode(
            JSON.stringify([key, file.version, file.etag, file.size]),
          ),
        );
        const r = await delivery(() =>
          fetch(job.previous ? "/cache" : `/input/${run.staged}`, {
            method: "PUT",
            headers: {
              "Content-Length": String(file.size),
              "X-Hone-Object": objectId,
              "Content-Type": "application/octet-stream",
            },
            body: file.body,
          }),
        );
        if (r.status >= 500) {
          await r.body?.cancel();
          throw new DeliveryError();
        }
        if (r.status !== 204) return this.finish(run, preflight(run, "input"));
        run.staged++;
        return this.next(run, 1);
      }
      const { saved } = run;
      const piece = saved?.pieces[run.staged - paths.length];
      if (saved && piece) {
        const r = await delivery(async () =>
          fetch(`/input/${run.staged}`, {
            method: "PUT",
            headers: {
              "Content-Length": String(piece.bytes),
              "X-Hone-Object": piece.sha256,
              "Content-Type": "application/octet-stream",
            },
            body: await readSaved(this.env, job, saved, piece),
          }),
        );
        if (r.status !== 204) {
          await r.body?.cancel();
          throw new DeliveryError();
        }
        run.staged++;
        return this.next(run, 1);
      }
      if (!job.quote.upgrade) {
        run.weights ??= handover(
          (run.deadline ?? 0) -
            Date.now() -
            minimumRunSeconds(job.quote) * SECOND,
        );
        const more = await handWeights(
          this.env.HONE_WEIGHTS,
          fetch,
          run.weights,
          () => this.ctx.storage.kv.put("run", run),
          liveWeights("review"),
        );
        if (more) return this.next(run, 1);
      }
      const check = await this.ask(run, { action: "check" });
      if (!check) return this.again(run);
      if (!check.allowed) return this.finish(run, preflight(run, "disabled"));
      // Staging can span multiple alarms. Keep only the exact sweater links
      // authorized both at the initial claim and immediately before submission.
      if (job.level === "own") {
        const { assignment } = job.request;
        assignment.numbers = assignment.numbers.filter(
          ({ number, goalie, color }) =>
            check.numbers?.some(
              (n) =>
                n.number === number && n.goalie === goalie && n.color === color,
            ),
        );
      }
      const remaining = Math.floor(((run.deadline ?? 0) - Date.now()) / SECOND);
      if (remaining < minimumRunSeconds(job.quote))
        return this.finish(run, preflight(run, "expired"));
      run.launched = true;
      const passOver = result.passOver === true;
      openAsks(this.ctx.storage, result.cheapFirst === true, passOver);
      await this.next(run, 15000);
      const accepted = await fetch("/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...envelope(job, this.env, remaining, run.saved),
          ...(passOver && { passOver }),
        }),
      });
      if (accepted.status !== 202) return this.finish(run, unconfirmed);
      this.answer(job, fetch);
      return this.next(run, 5000);
    }
    if (result.state === "recording" || result.state === "running")
      this.answer(job, fetch);
    if (result.state === "recording") {
      const blocks = canonicalBlocks(job, result);
      let allowed = false;
      if (run.launched === true && blocks.length > 0) {
        const check = await this.ask(run, { action: "check" });
        if (!check) return this.again(run);
        if (check.allowed === true) {
          const held = await this.tried(
            run,
            "authorize",
            this.answered(
              this.coordinator().authorize(this.ctx.id.toString(), blocks),
            ),
          );
          if (held === undefined) return this.again(run);
          allowed = held;
        }
      }
      const r = await fetch("/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: result.key, allow: allowed }),
      });
      if (r.status === 409) return this.next(run, 1000);
      if (r.status !== 204) return this.finish(run, unconfirmed);
      return this.next(run, 3000);
    }
    if (result.state === "running") {
      if (
        job.quote.downloads > 0 &&
        result.downloads === job.quote.downloads &&
        run.recorded === undefined
      ) {
        const usage = meter(job, {
          downloads: result.downloads,
          openaiMicros: 0,
          anthropicMicros: 0,
        });
        if (!(await this.checkpoint(run, usage))) return this.again(run);
        const released = await this.tried(
          run,
          "release",
          this.answered(
            this.coordinator().release(
              this.ctx.id.toString(),
              result.downloads,
              false,
            ),
          ).then(() => true),
        );
        if (!released) return this.again(run);
        run.recorded = result.downloads;
      }
      if (result.master) {
        expectVideo(
          job.level === "own" &&
            !job.request.goalieCamera &&
            result.downloads === job.quote.downloads &&
            !result.master.lens,
        );
        const master = startTransfer(
          job,
          { replay: result.master, clips: [] },
          run.master,
        );
        expectVideo(master);
        if (!run.master) {
          master.master = true;
          run.master = master;
          this.ctx.storage.kv.put("run", run);
        }
        if (!master.published) {
          const check = await this.ask(run, {
            action: "check",
            delivery: true,
          });
          if (!check) return this.again(run);
          if (!check.allowed) return this.finish(run, unconfirmed);
          if (
            !(await transferParts(
              timed(this.film()),
              fetch,
              job,
              result.master,
              master,
            ))
          )
            return this.next(run, 1);
        }
      }
      return this.next(run, 9000);
    }
    // A finished answer can come from a container that started before the last
    // deploy: its form is the one before this one, which can carry no number.
    if (
      (result.state === "complete" || result.state === "failed") &&
      result.protocol !== undefined &&
      result.protocol !== filmProtocol &&
      result.protocol !== filmProtocol - 1
    )
      return this.finish(run, unconfirmed);
    // The processor has already reported the transfer. A reset or stale
    // terminal response cannot lower that checkpoint, even after eviction.
    expectVideo(result.state === "complete" || result.state === "failed");
    if (
      (result.state === "complete" || result.uncertain === false) &&
      !askedFor(this.ctx.storage, result)
    )
      return this.finish(run, unconfirmed);
    // Nothing was spent: the stored film could not be used. It is null from then on, so this is once.
    if (
      run.saved &&
      result.state === "failed" &&
      result.committed === false &&
      result.uncertain === false &&
      result.downloads === 0 &&
      result.openaiMicros === 0
    ) {
      console.warn(
        JSON.stringify({ event: "stored_film_failed", code: result.error }),
      );
      return this.buyInstead(run, job, run.saved);
    }
    // What is finished is not lost to the job's own time. Once only, so that a
    // restart gets no second window.
    if (!run.done) {
      this.open();
      run.done = true;
      run.deadline = Math.max(run.deadline ?? 0, Date.now() + handInWindow);
      this.ctx.storage.kv.put("run", run);
    }
    // The persisted ledger retains the second-provider column for older
    // jobs. Protocol 3 sends only a single provider total.
    const other =
      job.quote.protocol === filmProtocol &&
      result.anthropicMicros === undefined
        ? 0
        : result.anthropicMicros;
    const prior = run.known;
    if (
      prior &&
      (prior.downloads !== result.downloads ||
        prior.openaiMicros !== result.openaiMicros ||
        prior.anthropicMicros !== other ||
        (result.state === "failed" && result.uncertain !== false))
    ) {
      // Conflicting terminal replies invalidate the final debit. Workshop
      // retains its last accepted checkpoint for reconciliation.
      delete run.known;
      return this.finish(run, unconfirmed);
    }
    if (run.recorded !== undefined)
      expectVideo(result.downloads === run.recorded);
    if (run.partial)
      expectVideo(
        result.downloads >= run.partial.downloads &&
          result.openaiMicros >= run.partial.openaiMicros &&
          typeof other === "number" &&
          other >= (run.partial.anthropicMicros ?? 0),
      );
    if (result.state === "failed") {
      if (result.uncertain === true) {
        const usage = meter(job, result);
        if (!(await this.checkpoint(run, usage))) return this.again(run);
        run.partial = usage;
      }
      if (result.replay) {
        expectVideo(
          job.level === "own" &&
            !job.request.goalieCamera &&
            result.downloads === job.quote.downloads,
        );
        const usage = meter(job, result);
        if (result.uncertain === false && !run.known)
          if (!(await this.confirm(run, usage))) return this.again(run);
        const replay = startTransfer(
          job,
          { replay: result.replay, clips: [] },
          run.replay,
        );
        expectVideo(replay);
        if (!run.replay) {
          run.replay = replay;
          this.ctx.storage.kv.put("run", run);
        }
        const check = await this.ask(run, { action: "check", delivery: true });
        if (!check) return this.again(run);
        run.revision ??= check.revision;
        if (
          check.allowed &&
          !(await transferParts(
            timed(this.film()),
            fetch,
            job,
            result.replay,
            replay,
            undefined,
            run.master,
          ))
        )
          return this.next(run, 1);
      }
      // Codes are lower-case words. Anything else stays out of the log.
      console.log(
        JSON.stringify({
          event: "film_review_failed",
          code: /^[a-z_]{1,64}$/.test(result.error) ? result.error : "unknown",
        }),
      );
      return this.publish(
        run,
        result.uncertain !== false
          ? unconfirmed
          : {
              action: "failed",
              uncertain: false,
              usage: meter(job, result),
              error: result.error,
            },
        result,
      );
    }
    const usage = meter(job, result);
    if (!run.known && !(await this.confirm(run, usage))) return this.again(run);
    expectVideo(
      job.quote.protocol !== filmProtocol ||
        result.anthropicMicros === undefined,
    );
    expectVideo(
      // Stills and evidence are checked on their own and can never fail a review.
      new TextEncoder().encode(
        JSON.stringify(
          {
            ...result,
            versions: undefined,
            evidence: undefined,
            record: undefined,
            numbers: undefined,
          },
          (k, v) => (k === "stills" ? undefined : v),
        ),
      ).byteLength <= maxReceiptBytes,
    );
    expectVideo(
      Array.isArray(result.clips) &&
        result.clips.length <= job.quote.clips &&
        (!job.request.goalieCamera ||
          (!result.replay &&
            result.clips.every((c) => c?.angle === "goalie"))) &&
        (job.quote.screenWindows === undefined ||
          result.clips.length <= result.reviewed),
    );
    checkedScreening(
      job.quote,
      job.endsAt - job.startsAt,
      result,
      usage,
      job.request,
    );
    // Bind even clip-only and cache-only deliveries across alarms. Neither
    // the retained set nor its ordering can change after partial transfer.
    const versions = validVersions(result.versions) ? result.versions : null;
    const version = sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([
          result.coverage,
          result.clips,
          result.reviewed,
          ...(result.offered === undefined
            ? []
            : [{ offered: result.offered }]),
          ...(result.passedOver === undefined
            ? []
            : [{ passedOver: result.passedOver }]),
          ...(result.crossChecks === undefined
            ? []
            : [{ crossChecks: result.crossChecks }]),
          ...(result.verificationMicros === undefined
            ? []
            : [{ verificationMicros: result.verificationMicros }]),
          result.cache,
          ...(result.screening === undefined
            ? []
            : ["screening", result.screening]),
          ...(result.highlights === undefined
            ? []
            : ["highlights", result.highlights]),
          ...(result.puckPaths === undefined
            ? []
            : ["puckPaths", result.puckPaths]),
          ...(result.cachedClips === undefined ? [] : [result.cachedClips]),
        ]),
      ),
    );
    if (run.resultVersion) expectVideo(run.resultVersion === version);
    else {
      run.resultVersion = version;
      this.ctx.storage.kv.put("run", run);
    }
    const listed = validEvidenceList(result.evidence)
      ? result.evidence
      : undefined;
    const evidenceVersion = sha256Hex(
      new TextEncoder().encode(JSON.stringify(listed ?? null)),
    );
    if (!run.evidenceVersion) {
      run.evidenceVersion = evidenceVersion;
      this.ctx.storage.kv.put("run", run);
    }
    const keep = forStorage(job, result);
    if (run.master) {
      expectVideo(keep.replay);
      startTransfer(
        job,
        { replay: masterIndex(keep.replay), clips: [] },
        run.master,
      );
    }
    const replay = startTransfer(job, keep, run.replay);
    if (replay && !run.replay) {
      // Persist the cleanup range before the first R2 write, without storing
      // an unbounded list of segment paths in the Durable Object.
      run.replay = replay;
      this.ctx.storage.kv.put("run", run);
    }
    const store = async (
      path: string,
      key: string,
      limit: number,
      mime: string,
    ) => {
      const media = await delivery(() => fetch(path));
      if (media.status >= 500) {
        await media.body?.cancel();
        throw new DeliveryError();
      }
      const bytes = Number(media.headers.get("Content-Length"));
      expectVideo(
        media.status === 200 &&
          media.body &&
          Number.isSafeInteger(bytes) &&
          bytes > 0 &&
          bytes <= limit,
      );
      this.open();
      if (!run.stored.includes(key)) {
        run.stored.push(key);
        this.ctx.storage.kv.put("run", run);
      }
      const body = media.body;
      await delivery(() =>
        timed(this.film()).put(key, body, {
          httpMetadata: {
            contentType: mime,
            cacheControl: "private, no-store",
          },
        }),
      );
    };
    // Bound R2 writes and connection count in a single alarm invocation.
    for (const c of keep.clips.slice(run.received, run.received + 8)) {
      expectVideo(jobKey(c.id));
      await store(
        `/clip/${c.id}`,
        clipPath(job.guildId, job.teamId, job.id, c.id),
        64 * 1024 ** 2,
        "video/mp4",
      );
      const pictures: unknown = c.stills;
      if (pictures !== undefined && !run.unpictured) {
        const key = stillsPath(job.guildId, job.teamId, job.id, c.id);
        this.open();
        if (!run.stored.includes(key)) {
          run.stored.push(key);
          this.ctx.storage.kv.put("run", run);
        }
        try {
          if (
            (await copyStills(
              timed(this.film()),
              fetch,
              `/stills/${c.id}`,
              key,
              clipStillBytes,
              (bytes) =>
                validStills(pictures, bytes, c.start, c.end, clipStillLimit),
            )) &&
            !run.pictured?.includes(c.id)
          )
            run.pictured = [...(run.pictured ?? []), c.id];
        } catch {
          // One slow answer is all a review ever waits for.
          run.unpictured = true;
        }
      }
      run.received++;
    }
    if (run.received < keep.clips.length) return this.next(run, 1);
    if (replay && keep.replay) {
      const check = await this.ask(run, { action: "check", delivery: true });
      // Only an answer ends a finished review. A call that failed is made again.
      if (!check) return this.again(run);
      if (!check.allowed)
        return this.finish(run, {
          action: "failed",
          uncertain: false,
          usage,
          error: "disabled",
        });
      // As it was before the record was first read.
      run.revision ??= check.revision;
      if (
        !(await transferParts(
          timed(this.film()),
          fetch,
          job,
          keep.replay,
          replay,
          keep.source,
          run.master,
          job.level === "own" &&
            job.kind !== "practice" &&
            Number.isSafeInteger(result.reviewed) &&
            result.reviewed > 0 &&
            result.reviewed <= job.quote.clips &&
            result.clips.length <= result.reviewed &&
            usage.openaiMicros > 0 &&
            (job.quote.protocol === filmProtocol
              ? (result.verificationMicros ?? 0) > 0
              : usage.anthropicMicros > 0) &&
            validHighlights(
              result.highlights,
              keep.replay,
              result.crossChecks ?? result.reviewed,
            )
            ? result.highlights
            : undefined,
          result.puckPaths,
          run.unpictured ? undefined : result.stills,
        ))
      )
        return this.next(run, 1);
    }
    const cachedClips =
      job.level === "medium" &&
      keep.clips.length > 0 &&
      keep.clips.length === result.clips.length
        ? cachedClipCount(result)
        : 0;
    if (cachedClips)
      await store(
        "/cache",
        cachePath(job.guildId, job.teamId, job.id),
        256 * 1024 ** 2,
        "application/zip",
      );
    // A bucket that hangs must not hold back the review.
    let late = false;
    const evidence = await within(
      copyEvidence(
        this.film(),
        fetch,
        job,
        run.evidenceVersion === evidenceVersion ? listed : undefined,
        (key) => {
          // Nothing more is written after the wait, and the run is not saved again.
          if (late) throw new Error("Too late");
          this.open();
          if (run.stored.includes(key)) return;
          run.stored.push(key);
          this.ctx.storage.kv.put("run", run);
        },
      ),
      AbortSignal.timeout(2 * stillsWait),
    ).catch(() => {
      late = true;
      return {
        evidence: "missing" as const,
        files: 0,
        bytes: 0,
        digest: null,
      };
    });
    if (evidence.evidence !== "stored") {
      const prefix = evidencePrefix(
        job.guildId,
        job.teamId,
        job.id,
        job.level === "own",
      );
      // Also what an earlier try wrote. What cannot be cleared now goes with the film.
      await within(
        clearFilm(
          this.env.HONE_FILM,
          run.stored.filter((key) => key.startsWith(prefix)),
        ),
      ).catch(() => {});
    }
    const review: Update = {
      action: "complete",
      receipt: {
        versions,
        settings: settingsHash(job),
        commit: /^[0-9a-f]{40}$/.test(this.env.COMMIT ?? "")
          ? this.env.COMMIT
          : null,
        seconds: Math.max(
          0,
          Math.round((Date.now() - (run.started ?? Date.now())) / SECOND),
        ),
        ...evidence,
      },
      cache: cachedClips > 0,
      ...(cachedClips && { cachedClips }),
      ...(replay && {
        replay: {
          parts: replay.parts,
          mapped: replay.mapped,
          ...(replay.record && { record: true as const }),
        },
      }),
      ...(replay?.ice && { ice: replay.ice }),
      ...(replay?.iceConflicts && { iceConflicts: replay.iceConflicts }),
      result: {
        coverage: result.coverage,
        clips: result.clips.map((clip) => {
          const { stills, ...rest } = clip;
          return run.pictured?.includes(clip.id) ? clip : rest;
        }),
        reviewed: result.reviewed,
        ...(result.offered !== undefined && { offered: result.offered }),
        ...(result.passedOver && { passedOver: result.passedOver }),
        ...(result.verificationMicros !== undefined && {
          verificationMicros: result.verificationMicros,
        }),
        ...(result.crossChecks !== undefined && {
          crossChecks: result.crossChecks,
        }),
        ...(result.screening && { screening: result.screening }),
        usage,
      },
    };
    return this.publish(run, review, result);
  }
  async alarm(): Promise<void> {
    if (await this.bodies.alarm()) return;
    if (await this.saving.alarm()) return;
    this.dropTally(true);
    const run = this.ctx.storage.kv.get<Run>("run");
    // A closed job has nothing left but the second clearing. A step that was
    // under way when the job was stopped can have saved the run again.
    if (!run || this.ctx.storage.kv.get<Late>("late")?.stopped) {
      this.ctx.storage.kv.delete("run");
      return this.sweep(true);
    }
    if (run.receipt) return this.finish(run, run.receipt);
    // Past this point the container and the job's deadline no longer matter.
    if (run.review) return this.keep(run, run.review);
    if (!run.job) {
      // Set first: a claim whose reply is lost must still be asked again after
      // the platform's own alarm retries run out.
      await this.next(run, 30000);
      const { dispatch, state, allowed } = await this.call(run, {
        action: "begin",
      });
      // The Workshop may have committed the first claim just before eviction.
      // No launch is possible until this object durably records its dispatch.
      if (!dispatch && state === "running" && allowed === false)
        return this.finish(run, preflight(run, "disabled"));
      if (!dispatch) {
        await this.ctx.storage.deleteAlarm();
        this.dropTally();
        this.ctx.storage.kv.delete("run");
        this.ctx.storage.kv.put("closed", true);
        return;
      }
      run.job = dispatch;
      run.expires = Date.now() + 10 * 3600000;
    }
    // A pre-migration job already sent may still settle. An unlaunched
    // reservation cannot authorize the new rates or a call to an old model.
    if (!run.launched && run.job.quote.protocol !== filmProtocol)
      return this.finish(run, preflight(run, "incompatible"));
    if (run.clearing) return this.clearAway(run);
    // Asked before a place is: a job that waits for its film holds none.
    if (
      !run.admitted &&
      !run.deadline &&
      run.saved === undefined &&
      run.job.quote.downloads > 0 &&
      !(await this.lookedFor(run, run.job))
    )
      return;
    if (!run.admitted) {
      if (run.expires && Date.now() >= run.expires)
        return this.finish(run, preflight(run, "expired"));
      // Pin a proposed deadline *before* the lease call. A lost receipt
      // cannot extend an accepted lease. Rejection consumes no CPU budget.
      run.deadline ??= Date.now() + processingWindow(run.job.quote);
      if (run.deadline <= Date.now())
        return this.finish(run, preflight(run, "expired"));
      await this.next(run, 30000);
      const reserved = await this.answered(
        this.coordinator().enter(
          this.ctx.id.toString(),
          run.job.quote.downloads > 0,
          run.deadline,
        ),
      );
      if (!reserved) {
        run.deadline = undefined;
        if (!run.waiting) {
          await this.call(run, { action: "wait", waiting: true });
          run.waiting = true;
        }
        return this.next(run, 15000);
      }
      // Always: a restart can lose the note that this job was shown as waiting.
      await this.call(run, { action: "wait", waiting: false });
      run.waiting = false;
      run.admitted = true;
    }
    const container = this.ctx.container;
    if (!container || !run.deadline || Date.now() >= run.deadline)
      return this.finish(
        run,
        run.launched ? unconfirmed : preflight(run, "expired"),
      );
    // Ensure the persisted watchdog survives an eviction during staging.
    await this.next(run, 30000);
    // No container is started for a recording while sign-in is held. Film that is
    // already stored is paid for and needs no sign-in.
    if (
      !container.running &&
      !run.started &&
      !run.master?.published &&
      run.job.quote.downloads > 0 &&
      !(await this.answered(maySignIn(this.env)))
    )
      return this.finish(run, preflight(run, "login_held"));
    const began = Date.now();
    try {
      if (!container.running) {
        if (run.started)
          return this.finish(
            run,
            run.launched ? unconfirmed : preflight(run, "stopped"),
          );
        try {
          container.start({
            enableInternet: true,
            env: { HONE_RUN_TOKEN: run.token },
          });
          run.started = Date.now();
          this.ctx.storage.kv.put("run", run);
          await container.setInactivityTimeout(IDLE);
        } catch {
          // No film was read: this failure is the service's, not the input's.
          return this.finish(run, preflight(run, "stopped"));
        }
        return this.next(run, 2000);
      }
      await this.progress(run, run.job, container);
    } catch (error) {
      if (this.ctx.storage.kv.get("closed")) return;
      if (run.receipt || run.review) throw error;
      // A film that cannot be sent is given three tries. A finished one has
      // been made: the container or the store may answer later.
      const through = passed(run);
      const n = run.triedAt === through ? (run.deliveryRetries ?? 0) : 0;
      if (error instanceof DeliveryError && (run.done || n < 2)) {
        // With the result in, what the try took counts against the wait, so
        // that the container is asked again before it shuts down.
        const longest = run.done
          ? HAND_IN - (Date.now() - began)
          : LONGEST_WAIT;
        const delay = Math.max(SECOND, Math.min(1000 * 2 ** n, longest));
        if ((run.deadline ?? 0) > Date.now() + delay) {
          run.deliveryRetries = n + 1;
          run.triedAt = through;
          return this.next(run, delay);
        }
      }
      if (
        run.saved &&
        !run.launched &&
        error instanceof DeliveryError &&
        run.saved.pieces[run.staged - sources(run.job).length]
      )
        return this.buyInstead(run, run.job, run.saved);
      await this.finish(
        run,
        run.launched ? unconfirmed : preflight(run, "input"),
      );
    }
  }
}

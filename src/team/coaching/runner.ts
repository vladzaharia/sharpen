import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../env";
import { sha256Hex } from "../../sha256";
import type { AdviceMoment } from "./advice";
import {
  answerAsks,
  askedFor,
  askedMost,
  asksVersion,
  clearAsks,
  type Out,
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
import type { Choice } from "./places/choose";
import type { LeaseRunner } from "./places/doors";
import {
  type Ask,
  type Lease,
  Leases,
  leaves,
  type Message,
  opened,
  stored,
} from "./places/lease";
import type { LiveNet, ModelFile } from "./places/networks";
import type { AgainJob } from "./record/again";
import { AgainWork } from "./record/again-work";
import type { BodyJob } from "./record/bodies";
import { BodyWork } from "./record/body-work";
import type { NumberRow } from "./record/carry";
import { CountWork } from "./record/count-work";
import { type Head, jobHead } from "./record/form";
import { keepRink, keptRink } from "./record/rinks";
import {
  clearRecord,
  lateWait,
  storedPaths,
  storeOurs,
  storeWait,
  transferRecord,
  WAITS,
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
  filmBlocks,
  forStorage,
  growTransfer,
  keysForReplay,
  masterIndex,
  ready,
  rewindMaster,
  sendFilm,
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
import type { FilmSheets } from "./scout-sheet";
import { scoutFiles } from "./scout-take";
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
  advice?: AdviceMoment[];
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
  rink?: unknown;
};
type Status =
  /** With `fetch` it knows that field of `/run`, and `film`. */
  | {
      state: "empty";
      protocol?: number;
      asks?: number;
      fetch?: number;
      cheapFirst?: boolean;
      saved?: boolean;
      passOver?: boolean;
      sheets?: boolean;
      rink?: boolean;
    }
  | {
      state: "running";
      downloads?: number;
      master?: ReplayManifest & { more?: true };
      fetched?: number[];
      /** Where every half hour of the recording lies, also those not yet cut. */
      halves?: FilmBlock[];
      film?: { have: number };
    }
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
      rink?: unknown;
      /** False: it ended before the job's film was ready to be watched. */
      committed?: boolean;
    });
type FilmBlock = { offset: number; seconds: number };
type Run = {
  ticket: Ticket;
  token: string;
  job?: Dispatch;
  deadline?: number;
  started?: number;
  launched?: boolean;
  staged: number;
  /** The job began again in a new container: it does so once. */
  restarted?: true;
  /** Then its final bill: the program's own, and what the job settles at. */
  billed?: { program: number; settled: number };
  /** The parts a film program is handed from R2, and how many it has. */
  given?: number;
  fed?: number;
  /** The container downloads and cuts, and reads only once it is told: `said`, then `heard`. */
  stands?: true;
  reads?: "said" | "heard";
  /** No place was free: when to ask again. */
  chooseAt?: number;
  /** All half hours, as the container named them. */
  halves?: FilmBlock[];
  /** The lease of the place that reads instead of the container. What is said here
   * of a film program is then about the one there. */
  away?: number;
  /** Since when its film program says nothing, while its courier still asks. */
  mute?: number;
  /** Such a place had the job, whether or not it still has. */
  moved?: true;
  /** The container is stopped and its place given up: all of the film is in R2. */
  parked?: true;
  /** Files of a place that no longer reads: a write of one can still land. */
  left?: string[];
  // The sends in a row after which the program had no more parts than before.
  stalls?: number;
  // The model files already tried, and until when more may be.
  weights?: Handover;
  /** The job's networks, frozen when it was made. None: the released ones. */
  nets?: LiveNet[];
  /** The ones a try broke with, left out of the last one. */
  doubted?: LiveNet[];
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
  /** The most the budget was told, by any place: it takes nothing below it. */
  metered?: number;
  /** A film program's bill fell below one it gave before that was never paid here. */
  sank?: true;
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
  (run.fed ?? 0) +
  run.staged +
  run.received +
  (run.master?.next ?? 0) +
  (run.replay?.next ?? 0);
const SECOND = 1000;
// The longest wait between tries and one unanswered call < this < the 60 seconds
// budget-pricing.ts keeps for the end of a job.
const IDLE = 45 * SECOND;
/** The same for a container that only downloads: calls to the other place come between. */
const IDLE_BESIDE = 5 * 60 * SECOND;
const chooseWait = 15 * SECOND;
/** A place whose film program says nothing for this long loses the job. */
const muteWait = 5 * 60 * SECOND;
/** Between looks at an offer that is not taken yet. */
const offerLook = 3 * SECOND;
/** How long a game's record may take, and what is left of the job's time for
 * the review to go out after it. */
const recordWindow = 5 * 60 * SECOND;
const publishWindow = 60 * SECOND;
const LONGEST_WAIT = 30 * SECOND;
/** What is of both sides waits here for our color this long after its job's time, and never longer than a day. */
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
/** A growing master is cleared up to the most parts it ever named. */
function keysForMaster(prefix: string, master?: Transfer) {
  return keysForReplay(
    prefix,
    master && { ...master, parts: master.reach ?? master.parts },
  );
}
/** Every file a job may have written beside its game's record. */
function written(run: Run, j: Dispatch) {
  const own = j.level === "own";
  const prefix = archivePrefix(j.guildId, j.teamId, j.id, own);
  return [
    ...run.stored,
    ...(run.left ?? []),
    ...keysForMaster(prefix, run.master),
    ...keysForReplay(prefix, run.replay),
  ];
}
/** How many parts lie in R2 as whole half hours, under an index that names them. */
function wholeParts({ quote }: Dispatch, master?: Transfer) {
  if (master?.published) return master.parts;
  return (
    master?.halves
      ?.filter((end, i) => end <= master.next && i + 1 < quote.downloads)
      .at(-1) ?? 0
  );
}
/** The times of all half hours, if the container names them all. */
const allHalves = ({ quote }: Dispatch, halves?: FilmBlock[]) =>
  Array.isArray(halves) &&
  halves.length === quote.downloads &&
  halves.every(
    (h) =>
      Number.isFinite(h?.offset) && Number.isFinite(h.seconds) && h.seconds > 0,
  )
    ? halves.map(({ offset, seconds }) => ({ offset, seconds }))
    : undefined;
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
  // The half hours that come from R2 and are not recorded again.
  film?: FilmBlock[],
  saved?: SavedFilm | null,
  // Who dressed, as numbers alone.
  sheets?: FilmSheets,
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
    advice,
  } = j.quote;
  const provider =
    downloads > (film?.length ?? 0)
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
    ...(j.request.recordOnly && { recordOnly: true }),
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
    ...(advice && { advice }),
    ...(j.quote.screenWindows !== undefined && {
      screenWindows: j.quote.screenWindows,
      ...(j.quote.profile && { profile: j.quote.profile }),
    }),
    openaiMicros,
    footageMinutes,
    downloads,
    upgrade,
    ...(film && { film: { blocks: film } }),
    ...(sheets && { sheets }),
    ...provider,
  };
}
const unconfirmed: Update = { action: "failed", uncertain: true };
// A job that began again or moved on has recorded and asked already: its cost is not nothing.
const preflight = (run: Run, error: string): Update =>
  run.restarted || run.moved
    ? unconfirmed
    : {
        action: "failed",
        uncertain: false,
        error,
        usage:
          run.job && run.started
            ? meter(run.job, {
                openaiMicros: 0,
                anthropicMicros: 0,
                downloads: 0,
              })
            : emptyUsage(),
      };

export class HoneRunner extends DurableObject<Env> implements LeaseRunner {
  private leases: Leases;
  /** Both teams' sheets for this job, in memory only: a restarted runner sends the film without them. */
  private dressed?: FilmSheets;
  takeSheets(sheets: FilmSheets) {
    this.dressed = sheets;
  }
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.leases = new Leases({
      id: ctx.id.toString(),
      storage: ctx.storage,
      film: env.HONE_FILM,
      // A write that was given up is not waited for.
      settled: () =>
        this.answered(Promise.allSettled(this.writes)).catch(() => {}),
      ended: () => void ctx.storage.setAlarm(Date.now()),
    });
    if (ctx.container?.running)
      ctx.blockConcurrencyWhile(
        () =>
          ctx.container?.setInactivityTimeout(
            ctx.storage.kv.get<Run>("run")?.away ? IDLE_BESIDE : IDLE,
          ) ?? Promise.resolve(),
      );
    this.dropWaiting(true);
  }
  /** What waits is of both sides: every way out of a job passes here, and `late` ends it by itself. */
  private dropWaiting(late = false) {
    const { kv } = this.ctx.storage;
    for (const part of WAITS)
      if (!late || (kv.get<Waiting>(part)?.until ?? 0) <= Date.now())
        kv.delete(part);
  }
  /** The bodies of a film are made in an object of their own, which never has a review. */
  private bodies = new BodyWork(() => ({
    ctx: this.ctx,
    env: this.env,
    leases: this.leases,
  }));
  startBody(job: BodyJob): Promise<void> {
    return this.bodies.start(job);
  }
  async yieldBody(): Promise<boolean | undefined> {
    // First: ending the bodies' container also ends the count's.
    await this.counting.yield();
    return this.bodies.yield();
  }
  stopBody(): Promise<void> {
    return this.bodies.stop();
  }
  /** A number reader is counted in an object of its own as well. */
  private counting = new CountWork(() => ({ ctx: this.ctx, env: this.env }));
  startCount(file: ModelFile, release: string): Promise<void> {
    return this.counting.start(file, release);
  }
  /** A film that is read again at night has an object for each try. */
  private nightly = new AgainWork(() => ({
    ctx: this.ctx,
    env: this.env,
    leases: this.leases,
  }));
  startAgain(job: AgainJob): Promise<void> {
    return this.nightly.start(job);
  }
  yieldAgain(): Promise<boolean | undefined> {
    return this.nightly.yield();
  }
  /** The next three are for the doors: a place takes its lease, speaks within it, and loses it. */
  hand(place: "own") {
    return this.leases.hand(place);
  }
  lease(n: number, hash: string, message: Message) {
    return this.leases.answer(n, hash, message);
  }
  drop(place: "own", offered?: boolean) {
    return this.leases.drop(place, offered);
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
    this.dropWaiting(true);
    if (storage.kv.get("closed")) return;
    let nets: LiveNet[] = [];
    if (!storage.kv.get("run"))
      try {
        nets = await this.answered(this.coordinator().netsNow());
      } catch {
        // The released networks.
      }
    // Read again: a stop may have come while the list was asked for.
    if (storage.kv.get("closed")) return;
    if (!storage.kv.get("run"))
      storage.kv.put<Run>("run", {
        nets,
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
    this.leases.end("stopped");
    storage.kv.put("closed", true);
    this.dropWaiting();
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
    // Last, and a failure is the caller's too: only this clears the lease's folder.
    await this.leases.settle();
  }
  private writes = new Set<Promise<unknown>>();
  /** The film bucket, counting the writes that have not ended. One given up, or
   * cut off by a restart, can still land: the count then stays up.
   * With `once`, for the one other place a job goes to, a file is written only where
   * none is: its late write never replaces a file of the container that reads after it. */
  private film(once = false): R2Bucket {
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
        const [key, value, options] = args;
        const work = once
          ? bucket.put(key, value, {
              ...options,
              onlyIf: { etagDoesNotMatch: "*" },
            })
          : bucket.put(key, value, options);
        this.writes.add(work);
        // Once the job is closed nothing more is kept of it.
        const ended = () => {
          this.writes.delete(work);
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
    return this.next(run, this.pause(run));
  }
  private pause(run: Run) {
    const wait = 5000 * 2 ** ((run.unanswered?.times ?? 1) - 1);
    const left = run.review ? LONGEST_WAIT : (run.deadline ?? 0) - Date.now();
    const longest = run.done ? HAND_IN : LONGEST_WAIT;
    return Math.max(1, Math.min(wait, longest, left));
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
    // Also when no answer came: it may have been taken.
    run.metered = Math.max(run.metered ?? 0, usage.openaiMicros);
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
    this.leases.end("done", receipt.action === "complete");
    if (
      receipt.action === "failed" &&
      receipt.uncertain &&
      run.known &&
      !run.sank
    )
      receipt = {
        action: "failed",
        uncertain: false,
        usage: run.known,
        error: "delivery",
      };
    // Lost, but its questions were counted here: no more than this was spent. A bill
    // metered before a price came can be higher, and the budget takes nothing below it.
    // One that sank without a reason is left to the operator.
    const most = run.billed?.settled ?? askedMost(this.ctx.storage);
    const openaiMicros =
      most === undefined || run.sank
        ? undefined
        : Math.max(most, run.metered ?? 0);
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
        ...keysForMaster(prefix, run.master),
        ...keysForReplay(prefix, run.replay),
      ])) {
        if (!keep.has(path)) paths.push(path);
      }
    }
    // Its record came home without a replay, and is all there is.
    if (run.job?.request.recordOnly) held = reply.record === true;
    if (reply.state === "complete" && run.job?.previous)
      paths.push(
        cachePath(run.ticket.guildId, run.ticket.teamId, run.job.previous),
      );
    if (run.left) {
      const now = new Set(run.job && written({ ...run, left: [] }, run.job));
      paths.push(...run.left.filter((key) => !now.has(key)));
    }
    // Read before the clearing: a write that ends after this is cleared again.
    const unsettled = this.unsettled();
    if (paths.length) await clearFilm(this.env.HONE_FILM, paths);
    // Only now is the record known to be kept. The review is already out, and
    // the film is cleared first, so a failure here never leaves it behind.
    if (numbered)
      await stripNumbers(this.env.HONE_FILM, numbered.prefix, numbered.parts);
    const record = this.ctx.storage.kv.get<string>("record");
    for (const part of WAITS) {
      const waiting = this.ctx.storage.kv.get<Waiting>(part);
      const made = run.record?.head?.parts[part];
      if (record && held && waiting && made)
        await storeOurs(
          this.env.HONE_FILM,
          record,
          part,
          waiting.data,
          reply.own,
          made,
        ).catch(() => {});
    }
    this.dropWaiting();
    if (record && !held) await clearRecord(this.env.HONE_FILM, record);
    // Only what this job writes can land late, and only what goes is cleared.
    if (unsettled && run.job) {
      const mine = new Set(written(run, run.job));
      const again = paths.filter((key) => mine.has(key));
      if (again.length || numbered) this.clearLater(again, numbered);
    }
    await this.leases.settle();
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
  /** What a reading without plays needs beside its record, in the record's
   * folder: nothing of it goes to the Workshop's store. */
  private async keepScout() {
    const tally = this.ctx.storage.kv.get<Waiting>("tally");
    const prefix = this.ctx.storage.kv.get<string>("record");
    if (!prefix) return false;
    const files = scoutFiles(prefix);
    // A record with nothing counted gives no figures, but it is still whole.
    if (tally) await this.env.HONE_FILM.put(files.tally, tally.data);
    await this.env.HONE_FILM.put(
      files.numbers,
      JSON.stringify(this.ctx.storage.kv.get<NumberRow[]>("numbers") ?? []),
    );
    return true;
  }
  private async numbers(run: Run): Promise<FilmNumbers | undefined> {
    // They name single opponents: they stay with the record.
    if (run.job?.request.recordOnly) return;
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
        sides: head.sides,
      };
    } catch {
      // Without its paths the Workshop takes the numbers and drops the record.
      return found;
    }
  }
  /** How the job's networks did, for the failures in a row. It never holds up the review. */
  private async tellNets(run: Run, record: unknown, finished: boolean) {
    // Networks a try broke with count once the released ones finished the film, and not if they failed too.
    const doubted = finished ? run.doubted : undefined;
    const nets = doubted ?? run.nets;
    if (!nets?.length) return;
    try {
      await this.answered(
        this.coordinator().netsRan(run.token, {
          nets,
          ...(doubted
            ? { refused: doubted.map((n) => n.part), inferred: true }
            : {
                said: jobHead(record)?.nets,
                refused: run.weights?.refused,
              }),
        }),
      );
    } catch {
      console.error(JSON.stringify({ event: "film_networks_failed" }));
    }
  }
  /** A finished review goes out with its game's record if that is in time, and
   * without it otherwise. The record never decides whether it goes out. */
  private async publish(
    run: Run,
    review: Update,
    result: { record?: unknown; numbers?: unknown; rink?: unknown },
  ) {
    const { replay, job } = run;
    const recording = job?.request.recording;
    await keepRink(
      this.env.HONE_FILM,
      recording && (iceRink(recording) ?? recording),
      result.rink,
    );
    await this.tellNets(run, result.record, review.action === "complete");
    this.open();
    // A reading without plays has no replay to wait for, and keeps no number.
    const only = job?.request.recordOnly && review.action === "complete";
    if (only || (job?.level === "own" && replay?.published)) {
      const { numbers } = result;
      // A value of the store holds 2 MiB.
      if (Array.isArray(numbers) && JSON.stringify(numbers).length <= 1024 ** 2)
        this.ctx.storage.kv.put("numbers", numbers);
      run.record = {
        head: jobHead(result.record),
        next: 0,
        fails: 0,
        // Without plays the record is all there is: it has the job's own time.
        until: Math.min(
          only ? Number.POSITIVE_INFINITY : Date.now() + recordWindow,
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
    // The place may have fallen silent since.
    if (run.away) await this.leases.settle().catch(() => {});
    const from = run.away
      ? this.leases.current()?.n
      : container?.running
        ? container
        : undefined;
    const left = (state?.until ?? 0) - Date.now();
    // A server that does not answer is asked again only while the record has
    // time. After that the container and the place are not held for it.
    if (!check && left > 0) return this.again(run);
    if (
      check?.allowed &&
      state?.head &&
      state.next !== "done" &&
      left > 0 &&
      from &&
      !(await this.takeRecord(run, state.head, from, left))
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
    if (
      state?.next === "done" &&
      run.job?.request.recordOnly &&
      review.action === "complete" &&
      (await this.keepScout())
    )
      review.record = true;
    return this.finish(run, review);
  }
  /** False while there is more to take. What is not kept, finish() removes. */
  private async takeRecord(
    run: Run,
    head: Head,
    from: Container | number,
    left: number,
  ) {
    const { job, record } = run;
    if (!job || !record || record.next === "done") return true;
    // Without plays it lies with the job's clips, and goes when the job does.
    const prefix = archivePrefix(
      job.guildId,
      job.teamId,
      job.id,
      job.level === "own",
    );
    // Noted before the first write: what is cleared later is the whole folder.
    this.ctx.storage.kv.put("record", prefix);
    try {
      const next = await transferRecord(
        this.env.HONE_FILM,
        this.fetcher(run, from),
        prefix,
        head,
        record.next,
        AbortSignal.any([this.stopping.signal, AbortSignal.timeout(left)]),
        // The team's own film has a tally by shift, and so has a game read for scouting.
        job.level === "own" || job.request.recordOnly
          ? (part, data) => {
              this.open();
              this.ctx.storage.kv.put<Waiting>(part, {
                until: Math.min(
                  (run.deadline ?? 0) + tallyWait,
                  Date.now() + tallyLongest,
                ),
                data,
              });
            }
          : undefined,
      );
      if (next === "refused") return true;
      record.next = next;
      record.fails = 0;
      return next === "done";
    } catch {
      return ++record.fails >= 3;
    }
  }
  /** A lost container: the job starts anew, with the half hours stored in R2 as its
   * film, so none of them is recorded twice. True when that is under way. */
  private async beginAgain(run: Run) {
    const { job, master } = run;
    if (
      !job ||
      !master ||
      !run.launched ||
      run.done ||
      run.restarted ||
      run.away
    )
      return false;
    if (!(await rewindMaster(timed(this.film()), job, master))) return false;
    this.open();
    Object.assign(run, { restarted: true, given: master.parts, staged: 0 });
    delete run.launched;
    delete run.stands;
    delete run.reads;
    this.doubt(run);
    // A container still up is not started again: its wait for an answer begins now.
    if (this.ctx.container?.running) run.started = Date.now();
    else delete run.started;
    delete run.weights;
    delete run.unanswered;
    await this.next(run, 1);
    return true;
  }
  /** The next try is the last: it takes the released networks in place of the ones the broken try was given. */
  private doubt(run: Run) {
    const doubted = run.nets?.filter(
      (n) => n.net.sha256 !== n.floor && run.weights?.arrived?.includes(n.part),
    );
    if (!doubted?.length) return;
    run.doubted = doubted;
    run.nets = [];
    console.log(JSON.stringify({ event: "film_networks_released" }));
  }
  /** Where a new film program gets its film: the half hours named here from R2, and
   * the rest, or with nothing named everything, from the recording. A place that is
   * not the container cannot sign in: it is told all of them, also those to come. */
  private async filmSource(run: Run, job: Dispatch) {
    if (run.away) return run.halves;
    const halves = run.master?.halves;
    return run.given && halves
      ? filmBlocks(this.env.HONE_FILM, job, halves)
      : undefined;
  }
  /** Asks the film program in the container, or the one that reads by a lease. */
  private fetcher(run: Run, from: Container | number) {
    return async (path: string, init: Ask = {}) => {
      const deadline = AbortSignal.timeout(
        Math.max(1, (run.deadline ?? 0) - Date.now()),
      );
      const signals = [deadline];
      if (init.signal) signals.push(init.signal);
      // The files read from the container, not what is sent to it.
      if (!init.method && /^\/(clip\/|replay\/|cache$)/.test(path))
        signals.push(AbortSignal.timeout(transferLimit(path)));
      if (typeof from === "number") {
        const asks = path.startsWith("/ask?");
        // Its questions end with it. Answers under way are still taken in and kept.
        if (asks && this.leases.current()?.n !== from)
          return new Response(null, { status: 409 });
        // One that takes calls and answers none must not hold the alarm.
        if (!asks) signals.push(AbortSignal.timeout(transferLimit(".mp4")));
        const signal = AbortSignal.any(signals);
        return this.leases.ask(from, path, { ...init, signal });
      }
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${run.token}`);
      return from.getTcpPort(8080).fetch(`http://hone.internal${path}`, {
        ...(await opened(init)),
        headers,
        redirect: "error",
        signal: AbortSignal.any(signals),
      });
    };
  }
  /** For each place, so that the next one's begins while the last answers come in. */
  private asking = new Map<number, Promise<void>>();
  /** The next place's same question waits for the answer the last one's still brings. */
  private out: Out = new Map();
  /** Beside the alarm, which may be hours into a transfer when a question comes. */
  private answer(
    job: Dispatch,
    container: (path: string) => Promise<Response>,
    place: number,
  ) {
    const key = this.env.HONE_OPENAI_API_KEY;
    if (!this.ctx.storage.kv.get("asks") || !validKey(key)) return;
    if (this.asking.has(place)) return;
    const work = answerAsks({
      storage: this.ctx.storage,
      quote: job.quote,
      key,
      container,
      signal: this.stopping.signal,
      out: this.out,
    }).finally(() => this.asking.delete(place));
    this.asking.set(place, work);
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
      this.answered(
        this.coordinator().leave(this.ctx.id.toString(), Date.now()),
      ).then(() => true),
    );
    if (!left) return this.next(run, 15000);
    clearAsks(this.ctx.storage);
    delete run.clearing;
    delete run.admitted;
    delete run.deadline;
    delete run.started;
    return this.next(run, 2000);
  }
  /** One place failed: the next one reads, and with none left the job ends so. */
  private fail(run: Run, receipt: Update) {
    return run.away ? this.leave(run) : this.finish(run, receipt);
  }
  private leave(run: Run) {
    this.leases.end("program");
    return this.next(run, 1);
  }
  /** Who reads the film, once its first half hour is in R2. The container downloads on
   * in any case. A number is how long until this is asked again, before anything else. */
  private async settleReader(
    run: Run,
    job: Dispatch,
    fetch: (path: string, init?: Ask) => Promise<Response>,
    halves?: FilmBlock[],
  ): Promise<number | undefined> {
    if (!run.reads) {
      if (!wholeParts(job, run.master) || Date.now() < (run.chooseAt ?? 0))
        return;
      const id = this.ctx.id.toString();
      const all = allHalves(job, halves);
      const { deadline = 0 } = run;
      const choice =
        run.moved || !all
          ? { place: "container" as const }
          : await this.tried(
              run,
              "choose",
              this.answered<Choice>(
                this.coordinator().choose(id, job, deadline) as Promise<Choice>,
              ),
            );
      if (!choice) return this.pause(run);
      if (choice.place === "wait") {
        run.chooseAt = Date.now() + chooseWait;
        return;
      }
      this.open();
      if (choice.place === "own") {
        const opened = await this.tried(
          run,
          "lease",
          this.leases.open(
            "own",
            job,
            { package: choice.package, deadline },
            () => this.handOver(run, all),
          ),
        );
        if (!opened) return this.pause(run);
        await this.ctx.container
          ?.setInactivityTimeout(IDLE_BESIDE)
          .catch(() => {});
        return 1;
      }
      run.reads = "said";
      this.ctx.storage.kv.put("run", run);
    }
    if (run.reads === "heard") return;
    const told = await this.tried(
      run,
      "read",
      fetch("/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
    );
    if (!told) return this.pause(run);
    // 409: the film program has ended, and its next status says how.
    if (told.status === 409) return SECOND;
    expectVideo(told.status === 204);
    run.reads = "heard";
    this.answer(job, fetch, 0);
  }
  /** Status and transfers of the reading from zero. What the container downloaded stays. */
  private anew(run: Run) {
    for (const key of [
      "launched",
      "given",
      "fed",
      "stalls",
      "weights",
      "pictured",
      "unpictured",
      "replay",
      "revision",
      "record",
      "deliveryRetries",
      "triedAt",
      "unanswered",
      "resultVersion",
      "evidenceVersion",
      "done",
      "billed",
      "partial",
      "known",
      "reads",
      "chooseAt",
      "away",
      "mute",
    ] as const)
      delete run[key];
    Object.assign(run, { staged: 0, received: 0, stored: [] });
  }
  /** In the same write as the new lease. */
  private handOver(run: Run, halves?: FilmBlock[]) {
    this.open();
    this.anew(run);
    const { kv } = this.ctx.storage;
    Object.assign(run, {
      moved: true,
      halves,
      away: kv.get<Lease[]>("leases")?.length,
    });
    kv.put("run", run);
  }
  /** Back to the container, with nothing of the last place left. */
  private async moveOn(run: Run, job: Dispatch): Promise<void> {
    const freed = await this.tried(
      run,
      "free",
      this.answered(this.coordinator().free(this.ctx.id.toString())).then(
        () => true,
      ),
    );
    if (!freed) return this.again(run);
    const broke = this.leases.last()?.ended?.why === "program";
    const prefix = archivePrefix(job.guildId, job.teamId, job.id, true);
    const film = new Set(keysForMaster(prefix, run.master));
    const left = [...run.stored, ...keysForReplay(prefix, run.replay)].filter(
      (key) => !film.has(key),
    );
    const { container, storage } = this.ctx;
    const up = !!container?.running && !run.parked;
    const opened = await this.tried(
      run,
      "lease",
      clearFilm(this.env.HONE_FILM, left).then(() =>
        this.leases.open(
          "container",
          job,
          { deadline: run.deadline ?? 0 },
          () => {
            this.open();
            // A container that stood by has its files already.
            if (broke && !up && run.launched) this.doubt(run);
            this.anew(run);
            run.left = [...new Set([...(run.left ?? []), ...left])];
            if (!up && run.master?.published) {
              // It starts once more, in a place of its own, and gets all of the film.
              run.given = run.master.parts;
              delete run.stands;
              delete run.started;
              delete run.parked;
              run.admitted = false;
            } else {
              // It stands by and is told to read, or was lost and begins again.
              run.launched = true;
              // An image that can stand by asks the cheaper reader first, and
              // was told to pass over.
              openAsks(storage, true, true);
            }
            storage.kv.put("run", run);
          },
        ),
      ),
    );
    if (!opened) return this.again(run);
    if (up) await container.setInactivityTimeout(IDLE).catch(() => {});
    return this.next(run, 1);
  }
  /** One step of a job another place reads: the container's download, then the reading. */
  private async beside(run: Run, job: Dispatch, container: Container) {
    const settled = await this.tried(
      run,
      "settle",
      this.leases.settle().then(() => true),
    );
    if (!settled) return this.again(run);
    if (this.leases.current()?.n !== run.away) return this.moveOn(run, job);
    const held = run.parked
      ? undefined
      : await this.download(run, job, container);
    if (typeof held === "object") return this.finish(run, held);
    const lease = this.leases.current();
    if (!run.away || lease?.n !== run.away) return this.next(run, 1);
    if (!lease.program)
      return this.next(run, Math.min(held ?? offerLook, offerLook));
    run.given = wholeParts(job, run.master);
    await this.progress(run, job, run.away);
    if (held === undefined || run.receipt || run.review) return;
    // The download may be due before the reading is.
    const { storage } = this.ctx;
    const due = Date.now() + held;
    if (storage.kv.get("run") && ((await storage.getAlarm()) ?? 0) > due)
      await storage.setAlarm(due);
  }
  /** The download of a container that does not read. It is stopped once all of it is in R2 and the other place began. */
  private async download(
    run: Run,
    job: Dispatch,
    container: Container,
  ): Promise<number | Update | undefined> {
    // Once more after the last part: only then are its hours given free.
    const loaded = () => run.master?.published && run.recorded !== undefined;
    if (!run.master?.published || (!loaded() && container.running)) {
      const fetch = this.fetcher(run, container);
      const result = container.running
        ? await fetch("/status")
            .then((r) => (r.ok ? r.json<Status>() : null))
            .catch(() => null)
        : undefined;
      if (result === null) return 5000;
      // Lost with film still to come: the container has to read it from R2 and buy the rest.
      if (result?.state !== "running") {
        this.leases.end("stopped");
        return;
      }
      const held = await this.load(run, job, fetch, result);
      if (held !== undefined) return held;
      if (!loaded()) return run.master?.published ? SECOND : 9000;
    }
    if (!this.leases.current()?.program) return;
    await container.destroy().catch(() => {});
    if (container.running) return 5000;
    const gone = await this.tried(
      run,
      "leave",
      this.answered(
        this.coordinator().leave(this.ctx.id.toString(), Date.now()),
      ).then(() => true),
    );
    if (!gone) return this.pause(run);
    run.parked = true;
    this.ctx.storage.kv.put("run", run);
  }
  /** What the container downloaded and cut goes to R2. A number is how long until the
   * next step, an update the end of the job. */
  private async load(
    run: Run,
    job: Dispatch,
    fetch: (path: string, init?: Ask) => Promise<Response>,
    result: Extract<Status, { state: "running" }>,
  ): Promise<number | Update | undefined> {
    if (
      job.quote.downloads > 0 &&
      result.downloads === job.quote.downloads &&
      run.recorded === undefined &&
      // A half hour not yet in R2 may have to be recorded again.
      (!result.fetched || run.master?.published)
    ) {
      const usage = meter(job, {
        downloads: result.downloads,
        openaiMicros: run.metered ?? 0,
        anthropicMicros: 0,
      });
      if (!(await this.checkpoint(run, usage))) return this.pause(run);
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
      if (!released) return this.pause(run);
      run.recorded = result.downloads;
    }
    const { fetched } = result;
    // A program that began again may not yet name all that it was handed.
    const behind =
      fetched && fetched.length < (run.master?.halves?.length ?? 0);
    if (result.master && !behind) {
      const { more: _, ...index } = result.master;
      expectVideo(
        job.level === "own" &&
          !job.request.goalieCamera &&
          (fetched
            ? typeof result.downloads === "number" &&
              result.downloads >= fetched.length &&
              result.downloads <= job.quote.downloads
            : result.downloads === job.quote.downloads) &&
          !index.lens,
      );
      const master = fetched
        ? growTransfer(job, index, fetched, run.master)
        : startTransfer(job, { replay: index, clips: [] }, run.master);
      expectVideo(master);
      // Saved before any write: cleanup goes by what is saved.
      master.master = true;
      run.master = master;
      // A stop during the calls above has removed the run: it stays removed.
      this.open();
      this.ctx.storage.kv.put("run", run);
      if (!master.published) {
        const check = await this.ask(run, {
          action: "check",
          delivery: true,
        });
        if (!check) return this.pause(run);
        if (!check.allowed) return unconfirmed;
        if (
          !(await transferParts(timed(this.film()), fetch, job, index, master))
        )
          return 1;
      }
    }
  }
  private async progress(
    run: Run,
    job: Dispatch,
    from: Container | number,
  ): Promise<void> {
    const fetch = this.fetcher(run, from);
    // A body that is cut off is a failed call like any other.
    const result = await fetch("/status")
      .then((r) => (r.ok ? r.json<Status>() : null))
      .catch(() => null);
    if (result) delete run.mute;
    else if (run.away) {
      // A pause has its own limit.
      if (this.leases.current()?.paused) delete run.mute;
      else run.mute ??= Date.now();
      if (Date.now() - (run.mute ?? Date.now()) >= muteWait) {
        // A line that is gone is no fault of the program.
        const seen = this.leases.current()?.seen;
        if (seen && Date.now() - seen > 60 * SECOND) this.leases.end("silent");
        return this.leave(run);
      }
    }
    if (!result) {
      if (run.away || run.launched || Date.now() - (run.started ?? 0) < 90000)
        return this.next(run, 5000);
      return this.finish(run, preflight(run, "expired"));
    }
    if (!run.launched && result.state !== "empty")
      return this.fail(run, preflight(run, "incompatible"));
    if (result.state === "empty") {
      if (run.launched) {
        if (await this.beginAgain(run)) return;
        return this.fail(run, unconfirmed);
      }
      // A rolling release can briefly serve the previous image. Never stage
      // private film or a cache for a job that image cannot process.
      if (
        result.protocol !== filmProtocol ||
        result.asks !== asksVersion ||
        job.quote.protocol !== filmProtocol ||
        ((run.away || run.given) && !result.fetch)
      )
        return this.fail(run, preflight(run, "incompatible"));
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
        if (!file) return this.fail(run, preflight(run, "input"));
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
            body: stored(this.env.HONE_FILM, key, file),
          }),
        );
        if (r.status >= 500) {
          await r.body?.cancel();
          throw new DeliveryError();
        }
        if (r.status !== 204) return this.fail(run, preflight(run, "input"));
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
            body: {
              length: piece.bytes,
              open: () => readSaved(this.env, job, saved, piece),
            },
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
          liveWeights("review", undefined, run.nets),
          !!run.away && this.leases.current()?.place === "own",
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
      const until = Math.min(
        run.deadline ?? 0,
        (run.away && this.leases.current()?.until) || Number.POSITIVE_INFINITY,
      );
      const remaining = Math.floor((until - Date.now()) / SECOND);
      if (remaining < minimumRunSeconds(job.quote))
        return this.fail(run, preflight(run, "expired"));
      const film = await this.filmSource(run, job);
      const body = envelope(
        job,
        this.env,
        remaining,
        film,
        run.saved,
        // An older film program refuses a job with a field it does not know.
        result.sheets ? this.dressed : undefined,
      );
      const rink =
        result.rink && (await keptRink(this.env.HONE_FILM, body.recording));
      // Another place may read what the container still has to download.
      const stands =
        !run.away &&
        !!result.fetch &&
        leaves(job) &&
        body.archiveFirst &&
        (film?.length ?? 0) < job.quote.downloads;
      if (stands) run.stands = true;
      run.launched = true;
      const passOver = result.passOver === true;
      // A job stopped meanwhile keeps its ledger cleared.
      this.open();
      openAsks(this.ctx.storage, result.cheapFirst === true, passOver);
      await this.next(run, 15000);
      const accepted = await fetch("/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          ...(stands && { fetch: true }),
          ...(passOver && { passOver }),
          ...(rink && { rink }),
        }),
      });
      if (accepted.status !== 202) return this.fail(run, unconfirmed);
      if (!stands) this.answer(job, fetch, run.away ?? 0);
      return this.next(run, 5000);
    }
    if (
      (result.state === "recording" || result.state === "running") &&
      (run.away || !run.stands || run.reads)
    )
      this.answer(job, fetch, run.away ?? 0);
    if (result.state === "recording") {
      // Only the container signs in.
      if (run.away) return this.leave(run);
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
      const halves = run.master?.halves;
      if (run.given && halves) {
        const have = result.film?.have;
        expectVideo(typeof have === "number" && Number.isSafeInteger(have));
        if (have < run.given) {
          const tries = have > (run.fed ?? -1) ? 0 : (run.stalls ?? 0) + 1;
          if (tries >= 3) return this.fail(run, unconfirmed);
          const check = await this.ask(run, {
            action: "check",
            delivery: true,
          });
          if (!check) return this.again(run);
          if (!check.allowed) return this.finish(run, unconfirmed);
          // Kept even when the send fails: the program got this far.
          run.fed = have;
          await sendFilm(
            this.env.HONE_FILM,
            fetch,
            job,
            halves,
            run.given,
            have,
          );
          run.stalls = tries;
          return this.next(run, tries ? SECOND * 2 ** tries : 1);
        }
        run.fed = have;
        // More may come. The first send of those is not one without progress.
        run.stalls = -1;
      }
      if (run.away) return this.next(run, 9000);
      const chosen =
        run.stands && (await this.settleReader(run, job, fetch, result.halves));
      if (typeof chosen === "number") return this.next(run, chosen);
      const held = await this.load(run, job, fetch, result);
      if (typeof held === "object") return this.finish(run, held);
      return this.next(run, held ?? 9000);
    }
    // A finished answer can come from a container that started before the last
    // deploy: its form is the one before this one, which can carry no number.
    if (
      (result.state === "complete" || result.state === "failed") &&
      result.protocol !== undefined &&
      result.protocol !== filmProtocol &&
      result.protocol !== filmProtocol - 1
    )
      return this.fail(run, unconfirmed);
    // The processor has already reported the transfer. A reset or stale
    // terminal response cannot lower that checkpoint, even after eviction.
    expectVideo(result.state === "complete" || result.state === "failed");
    const certain = result.state === "complete" || result.uncertain === false;
    // Before a late price lowers it here. No other place could settle such a job.
    const before =
      run.billed?.program ?? (run.known ?? run.partial)?.openaiMicros;
    if (
      before !== undefined &&
      result.openaiMicros < before &&
      before > (askedMost(this.ctx.storage) ?? 0) &&
      !askedFor(this.ctx.storage, { openaiMicros: before })
    ) {
      run.sank = true;
      return this.finish(run, unconfirmed);
    }
    // Whatever failed there, the container reads the film as it always does.
    if (
      (run.away && result.state === "failed") ||
      (certain && !askedFor(this.ctx.storage, result))
    )
      return this.fail(run, unconfirmed);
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
        (run.billed?.program ?? prior.openaiMicros) !== result.openaiMicros ||
        prior.anthropicMicros !== other ||
        (result.state === "failed" && result.uncertain !== false))
    ) {
      // Conflicting terminal replies invalidate the final debit. Workshop
      // retains its last accepted checkpoint, and takes nothing below it.
      run.partial = prior;
      delete run.known;
      return this.fail(run, unconfirmed);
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
    // A new program's bill can leave out what was paid before it began.
    if (certain && (run.restarted || run.moved) && !run.billed) {
      this.open();
      run.billed = {
        program: result.openaiMicros,
        settled: Math.max(
          result.openaiMicros,
          askedMost(this.ctx.storage) ?? 0,
          run.metered ?? 0,
        ),
      };
      this.ctx.storage.kv.put("run", run);
    }
    const debits = run.billed
      ? { ...result, openaiMicros: run.billed.settled }
      : result;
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
        const usage = meter(job, debits);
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
            timed(this.film(!!run.away)),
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
              usage: meter(job, debits),
              error: result.error,
            },
        result,
      );
    }
    const usage = meter(job, debits);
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
    const billed = run.billed?.program;
    // A reading without plays screens nothing.
    if (!job.request.recordOnly)
      checkedScreening(
        job.quote,
        job.endsAt - job.startsAt,
        { ...result, billed },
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
          ...(result.advice === undefined ? [] : [{ advice: result.advice }]),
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
      // A master still growing holds the first parts only.
      const first = masterIndex(keep.replay);
      first.parts = first.parts.slice(0, run.master.parts);
      startTransfer(job, { replay: first, clips: [] }, run.master);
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
        timed(this.film(!!run.away)).put(key, body, {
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
              timed(this.film(!!run.away)),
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
          timed(this.film(!!run.away)),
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
        ...(result.advice && { advice: result.advice }),
        ...(result.verificationMicros !== undefined && {
          verificationMicros: result.verificationMicros,
        }),
        ...(result.crossChecks !== undefined && {
          crossChecks: result.crossChecks,
        }),
        ...(result.screening && { screening: result.screening }),
        ...(billed !== undefined && { billed }),
        usage,
      },
    };
    return this.publish(run, review, result);
  }
  async alarm(): Promise<void> {
    if (await this.bodies.alarm()) return;
    if (await this.counting.alarm()) return;
    if (await this.saving.alarm()) return;
    if (await this.nightly.alarm()) return;
    this.dropWaiting(true);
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
        this.dropWaiting();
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
          run.job.quote.downloads > 0 && !run.master?.published,
          run.deadline,
        ),
      );
      if (!reserved) {
        // One that comes back keeps the time it has left.
        if (!run.moved) run.deadline = undefined;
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
    // No film program begins on a recording while sign-in is held, nor one that begins
    // again and still has half hours to buy. Film that is already stored needs no sign-in.
    if (
      !run.launched &&
      !run.away &&
      (run.restarted || (!container.running && !run.started)) &&
      !run.master?.published &&
      run.job.quote.downloads > 0 &&
      !(await this.answered(maySignIn(this.env)))
    )
      return this.finish(run, preflight(run, "login_held"));
    const began = Date.now();
    try {
      if (run.away) return await this.beside(run, run.job, container);
      if (!container.running) {
        if (run.started && (await this.beginAgain(run))) return;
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
    } catch (thrown) {
      let error = thrown;
      if (this.ctx.storage.kv.get("closed")) return;
      if (run.receipt || run.review) throw error;
      // What failed may be the end of the lease.
      if (run.away && this.leases.current()?.n !== run.away)
        return this.next(run, 1);
      // What failed may be the container's end.
      if (!container.running)
        try {
          if (await this.beginAgain(run)) return;
        } catch (failed) {
          // The store did not answer: tried again like any other delivery.
          error = failed;
        }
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
      await this.fail(
        run,
        run.launched ? unconfirmed : preflight(run, "input"),
      );
    }
  }
}

import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../env";
import { sha256Hex } from "../../sha256";
import type { BudgetUsage } from "./budget";
import {
  emptyUsage,
  filmProtocol,
  minimumRunSeconds,
  processingWindow,
} from "./budget-pricing";
import { canonicalBlocks, type RecordingQuote } from "./coordinator";
import { expectVideo, jobKey } from "./evidence";
import { iceRink } from "./ice-rinks";
import {
  type Dispatch,
  privateSession,
  type Reply,
  sources,
  type Ticket,
  type Update,
} from "./jobs";
import { cachedClipCount, type ReplayManifest } from "./replay-format";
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
import { checkedScreening } from "./screening";
import { clipStillBytes, clipStillLimit, validStills } from "./stills";
import type { Coverage, ReviewedClip, ScreenReceipt } from "./video-api";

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
};
type Status =
  | { state: "empty"; protocol?: number }
  | { state: "running"; downloads?: number; master?: ReplayManifest }
  | RecordingQuote
  | Complete
  | (Debits & {
      state: "failed";
      protocol?: number;
      error: string;
      uncertain: boolean;
      replay?: ReplayManifest;
    });
type Run = {
  ticket: Ticket;
  token: string;
  job?: Dispatch;
  deadline?: number;
  started?: number;
  launched?: boolean;
  staged: number;
  received: number;
  stored: string[];
  // Clips whose stills were written, and whether to stop trying for them.
  pictured?: string[];
  unpictured?: boolean;
  replay?: Transfer;
  master?: Transfer;
  deliveryRetries?: number;
  /** The call that failed last, and how often in a row. */
  unanswered?: { call: string; times: number };
  resultVersion?: string;
  // The evidence list first seen. A later one leaves the review as it was.
  evidenceVersion?: string;
  expires?: number;
  receipt?: Update;
  waiting?: boolean;
  admitted?: boolean;
  recorded?: number;
  partial?: Debits;
  known?: BudgetUsage;
};
// The coordinator may hold a place, or a turn in line, for this run. A deadline
// means it was asked for one, whether or not its answer arrived.
const placed = (run: Run) => !!(run.admitted || run.waiting || run.deadline);
const SECOND = 1000;
// The longest wait between tries and one unanswered call < this < the 60 seconds
// budget-pricing.ts keeps for the end of a job.
const IDLE = 45 * SECOND;
const LONGEST_WAIT = 30 * SECOND;
const CALL_LIMIT = 12 * SECOND;
// A complete receipt must fit atomically alongside the job and transfer
// cursors after eviction. Real full-size reviews use well under 1 MiB.
const maxReceiptBytes = 2 * 1024 ** 2;
export function meter(
  { quote: q, perDownloadMicros }: Dispatch,
  result: Debits,
): BudgetUsage {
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
    recordingMicros: result.downloads
      ? q.recordingMicros - (q.downloads - result.downloads) * perDownloadMicros
      : 0,
  };
}

// Construct only at the moment of submission. This body must never go into
// durable storage or an error report. No identity or source object key leaves.
export function envelope(j: Dispatch, env: Runtime, windowSeconds?: number) {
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
    maxClips,
    ...(j.quote.screenWindows !== undefined && {
      screenWindows: j.quote.screenWindows,
      ...(j.quote.profile && { profile: j.quote.profile }),
    }),
    openaiMicros,
    footageMinutes,
    downloads,
    upgrade,
    openaiKey: env.HONE_OPENAI_API_KEY,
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
  }
  async start(ticket: Ticket): Promise<void> {
    const { storage } = this.ctx;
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
    await this.ctx.container?.destroy().catch(() => {});
    // A release that fails is told to the caller, who stops the job once more.
    if (run && placed(run))
      await this.answered(
        this.coordinator().release(this.ctx.id.toString(), null, true),
      );
    storage.kv.delete("run");
    await storage.deleteAlarm();
  }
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
    );
  }
  // A call that hangs would hold the alarm, and with it the container and the
  // place. Past the limit it is a failed call: what it does later is ignored, so
  // only a call that is safe to repeat goes through here.
  private async answered<T>(asked: PromiseLike<T>) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("No answer")), CALL_LIMIT);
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
  // Longer after each failure in a row, and never past the deadline.
  private again(run: Run) {
    const wait = 5000 * 2 ** ((run.unanswered?.times ?? 1) - 1);
    const left = (run.deadline ?? 0) - Date.now();
    return this.next(run, Math.max(1, Math.min(wait, LONGEST_WAIT, left)));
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
    if (receipt.action === "failed" && receipt.uncertain && run.known)
      receipt = {
        action: "failed",
        uncertain: false,
        usage: run.known,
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
    if (placed(run)) {
      const debit =
        receipt.action === "complete"
          ? receipt.result.usage.downloads
          : receipt.action === "failed" && !receipt.uncertain
            ? receipt.usage?.downloads
            : null;
      await this.answered(
        this.coordinator().release(this.ctx.id.toString(), debit ?? null, true),
      );
    }
    const reply = await this.call(run, receipt);
    const paths = run.job ? sources(run.job) : [];
    if (reply.state !== "complete") paths.push(...run.stored);
    else if (run.job && reply.discard) {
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
      const keep = new Set(keysForReplay(prefix, kept));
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
    if (paths.length) await clearFilm(this.env.HONE_FILM, paths);
    this.ctx.storage.kv.put("closed", true);
    this.ctx.storage.kv.delete("run");
    await this.ctx.storage.deleteAlarm();
  }
  private async progress(run: Run, job: Dispatch, container: Container) {
    const port = container.getTcpPort(8080);
    const fetch = (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${run.token}`);
      const deadline = AbortSignal.timeout(
        Math.max(1, (run.deadline ?? 0) - Date.now()),
      );
      return port.fetch(`http://hone.internal${path}`, {
        ...init,
        headers,
        redirect: "error",
        signal: init.signal
          ? AbortSignal.any([deadline, init.signal])
          : deadline,
      });
    };
    const status = await fetch("/status").catch(() => null);
    if (!status?.ok) {
      if (Date.now() - (run.started ?? 0) < 90000 || run.launched)
        return this.next(run, 5000);
      return this.finish(run, preflight(run, "expired"));
    }
    const result = await status.json<Status>();
    if (!run.launched && result.state !== "empty")
      return this.finish(run, preflight(run, "incompatible"));
    if (result.state === "empty") {
      if (run.launched) return this.finish(run, unconfirmed);
      // A rolling release can briefly serve the previous image. Never stage
      // private film or a cache for a job that image cannot process.
      if (
        result.protocol !== filmProtocol ||
        job.quote.protocol !== filmProtocol
      )
        return this.finish(run, preflight(run, "incompatible"));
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
      await this.next(run, 15000);
      const accepted = await fetch("/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(envelope(job, this.env, remaining)),
      });
      if (accepted.status !== 202) return this.finish(run, unconfirmed);
      return this.next(run, 5000);
    }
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
              this.env.HONE_FILM,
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
        if (
          check.allowed &&
          !(await transferParts(
            this.env.HONE_FILM,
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
      return this.finish(
        run,
        result.uncertain !== false
          ? unconfirmed
          : {
              action: "failed",
              uncertain: false,
              usage: meter(job, result),
              error: result.error,
            },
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
          { ...result, versions: undefined, evidence: undefined },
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
      if (!run.stored.includes(key)) {
        run.stored.push(key);
        this.ctx.storage.kv.put("run", run);
      }
      const body = media.body;
      await delivery(() =>
        this.env.HONE_FILM.put(key, body, {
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
        if (!run.stored.includes(key)) {
          run.stored.push(key);
          this.ctx.storage.kv.put("run", run);
        }
        try {
          if (
            (await copyStills(
              this.env.HONE_FILM,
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
      if (
        !(await transferParts(
          this.env.HONE_FILM,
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
    const evidence = await copyEvidence(
      this.env.HONE_FILM,
      fetch,
      job,
      run.evidenceVersion === evidenceVersion ? listed : undefined,
      (key) => {
        if (run.stored.includes(key)) return;
        run.stored.push(key);
        this.ctx.storage.kv.put("run", run);
      },
    );
    if (evidence.evidence !== "stored") {
      const prefix = evidencePrefix(
        job.guildId,
        job.teamId,
        job.id,
        job.level === "own",
      );
      // Also what an earlier try wrote. What cannot be cleared now goes with the film.
      await clearFilm(
        this.env.HONE_FILM,
        run.stored.filter((key) => key.startsWith(prefix)),
      ).catch(() => {});
    }
    return this.finish(run, {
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
      ...(replay && { replay: { parts: replay.parts, mapped: replay.mapped } }),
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
        ...(result.verificationMicros !== undefined && {
          verificationMicros: result.verificationMicros,
        }),
        ...(result.crossChecks !== undefined && {
          crossChecks: result.crossChecks,
        }),
        ...(result.screening && { screening: result.screening }),
        usage,
      },
    });
  }
  async alarm(): Promise<void> {
    const run = this.ctx.storage.kv.get<Run>("run");
    if (!run) return;
    if (run.receipt) return this.finish(run, run.receipt);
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
      if (run.receipt) throw error;
      if (error instanceof DeliveryError && (run.deliveryRetries ?? 0) < 2) {
        const n = run.deliveryRetries ?? 0;
        const delay = 1000 * 2 ** n;
        if ((run.deadline ?? 0) > Date.now() + delay) {
          run.deliveryRetries = n + 1;
          return this.next(run, delay);
        }
      }
      await this.finish(
        run,
        run.launched ? unconfirmed : preflight(run, "input"),
      );
    }
  }
}

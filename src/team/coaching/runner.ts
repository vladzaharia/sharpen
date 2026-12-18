import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../env";
import type { BudgetQuote, BudgetUsage } from "./budget";
import { emptyUsage } from "./budget-pricing";
import { canonicalBlocks, type RecordingQuote } from "./coordinator";
import { expectVideo, jobKey } from "./evidence";
import {
  type Dispatch,
  type Reply,
  sources,
  type Ticket,
  type Update,
} from "./jobs";
import { cachePath, clipPath, type Runtime } from "./resources";
import type { Coverage, ReviewedClip } from "./video-api";

type Debits = {
  openaiMicros: number;
  anthropicMicros: number;
  downloads: number;
};
type Complete = Debits & {
  state: "complete";
  reviewed: number;
  clips: ReviewedClip[];
  coverage: Coverage;
  cache: boolean;
};
type Status =
  | { state: "empty" | "running"; downloads?: number }
  | RecordingQuote
  | Complete
  | (Debits & { state: "failed"; error: string; uncertain: boolean });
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
  receipt?: Update;
  admitted?: boolean;
  recorded?: number;
  known?: BudgetUsage;
};
const SECOND = 1000;
const IDLE = 45 * SECOND;
// The standard-3 ceiling includes both cores, allocated memory and disk.
// Keep 1/3 of the hold for staging, R2, Workers and the shutdown margin.
export function processingWindow(q: BudgetQuote) {
  const seconds = Math.floor(
    ((q.processingMicros + q.attemptMicros) * 2) / (3 * 62),
  );
  return Math.max(0, Math.min(6 * 3600, seconds - 60)) * SECOND;
}
export function meter(
  { quote: q, perDownloadMicros }: Dispatch,
  result: Debits,
): BudgetUsage {
  for (const key of ["openaiMicros", "anthropicMicros", "downloads"] as const)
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
    anthropicMicros: result.anthropicMicros,
    downloads: result.downloads,
    downloadMinutes: 30 * result.downloads,
    recordingMicros: result.downloads
      ? q.recordingMicros - (q.downloads - result.downloads) * perDownloadMicros
      : 0,
  };
}

// Construct only at the moment of submission. This body must never go into
// durable storage or an error report. No identity or source object key leaves.
export function envelope(j: Dispatch, env: Runtime) {
  const { assignment, feeds, recording } = j.request;
  const {
    openaiMicros,
    anthropicMicros,
    footageMinutes,
    downloads,
    clips: maxClips,
    upgrade,
  } = j.quote;
  const provider = downloads
    ? env.HONE_LIVEBARN_TOKEN?.trim()
      ? { livebarnToken: env.HONE_LIVEBARN_TOKEN.trim() }
      : {
          livebarnEmail: env.HONE_LIVEBARN_EMAIL,
          livebarnPassword: env.HONE_LIVEBARN_PASSWORD,
        }
    : {};
  return {
    kind: j.kind,
    level: j.level,
    startsAt: j.startsAt,
    endsAt: j.endsAt,
    expectedSide: assignment.expectedSide,
    numbers: assignment.numbers.map(({ number, goalie }) => ({
      number,
      goalie,
    })),
    jerseyColors: assignment.colors,
    feeds: upgrade
      ? []
      : feeds.map(({ angle, offset, seconds }) => ({ angle, offset, seconds })),
    recording: upgrade ? undefined : recording,
    maxClips,
    openaiMicros,
    anthropicMicros,
    footageMinutes,
    downloads,
    upgrade,
    openaiKey: env.HONE_OPENAI_API_KEY,
    anthropicKey: env.HONE_ANTHROPIC_API_KEY,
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
  private async call(run: Run, update: Update): Promise<Reply> {
    return this.env.WORKSHOPS.getByName(run.ticket.guildId).honeLifecycle(
      run.ticket,
      update,
    );
  }
  private async next(run: Run, delay: number) {
    this.ctx.storage.kv.put("run", run);
    await this.ctx.storage.setAlarm(Date.now() + delay);
  }
  private coordinator() {
    return this.env.HONE_COORDINATOR.getByName("installation");
  }
  private async checkpoint(run: Run, usage: BudgetUsage) {
    await this.call(run, { action: "meter", usage });
  }
  private async finish(run: Run, receipt: Update) {
    if (receipt.action === "failed" && receipt.uncertain && run.known)
      receipt = {
        action: "failed",
        uncertain: false,
        usage: run.known,
        error: "delivery",
      };
    run.receipt = receipt;
    // The same terminal receipt can be redelivered after an eviction. No
    // retry ever crosses the provider boundary.
    await this.next(run, 30000);
    await this.ctx.container?.destroy().catch(() => {});
    if (run.admitted) {
      const debit =
        receipt.action === "complete"
          ? receipt.result.usage.downloads
          : receipt.action === "failed" && !receipt.uncertain
            ? receipt.usage?.downloads
            : null;
      await this.coordinator().release(
        this.ctx.id.toString(),
        debit ?? null,
        true,
      );
    }
    const reply = await this.call(run, receipt);
    const paths = run.job ? sources(run.job) : [];
    if (reply.state !== "complete") paths.push(...run.stored);
    if (reply.state === "complete" && run.job?.previous)
      paths.push(
        cachePath(run.ticket.guildId, run.ticket.teamId, run.job.previous),
      );
    if (paths.length) await this.env.HONE_FILM.delete(paths);
    this.ctx.storage.kv.put("closed", true);
    this.ctx.storage.kv.delete("run");
    await this.ctx.storage.deleteAlarm();
  }
  private async progress(run: Run, job: Dispatch, container: Container) {
    const port = container.getTcpPort(8080);
    const fetch = (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${run.token}`);
      return port.fetch(`http://hone.internal${path}`, {
        ...init,
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(
          Math.max(1, (run.deadline ?? 0) - Date.now()),
        ),
      });
    };
    const status = await fetch("/status").catch(() => null);
    if (!status?.ok) {
      if (Date.now() - (run.started ?? 0) < 90000 || run.launched)
        return this.next(run, 5000);
      return this.finish(run, preflight(run, "timeout"));
    }
    const result = await status.json<Status>();
    if (result.state === "empty") {
      if (run.launched) return this.finish(run, unconfirmed);
      const paths = job.previous
        ? [cachePath(job.guildId, job.teamId, job.previous)]
        : sources(job);
      const key = paths[run.staged];
      if (key) {
        const file = await this.env.HONE_FILM.get(key);
        if (!file) return this.finish(run, preflight(run, "input"));
        const r = await fetch(
          job.previous ? "/cache" : `/input/${run.staged}`,
          {
            method: "PUT",
            headers: {
              "Content-Length": String(file.size),
              "Content-Type": "application/octet-stream",
            },
            body: file.body,
          },
        );
        if (r.status !== 204) return this.finish(run, preflight(run, "input"));
        run.staged++;
        return this.next(run, 1);
      }
      if (!(await this.call(run, { action: "check" })).allowed)
        return this.finish(run, preflight(run, "disabled"));
      run.launched = true;
      await this.next(run, 15000);
      const accepted = await fetch("/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(envelope(job, this.env)),
      });
      if (accepted.status !== 202) return this.finish(run, unconfirmed);
      return this.next(run, 5000);
    }
    if (result.state === "recording") {
      const blocks = canonicalBlocks(job, result);
      const allowed =
        run.launched === true &&
        blocks.length > 0 &&
        (await this.call(run, { action: "check" })).allowed === true &&
        (await this.coordinator().authorize(this.ctx.id.toString(), blocks));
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
        await this.checkpoint(run, usage);
        await this.coordinator().release(
          this.ctx.id.toString(),
          result.downloads,
          false,
        );
        run.recorded = result.downloads;
      }
      return this.next(run, 9000);
    }
    if (result.state === "failed") {
      if (result.uncertain === true)
        await this.checkpoint(run, meter(job, result));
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
    expectVideo(
      result.state === "complete" &&
        Array.isArray(result.clips) &&
        result.clips.length <= job.quote.clips,
    );
    const usage = meter(job, result);
    if (!run.known) {
      run.known = usage;
      this.ctx.storage.kv.put("run", run);
      await this.checkpoint(run, usage);
    } else expectVideo(JSON.stringify(usage) === JSON.stringify(run.known));
    const store = async (
      path: string,
      key: string,
      limit: number,
      mime: string,
    ) => {
      const media = await fetch(path);
      const bytes = Number(media.headers.get("Content-Length"));
      expectVideo(
        media.status === 200 &&
          media.body &&
          Number.isSafeInteger(bytes) &&
          bytes > 0 &&
          bytes <= limit,
      );
      run.stored.push(key);
      await this.env.HONE_FILM.put(key, media.body, {
        httpMetadata: { contentType: mime, cacheControl: "private, no-store" },
      });
    };
    // Bound R2 writes and connection count in a single alarm invocation.
    for (const c of result.clips.slice(run.received, run.received + 8)) {
      expectVideo(jobKey(c.id));
      await store(
        `/clip/${c.id}`,
        clipPath(job.guildId, job.teamId, job.id, c.id),
        64 * 1024 ** 2,
        "video/mp4",
      );
      run.received++;
    }
    if (run.received < result.clips.length) return this.next(run, 1);
    const cache = job.level === "medium" && result.cache === true;
    if (cache)
      await store(
        "/cache",
        cachePath(job.guildId, job.teamId, job.id),
        256 * 1024 ** 2,
        "application/zip",
      );
    return this.finish(run, {
      action: "complete",
      cache,
      result: {
        coverage: result.coverage,
        clips: result.clips,
        reviewed: result.reviewed,
        usage,
      },
    });
  }
  async alarm(): Promise<void> {
    const run = this.ctx.storage.kv.get<Run>("run");
    if (!run) return;
    if (run.receipt) return this.finish(run, run.receipt);
    if (!run.job) {
      const { dispatch, state, allowed } = await this.call(run, {
        action: "begin",
      });
      // The Workshop may have committed the first claim just before eviction.
      // No launch is possible until this object durably records its dispatch.
      if (!dispatch && state === "running" && allowed === false)
        return this.finish(run, preflight(run, "disabled"));
      if (!dispatch) {
        this.ctx.storage.kv.delete("run");
        this.ctx.storage.kv.put("closed", true);
        return;
      }
      run.job = dispatch;
      run.deadline = Date.now() + processingWindow(dispatch.quote);
    }
    if (!run.admitted && run.deadline && Date.now() < run.deadline) {
      await this.next(run, 30000);
      const reserved = await this.coordinator().enter(
        this.ctx.id.toString(),
        run.job.quote.downloads > 0,
        run.deadline,
      );
      if (!reserved) return this.next(run, 15000);
      run.admitted = true;
    }
    const container = this.ctx.container;
    if (!container || !run.deadline || Date.now() >= run.deadline)
      return this.finish(
        run,
        run.launched ? unconfirmed : preflight(run, "timeout"),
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
        container.start({
          enableInternet: true,
          env: { HONE_RUN_TOKEN: run.token },
        });
        run.started = Date.now();
        this.ctx.storage.kv.put("run", run);
        await container.setInactivityTimeout(IDLE);
        return this.next(run, 2000);
      }
      await this.progress(run, run.job, container);
    } catch (error) {
      if (run.receipt) throw error;
      await this.finish(
        run,
        run.launched ? unconfirmed : preflight(run, "input"),
      );
    }
  }
}

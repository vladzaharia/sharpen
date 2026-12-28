import { DurableObject } from "cloudflare:workers";
import { fault } from "../../src/fault";
import { asksVersion } from "../../src/team/coaching/asks";
import { filmProtocol } from "../../src/team/coaching/budget-pricing";
import type { LeaseRunner } from "../../src/team/coaching/places/doors";
import {
  type Answer,
  type Ask,
  type Handed,
  type Lease,
  Leases,
  type Message,
  type Put,
} from "../../src/team/coaching/places/lease";
import {
  type Handover,
  handover,
  handWeights,
  liveWeights,
} from "../../src/team/coaching/weights";
import type { Env } from "./index";
import type { LessonsOrder, Made } from "./orders";

// One try at one order, by a lease of the app's own kind. An object has one try, so a late message never meets another.
// Every step may be cut off and run again. The index hears of the end before the machine does.

const second = 1000;
/** A step that was cut off begins again after this. */
const watch = 30 * second;
const callWait = 12 * second;
/** For a file of this size, on a home line of 5 Mbit/s. */
const fileWait = (bytes: number) => 120 * second + bytes / 625;
const beginEvery = 3 * second;
const lookEvery = 9 * second;
/** Failures in a row of one step. */
const patience = 6;
/** How often one try begins the order. */
const maxBegins = 3;
/** The machine still calls after the end, and hears a word instead of nothing. */
const keptFor = 15 * 60 * second;
/** The most bytes in one call to the film program. A test sets it lower. */
export const most = { given: 100_000_000 };
const MAX_MADE = 256 * 1024 ** 2;
const MAX_FILES = 50;

export type Job = {
  /** The film's folder and the file in it. */
  film: string;
  file: string;
  order: LessonsOrder;
  until: number;
};
/** Fixed words. `cut` says nothing of the film: the machine was wanted, was gone, or the night was over. */
export type End =
  | { end: "done"; files: string[] }
  | { end: "failed"; why: string }
  | { end: "cut"; why: string };
type Work = {
  job: Job;
  stage: "read" | "take" | "gone";
  n?: number;
  /** Bytes of the film handed over. */
  sent: number;
  weights?: Handover;
  begins: number;
  made: Made[];
  /** The kept files, in the order of `made`. */
  files: string[];
  /** Every file a write was begun for. */
  begun: string[];
  fails: number;
  end?: End;
};
/** The step belongs to a try that ended meanwhile. */
class Over extends Error {}

/** Why a lease ended that says something of the film, as in the app's night readings. */
const itsFault = new Set(["program", "again", "time"]);
function endOf(lease: Lease, job: Job): End {
  const why = lease.ended?.why ?? "start";
  // The end of the night is not the film's.
  const night = why === "time" && lease.until === job.until;
  return itsFault.has(why) && !night && !lease.paused
    ? { end: "failed", why }
    : { end: "cut", why: night ? "night" : why };
}

/** The file that proves a part. `numbers.json` is made of every film, and proves none. */
const partFile = {
  record: /^record\.tar$/,
  numbers: /^numbers-\d+\.tar$/,
  puck: /^puck\.npz$/,
};

/** The list of what was made, with something of every part that was asked for, or null. */
function madeOf(files: unknown, keep: LessonsOrder["keep"]): Made[] | null {
  if (!Array.isArray(files) || !files.length || files.length > MAX_FILES)
    return null;
  const fits = files.every(
    (file: Partial<Made> | null) =>
      typeof file?.name === "string" &&
      /^[a-z0-9][a-z0-9.-]{0,59}$/.test(file.name) &&
      Number.isInteger(file.bytes) &&
      Number(file.bytes) > 0 &&
      Number(file.bytes) <= MAX_MADE &&
      typeof file.sha256 === "string" &&
      /^[0-9a-f]{64}$/.test(file.sha256),
  );
  const names = new Set(files.map(({ name }) => name));
  const whole = keep.every((part) =>
    files.some((file) => partFile[part].test(file?.name)),
  );
  return fits && whole && names.size === files.length
    ? files.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 }))
    : null;
}

export class LabRunner extends DurableObject<Env> implements LeaseRunner {
  private readonly leases: Leases;
  /** Of the step that is running. */
  private making = new AbortController();
  /** The write of a kept file that is under way. */
  private keeping: Promise<unknown> = Promise.resolve();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.leases = new Leases({
      id: ctx.id.toString(),
      storage: ctx.storage,
      film: env.FILMS,
      settled: () => this.keeping,
      ended: () => void ctx.storage.setAlarm(Date.now()),
    });
  }

  /** The index sends it until the try is over. A known one goes on. */
  async start(job: Job): Promise<void> {
    if (this.work()) return;
    const { recording } = job.order;
    await this.leases.open(
      "own",
      { request: { recording, feeds: [] } },
      { package: this.env.HONE_PACKAGE, deadline: job.until },
      () =>
        this.save({
          job,
          stage: "read",
          n: this.leases.current()?.n,
          sent: 0,
          begins: 0,
          made: [],
          files: [],
          begun: [],
          fails: 0,
        }),
    );
    await this.ctx.storage.setAlarm(Date.now() + 1);
  }

  hand(place: "own"): Handed | null {
    return this.leases.hand(place);
  }
  lease(n: number, hash: string, message: Message): Promise<Answer> {
    return this.leases.answer(n, hash, message);
  }
  drop(place: "own", offered?: boolean): boolean {
    const dropped = this.leases.drop(place, offered);
    if (dropped) this.making.abort();
    return dropped;
  }
  /** Its film was taken out. False when there is nothing to end, because the order never came. */
  stop(): boolean {
    const work = this.work();
    if (!work) return false;
    this.drop("own", true);
    return true;
  }

  override async alarm() {
    const work = this.work();
    if (!work) return;
    const { storage } = this.ctx;
    if (work.stage === "gone") {
      await storage.setAlarm(Date.now() + watch);
      // A write that a restart cut off may have landed since.
      if (work.begun.length)
        await this.env.HONE_LAB.getByName("lab").sweep(
          work.job.film,
          work.begun,
        );
      await storage.deleteAll();
      await storage.deleteAlarm();
      return;
    }
    // Set first: whatever kills this step, there is a next one.
    await storage.setAlarm(Date.now() + watch);
    this.making = new AbortController();
    try {
      await (work.end ? this.close(work, work.end) : this.step(work));
    } catch (error) {
      this.making.abort();
      if (error instanceof Over) await storage.setAlarm(Date.now() + 1);
      else await this.failed(error);
    }
  }

  private work() {
    return this.ctx.storage.kv.get<Work>("work");
  }
  private save(work: Work) {
    this.ctx.storage.kv.put("work", work);
  }
  private async next(work: Work, wait = 1) {
    this.save({ ...work, fails: 0 });
    await this.ctx.storage.setAlarm(Date.now() + wait);
  }
  private end(work: Work, end: End) {
    return this.next({ ...work, end });
  }
  private async failed(error: unknown) {
    const work = this.work();
    if (!work) return;
    // Why a lease ended says more than the step that broke off with it.
    if (!work.end && this.leases.last()?.ended) return this.next(work);
    const fails = work.fails + 1;
    // An end is told until it is heard.
    if (!work.end && fails >= patience) {
      console.error(
        JSON.stringify({ event: "lab_step_failed", fault: fault(error) }),
      );
      return this.end(work, { end: "failed", why: "patience" });
    }
    this.save({ ...work, fails });
    const wait = Math.min(300, 5 * 2 ** work.fails) * second;
    await this.ctx.storage.setAlarm(Date.now() + wait);
  }
  private limit(ms: number) {
    return AbortSignal.any([this.making.signal, AbortSignal.timeout(ms)]);
  }

  private async step(work: Work) {
    const lease = this.leases.last();
    if (!lease || lease.n !== work.n) throw new Error("No lease is kept");
    if (lease.ended) return this.end(work, endOf(lease, work.job));
    // It begins in its own time, and a pause too long ends the lease by itself.
    if (!lease.program || lease.paused) return this.next(work, beginEvery);
    const ask = (path: string, init?: Ask) =>
      this.leases.ask(lease.n, path, init);
    if (work.stage === "take") return this.take(work, ask);
    const reply = await ask("/status", { signal: this.limit(callWait) });
    if (!reply.ok) {
      await reply.body?.cancel();
      throw new Error("The film program did not answer");
    }
    const status = await reply.json<Record<string, unknown>>();
    switch (status.state) {
      case "empty":
        if (status.protocol !== filmProtocol || status.asks !== asksVersion)
          return this.end(work, { end: "cut", why: "package" });
        return this.give(work, ask);
      case "running":
        return this.next(work, lookEvery);
      case "complete": {
        const made = madeOf(status.files, work.job.order.keep);
        return made
          ? this.next({ ...work, stage: "take", made })
          : this.end(work, { end: "failed", why: "files" });
      }
      case "failed":
        return this.end(work, { end: "failed", why: wordOf(status.error) });
    }
    throw new Error("The film program did not answer");
  }

  /** The film in pieces one after the other, then the networks, then the order. */
  private async give(work: Work, ask: Asks) {
    const { job, sent } = work;
    const { file, bytes, sha256 } = job.order.whole;
    if (sent < bytes) {
      const length = Math.min(most.given, bytes - sent);
      const last = sent + length === bytes;
      const reply = await ask(`/give/${file}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Hone-Object": sha256,
          "X-Hone-At": String(sent),
          ...(last && { "X-Hone-Last": "1" }),
        },
        body: this.range(`${job.film}/${job.file}`, sent, length),
        signal: this.limit(fileWait(length)),
      });
      await reply.body?.cancel();
      if (!reply.ok) throw new Error("A piece did not arrive");
      return this.next({ ...work, sent: sent + length });
    }
    const weights = work.weights ?? handover((job.until - Date.now()) / 2);
    const state = { ...work, weights };
    const more = await handWeights(
      this.env.HONE_WEIGHTS,
      ask,
      weights,
      () => {
        if (this.work()?.end) throw new Over();
        this.save(state);
      },
      [...liveWeights("review"), ...liveWeights("bodies")],
      true,
    );
    if (more) return this.next(state);
    if (work.begins >= maxBegins)
      return this.end(work, { end: "failed", why: "begins" });
    const reply = await ask("/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(job.order),
      signal: this.limit(callWait),
    });
    if (reply.status === 202) {
      await reply.body?.cancel();
      return this.next({ ...state, begins: work.begins + 1 }, lookEvery);
    }
    if (reply.status >= 500) throw new Error("The film program did not answer");
    const said = await reply
      .json<{ error?: unknown }>()
      .catch((): { error?: unknown } => ({}));
    return this.end(work, { end: "failed", why: wordOf(said.error) });
  }
  private range(key: string, offset: number, length: number): Put {
    return {
      length,
      open: async () => {
        const part = await this.env.FILMS.get(key, {
          range: { offset, length },
        });
        if (!part) throw new Error("The film is gone");
        return part.body;
      },
    };
  }

  /** One file a step. It is listed before its first byte is written, and counts once the bucket has checked its hash. */
  private async take(work: Work, ask: Asks) {
    const made = work.made[work.files.length];
    if (!made) return this.end(work, { end: "done", files: work.files });
    const lab = this.env.HONE_LAB.getByName("lab");
    const id = this.ctx.id.toString();
    const listed = await lab.keep(id, made);
    if (!listed) return this.end(work, { end: "cut", why: "stopped" });
    const begun = [...new Set([...work.begun, listed.file])];
    const taken = { ...work, begun, files: [...work.files, listed.file] };
    if (listed.stored) return this.next(taken);
    this.save({ ...work, begun });
    const reply = await ask(`/made/${made.name}`, {
      signal: this.limit(fileWait(made.bytes)),
    });
    const length = Number(reply.headers.get("Content-Length"));
    if (reply.status !== 200 || !reply.body || length !== made.bytes) {
      await reply.body?.cancel();
      throw new Error("A file did not come");
    }
    // The answer has a fixed length, and breaks off with the lease or the limit.
    const put = this.env.FILMS.put(
      `${work.job.film}/${listed.file}`,
      reply.body,
      { sha256: made.sha256 },
    );
    this.keeping = Promise.allSettled([put]);
    await put;
    if (!(await lab.kept(id, listed.file)))
      return this.end(work, { end: "cut", why: "stopped" });
    return this.next(taken);
  }

  /** What is still being written ends first, so that nothing is left of a film that was taken out. */
  private async close(work: Work, end: End) {
    await this.leases.settle();
    await this.keeping;
    await this.env.HONE_LAB.getByName("lab").over(this.ctx.id.toString(), end);
    const done = end.end === "done";
    this.leases.end(done ? "done" : "stopped", done);
    await this.leases.settle();
    this.save({ ...work, stage: "gone" });
    await this.ctx.storage.setAlarm(Date.now() + keptFor);
  }
}
type Asks = (path: string, init?: Ask) => Promise<Response>;

/** The film program's word, if it is one. */
const wordOf = (error: unknown) =>
  typeof error === "string" && /^[a-z_]{1,40}$/.test(error) ? error : "unknown";

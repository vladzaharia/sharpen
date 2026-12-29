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
  type Weight,
} from "../../src/team/coaching/weights";
import rules from "../../video/teach/rules.json";
import type { Env } from "./index";
import {
  type Gift,
  type LessonsOrder,
  type Made,
  type Said,
  type Spot,
  saidOf,
  type TeachOrder,
  type Told,
  toldOf,
} from "./orders";
import { PARTS } from "./rules";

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
/** A round makes a lesson of each of its games. */
const MAX_FILES = { film: 50, teach: 200 };
/** A state is fetched this often while it teaches, and at the end. */
const stateEvery = 5 * 60 * second;

export type Job = {
  /** What is handed over before the order, one after the other. */
  gifts: Gift[];
  until: number;
} & (
  | { kind: "film"; order: LessonsOrder }
  | { kind: "teach"; order: TeachOrder }
);
/** Fixed words. `cut` says nothing of the film: the machine was wanted, was gone, or the night was over. */
export type End =
  /** `nets`: whether the film program took each network it was handed, by hash. One that did not arrive is not named. */
  | { end: "done"; said?: Said | null; nets?: Record<string, boolean> }
  | { end: "failed"; why: string }
  | { end: "cut"; why: string };
type Work = {
  job: Job;
  stage: "read" | "take" | "gone";
  n?: number;
  /** So many gifts are handed over, and so many bytes of the next. */
  gift: number;
  sent: number;
  weights?: Handover;
  nets?: Record<string, boolean>;
  begins: number;
  made: Made[];
  /** Those that are done with, by name and hash. */
  taken: string[];
  /** Every file a write was begun for. */
  begun: Spot[];
  told?: Told;
  said?: Said | null;
  /** When it was last asked for a state. */
  stateAt?: number;
  fails: number;
  end?: End;
};
/** The step belongs to a try that ended meanwhile. */
class Over extends Error {}

/** Why a lease ended that says something of the film, as in the app's night readings. */
const itsFault = new Set(["program", "again", "time"]);
function endOf(lease: Lease, { job, begins, told }: Work): End {
  const why = lease.ended?.why ?? "start";
  // The end of the night is not the film's. A turn of teaching ends itself before its time, once it has begun.
  const night =
    why === "time" &&
    lease.until === job.until &&
    (job.kind === "film" || (!begins && !told));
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

const nameOf = ({ name, sha256 }: Made) => `${name}:${sha256}`;
const isState = ({ name }: Made) => name.startsWith("state-");

/** The list of what was made, with something of every part that was asked for, or null. */
function madeOf(files: unknown, { kind, order }: Job): Made[] | null {
  if (!Array.isArray(files) || files.length > MAX_FILES[kind]) return null;
  const keep = kind === "film" ? (order as LessonsOrder).keep : [];
  const fits = files.every(
    (file: Partial<Made> | null) =>
      typeof file?.name === "string" &&
      /^[a-z0-9][a-z0-9.-]{0,79}$/.test(file.name) &&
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

/** The networks of a reading: those its order names take the place of the released ones. */
function weightsOf({ weights }: LessonsOrder): Weight[] {
  const live = [...liveWeights("review"), ...liveWeights("bodies")];
  return live.map((weight) => {
    const part = PARTS.find((one) => rules.parts[one].weights === weight.part);
    const given = part && weights?.[part];
    if (!given) return weight;
    const { chip, ...net } = given;
    return {
      part: weight.part,
      file: weight.file,
      ...net,
      ...(chip && { form: chip }),
    };
  });
}
/** The film program refuses a file for these though nothing is wrong with the network. */
const notItsFault = new Set([
  "disk",
  "size",
  "hash",
  "name",
  "network",
  "unknown",
]);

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
    // The teaching program opens no film.
    const recording =
      job.kind === "film"
        ? job.order.recording
        : { venue: "none", surface: "none", view: "pano" as const };
    await this.leases.open(
      "own",
      { request: { recording, feeds: [] } },
      { package: this.env.HONE_PACKAGE, deadline: job.until },
      () =>
        this.save({
          job,
          stage: "read",
          n: this.leases.current()?.n,
          gift: 0,
          sent: 0,
          begins: 0,
          made: [],
          taken: [],
          begun: [],
          fails: 0,
        }),
    );
    await this.ctx.storage.setAlarm(Date.now() + 1);
  }

  /** `kind` picks the program the machine starts. Without it, it is the film program. */
  hand(place: "own"): (Handed & { kind?: "teach" }) | null {
    const handed = this.leases.hand(place);
    return handed && this.work()?.job.kind === "teach"
      ? { ...handed, kind: "teach" }
      : handed;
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
        await this.env.HONE_LAB.getByName("lab").sweep(work.begun);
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
    if (lease.ended) return this.end(work, endOf(lease, work));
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
        if (
          work.job.kind === "film" &&
          (status.protocol !== filmProtocol || status.asks !== asksVersion)
        )
          return this.end(work, { end: "cut", why: "package" });
        return this.give(work, ask);
      case "running":
        return work.job.kind === "film"
          ? this.next(work, lookEvery)
          : this.look(
              { ...work, told: toldOf(status) ?? work.told },
              status,
              ask,
            );
      case "complete": {
        const made = madeOf(status.files, work.job);
        if (!made) return this.end(work, { end: "failed", why: "files" });
        // The state goes first: the round goes on from it, whatever else is lost.
        made.sort((a, b) => Number(isState(b)) - Number(isState(a)));
        const said = saidOf(status.said);
        return this.next({ ...work, stage: "take", made, said });
      }
      case "failed": {
        const why = wordOf(status.error);
        // A full disk says nothing of the film, so it costs no try.
        const end = why === "whole_disk" ? "cut" : "failed";
        return this.end(work, { end, why });
      }
    }
    throw new Error("The film program did not answer");
  }

  /** What a turn has made so far: one file a step, a state only now and then. */
  private async look(work: Work, status: Record<string, unknown>, ask: Asks) {
    const now = Date.now();
    const isDue = now >= (work.stateAt ?? 0) + stateEvery;
    const { files = [], checkpoint } = status;
    const lessons = madeOf(files, work.job) ?? [];
    const states = isDue && checkpoint ? madeOf([checkpoint], work.job) : null;
    const made = [...(states ?? []), ...lessons].find(
      (one) => !work.taken.includes(nameOf(one)),
    );
    if (!made) return this.next(work, lookEvery);
    return this.bring(
      isState(made) ? { ...work, stateAt: now } : work,
      made,
      ask,
    );
  }

  /** The gifts in pieces one after the other, then the networks of a reading, then the order. */
  private async give(work: Work, ask: Asks) {
    const { job, sent } = work;
    const gift = job.gifts[work.gift];
    if (gift) {
      const { file, bytes, sha256 } = gift.given;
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
        body: this.range(gift, sent, length),
        signal: this.limit(fileWait(length)),
      });
      await reply.body?.cancel();
      if (!reply.ok) throw new Error("A piece did not arrive");
      return this.next(
        last
          ? { ...work, gift: work.gift + 1, sent: 0 }
          : { ...work, sent: sent + length },
      );
    }
    const weights = work.weights ?? handover((job.until - Date.now()) / 2);
    const nets = { ...work.nets };
    const state = { ...work, weights, nets };
    const more =
      job.kind === "film" &&
      (await handWeights(
        this.env.HONE_WEIGHTS,
        async (path, init) => {
          const reply = await ask(path, init);
          const sha = path.slice("/weights/".length);
          if (reply.ok) nets[sha] = true;
          if (reply.status !== 400) return reply;
          const { error } = await reply.json<{ error?: unknown }>();
          if (!notItsFault.has(wordOf(error))) nets[sha] = false;
          return new Response(null, { status: 400 });
        },
        weights,
        () => {
          if (this.work()?.end) throw new Over();
          this.save(state);
        },
        weightsOf(job.order),
        true,
      ));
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
  private bucket({ net }: Spot) {
    return net ? this.env.HONE_WEIGHTS : this.env.FILMS;
  }
  private range(spot: Spot, offset: number, length: number): Put {
    return {
      length,
      open: async () => {
        const part = await this.bucket(spot).get(spot.key, {
          range: { offset, length },
        });
        if (!part) throw new Error("A gift is gone");
        return part.body;
      },
    };
  }

  private async take(work: Work, ask: Asks) {
    const made = work.made.find((one) => !work.taken.includes(nameOf(one)));
    if (made) return this.bring(work, made, ask);
    return this.end(work, {
      end: "done",
      ...(work.job.kind === "teach"
        ? { said: work.said ?? null }
        : { nets: work.nets ?? {} }),
    });
  }

  /** One file a step. It is listed before its first byte is written, and counts once the bucket has checked its hash. */
  private async bring(work: Work, made: Made, ask: Asks) {
    const lab = this.env.HONE_LAB.getByName("lab");
    const id = this.ctx.id.toString();
    const listed = await lab.keep(id, made);
    if (!listed) return this.end(work, { end: "cut", why: "stopped" });
    if (listed === "wrong")
      return this.end(work, { end: "failed", why: "files" });
    const done = { ...work, taken: [...work.taken, nameOf(made)] };
    if (listed === "skip") return this.next(done);
    const { stored, ...spot } = listed;
    const begun = work.begun.some(({ key }) => key === spot.key)
      ? work.begun
      : [...work.begun, spot];
    const taken = { ...done, begun };
    if (stored) return this.next(taken);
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
    const put = this.bucket(spot).put(spot.key, reply.body, {
      sha256: made.sha256,
    });
    this.keeping = Promise.allSettled([put]);
    await put;
    if (!(await lab.kept(id, spot)))
      return this.end({ ...work, begun }, { end: "cut", why: "stopped" });
    return this.next(taken);
  }

  /** What is still being written ends first, so that nothing is left of a film that was taken out. */
  private async close(work: Work, end: End) {
    await this.leases.settle();
    await this.keeping;
    await this.env.HONE_LAB.getByName("lab").over(
      this.ctx.id.toString(),
      end,
      work.told,
    );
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

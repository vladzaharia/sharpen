// One try at reading a film again, in the runner. Only the machine of our own does it, by a lease of an object that has
// no other job: no container is started, no recording asked for, and nothing is paid. Every step may be cut off and run
// again. The Workshop alone puts the new record in the old one's place, at once and at the very end.

import type { Env } from "../../../env";
import { sha256Hex } from "../../../sha256";
import { asksVersion } from "../asks";
import { filmProtocol } from "../budget-pricing";
import { type Ask, type Lease, type Leases, stored } from "../places/lease";
import {
  manifestBytes,
  replayPartLimit,
  validReplayManifest,
} from "../replay-format";
import type { TeamSheet } from "../scout-side";
import { type Handover, handover, handWeights, liveWeights } from "../weights";
import {
  type AgainAnswer,
  type AgainEnd,
  type AgainJob,
  type AgainUpdate,
  filmFolder,
  fitsNight,
} from "./again";
import {
  type AgainStep,
  firstStep,
  transferAgain,
  transferSkeletons,
} from "./again-switch";
import type { NumberRow } from "./carry";
import { type Head, jobHead } from "./form";
import { keepRink, keptRink } from "./rinks";
import { within } from "./store";

const second = 1000;
/** A step that was cut off begins again after this. */
const watch = 30 * second;
/** How long one call to the coordinator, or a short one to the Workshop, may take. */
const callWait = 12 * second;
/** How long one step with files may take, and the Workshop with the places of two readings. */
const fileWait = 45 * second;
/** The coordinator hears of the run this often, so a run without its place ends within half a minute. */
const sayEvery = 15 * second;
/** Between two looks at the film program: a place answers within its own rhythm. */
const lookEvery = 9 * second;
/** While the machine has something else to do, or the Workshop has. */
const waitFor = 60 * second;
/** Failures in a row of one step. */
const patience = 6;
/** How often a film is begun with one program. */
const maxBegins = 3;
const piecesAStep = 4;
const rowBytes = 1024 ** 2;
/** A place not heard of for this long, three of its asks, is not there. */
const gone = 90 * second;
/** The place still calls after the end, and hears a word instead of nothing. */
const keptFor = 15 * 60 * second;

type Piece = { offset: number; seconds: number };
type Took = { head: Head; maps: number[]; rows: NumberRow[] };
type Work = {
  job: AgainJob;
  stage: "enter" | "film" | "take" | "close" | "bodies" | "switch" | "gone";
  /** Its lease. */
  n?: number;
  /** When the coordinator last heard of it. */
  said: number;
  /** Pieces handed over. */
  sent: number;
  weights?: Handover;
  begins: number;
  step: AgainStep;
  /** Of the skeletons. */
  at: number;
  closed?: { revision: string; closed: number[] };
  /** The record's last step was sent again, for what is counted. */
  recounted?: true;
  fails: number;
  end?: AgainEnd | "done";
};
type Status = {
  state?: unknown;
  protocol?: unknown;
  asks?: unknown;
  again?: unknown;
  sheets?: unknown;
  /** That the program takes a kept map; at the end the one it drew. */
  rink?: unknown;
  error?: unknown;
  record?: unknown;
  numbers?: unknown;
  maps?: unknown;
};
/** The step belongs to a try that ended meanwhile. */
class Over extends Error {}

/** The film program's words for a film it can never read. After any other the film is tried in another night, which
 * counts as a failure unless the program was only being closed. */
const hopeless = new Set([
  "again_long",
  "again_scouting",
  "again_broken",
  "again_flat",
  "again_shape",
  "again_anew",
  "invalid_job",
  "invalid_options",
  "no_record",
]);
const faultOf = (error: unknown): AgainEnd =>
  error === "stopped"
    ? "stopped"
    : hopeless.has(String(error))
      ? "never"
      : "failed";
/** Why a lease ended. These say something of the film; the others only of the machine. A film may take its machine down:
 * silence is the word only once the program had begun, and three such nights are enough. A pause is never the film's. */
const itsFault = new Set(["program", "again", "time", "silent"]);
const leaseEnd = (lease?: Lease): AgainEnd => {
  if (lease?.paused) return "stopped";
  if (lease?.ended?.why === "busy" && lease.program) return "busy";
  const why = lease?.ended?.why ?? (lease?.program ? "silent" : "start");
  return itsFault.has(why) ? "failed" : "stopped";
};

/** The order of a record alone: nothing to download, to cut, to ask or to pay. */
export function orderAgain(
  job: AgainJob,
  saved: Piece[],
  sheets?: TeamSheet[] | null,
  rink?: string,
) {
  return {
    level: "own",
    kind: job.kind,
    ...(job.openIce && { openIce: true }),
    startsAt: job.startsAt,
    endsAt: job.startsAt + Math.ceil(job.seconds),
    footageMinutes: Math.ceil(job.seconds / 60),
    downloads: 0,
    upgrade: false,
    numbers: [],
    expectedSide: job.side,
    ...(job.colors && { jerseyColors: job.colors }),
    maxClips: 0,
    openaiMicros: 0,
    feeds: [],
    recording: { ...job.rink, view: "pano" },
    recordOnly: true,
    saved,
    again: { make: job.made, scouting: false },
    ...(sheets && { sheets }),
    ...(rink && { rink }),
  };
}

const againOf = ({ guildId, teamId, film, made }: AgainJob) => ({
  guildId,
  teamId,
  film,
  made,
});

export class AgainWork {
  /** Of the step that is running. */
  private making = new AbortController();
  constructor(
    private readonly on: () => {
      ctx: DurableObjectState;
      env: Env;
      leases: Leases;
    },
  ) {}

  /** The Workshop sends a start until it has an end. A try that is known goes on. */
  async start(job: AgainJob) {
    const { storage } = this.on().ctx;
    if (!storage.kv.get("again"))
      storage.kv.put<Work>("again", {
        job,
        stage: "enter",
        said: 0,
        sent: 0,
        begins: 0,
        step: firstStep,
        at: 0,
        fails: 0,
      });
    if ((await storage.getAlarm()) === null)
      await storage.setAlarm(Date.now() + 1);
  }

  /** A job wants the machine: it has it when this returns. The answer says whether the machine was there a moment ago;
   * with the film program of today; undefined, when it never had this film. */
  async yield(): Promise<boolean | undefined> {
    const { leases, ctx, env } = this.on();
    const work = this.stored();
    const lease = leases.last();
    const seen = lease?.seen ?? lease?.handed;
    leases.drop("own", true);
    // The last step needs no machine.
    if (work && !work.end && work.stage !== "switch") {
      ctx.storage.kv.put<Work>("again", { ...work, end: "stopped", fails: 0 });
      this.making.abort();
    }
    if (work && work.stage !== "gone")
      await ctx.storage.setAlarm(Date.now() + 1);
    return seen === undefined
      ? undefined
      : !lease?.paused &&
          lease?.package === env.HONE_PACKAGE &&
          Date.now() - seen <= gone;
  }

  /** True: this object reads a film again, and the alarm was for it. */
  async alarm(): Promise<boolean> {
    const work = this.stored();
    if (!work) return false;
    const { ctx } = this.on();
    // Set first: whatever kills this step, there is a next one.
    await ctx.storage.setAlarm(Date.now() + watch);
    this.making = new AbortController();
    try {
      if (work.stage === "gone") await this.forget();
      else if (work.end) await this.clear(work);
      else await this.step(work);
    } catch (error) {
      // What else the step has begun ends with it.
      this.making.abort();
      if (error instanceof Over) await ctx.storage.setAlarm(Date.now() + 1);
      else await this.failed();
    }
    return true;
  }

  private stored() {
    return this.on().ctx.storage.kv.get<Work>("again");
  }
  private async next(work: Work, wait = 1) {
    if (this.stored()?.end && !work.end) throw new Over();
    const { storage } = this.on().ctx;
    storage.kv.put("again", { ...work, fails: 0 });
    await storage.setAlarm(Date.now() + wait);
  }
  private end(work: Work, end: Work["end"]) {
    return this.next({ ...work, end });
  }
  private async failed() {
    const { ctx, leases } = this.on();
    const work = this.stored();
    if (!work) return;
    const fails = work.fails + 1;
    const wait = Math.min(300, 5 * 2 ** work.fails) * second;
    // An end is told until it is heard.
    if (work.end || work.stage === "gone" || fails < patience) {
      ctx.storage.kv.put<Work>("again", { ...work, fails });
      await ctx.storage.setAlarm(Date.now() + wait);
      return;
    }
    const lease = leases.last();
    const silent = !!lease?.ended || Date.now() - (lease?.seen ?? 0) > gone;
    if (work.stage !== "switch" && silent)
      return this.end(work, leaseEnd(lease));
    await this.end(
      work,
      (await this.storeAnswers(work)) ? "failed" : "stopped",
    );
  }
  /** While the film store is out no film can be read, and that is not the film's fault. */
  private async storeAnswers({ job }: Work) {
    try {
      await within(
        this.on().env.HONE_FILM.head(`${filmFolder(job)}index.json`),
        AbortSignal.timeout(callWait),
      );
      return true;
    } catch {
      return false;
    }
  }
  private limit(ms: number) {
    return AbortSignal.any([this.making.signal, AbortSignal.timeout(ms)]);
  }
  private async tell(
    work: Work,
    update: AgainUpdate,
    wait = callWait,
  ): Promise<AgainAnswer> {
    const again = againOf(work.job);
    return within(
      Promise.resolve(
        this.on()
          .env.WORKSHOPS.getByName(again.guildId)
          .honeAgain(again, update),
      ),
      AbortSignal.timeout(wait),
    );
  }
  private coordinator() {
    return this.on().env.HONE_COORDINATOR.getByName("installation");
  }
  /** Asks for the place, or keeps it. */
  private async holds({ job }: Work, lease?: Lease) {
    return within(
      Promise.resolve(
        this.coordinator().enterNight(
          this.on().ctx.id.toString(),
          job.until,
          lease?.seen,
        ),
      ),
      AbortSignal.timeout(callWait),
    );
  }

  private async step(work: Work) {
    const now = Date.now();
    if (now >= work.job.until) return this.end(work, "stopped");
    if (work.stage === "enter") return this.enter(work);
    // The machine's part is done: a job may have it by now.
    const lease = this.on().leases.last();
    if (work.stage === "switch") return this.switch(work, lease);
    if (lease?.ended) return this.end(work, leaseEnd(lease));
    if (!lease || lease.n !== work.n || lease.paused)
      return this.end(work, "stopped");
    if (now - work.said >= sayEvery) {
      if (!(await this.holds(work, lease))) return this.end(work, "stopped");
      work.said = now;
    }
    switch (work.stage) {
      case "film":
        return this.film(work, lease);
      case "take":
        return this.take(work, lease);
      case "close":
        return this.close(work);
      case "bodies":
        return this.bodies(work, lease);
    }
  }

  /** The Workshop's word, then the coordinator's. Until both say yes the film waits, as long as it still fits. */
  private async enter(work: Work) {
    const { job } = work;
    if (!fitsNight(job.seconds, Date.now(), job.until))
      return this.end(work, "stopped");
    const answer = await this.tell(work, { action: "enter" });
    if (!("go" in answer)) return this.refused(work, answer);
    if (!answer.go || !(await this.holds(work)))
      return this.next(work, waitFor);
    const { ctx, env, leases } = this.on();
    const saved = await this.pieces(job);
    if (!saved) return this.end(work, "never");
    if (this.stored()?.end) throw new Over();
    ctx.storage.kv.put("again-pieces", saved);
    const { venue, surface } = job.rink;
    const opened = { ...work, stage: "film" as const, said: Date.now() };
    await leases.open(
      "own",
      { request: { recording: { venue, surface, view: "pano" }, feeds: [] } },
      { package: env.HONE_PACKAGE, deadline: job.until },
      // In one write with the lease: an object gets the machine once, so a step cut off here must know that it has it.
      () => {
        if (this.stored()?.end) throw new Over();
        opened.n = leases.current()?.n;
        ctx.storage.kv.put<Work>("again", opened);
      },
    );
    return this.next(opened);
  }
  private async pieces(job: AgainJob) {
    const index = await within(
      this.on().env.HONE_FILM.get(`${filmFolder(job)}index.json`),
      this.limit(callWait),
    );
    if (!index || index.size > manifestBytes) return;
    const film: unknown = await within(index.json(), this.limit(callWait));
    if (!validReplayManifest(film) || film.parts.some((part) => part.plain))
      return;
    return film.parts.map(({ start, seconds }) => ({ offset: start, seconds }));
  }

  private asks({ n }: Lease) {
    const { leases } = this.on();
    return (path: string, init?: Ask) => leases.ask(n, path, init);
  }
  private async film(work: Work, lease: Lease) {
    // It begins in its own time. Its lease ends by itself when it does not.
    if (!lease.program) return this.next(work, 3 * second);
    const fetch = this.asks(lease);
    const reply = await fetch("/status", { signal: this.limit(callWait) });
    if (!reply.ok) {
      await reply.body?.cancel();
      throw new Error("The film program did not answer");
    }
    const status: Status = await reply.json();
    switch (status.state) {
      case "empty":
        return this.hand(work, fetch, status);
      case "running":
        return this.next(work, lookEvery);
      case "complete":
        return this.took(work, status);
      case "failed":
        return this.end(work, faultOf(status.error));
    }
    throw new Error("The film program did not answer");
  }
  /** Every piece, then the models, then the order. */
  private async hand(
    work: Work,
    fetch: ReturnType<AgainWork["asks"]>,
    { protocol, asks, again, sheets, rink }: Status,
  ) {
    if (protocol !== filmProtocol || asks !== asksVersion || again !== true)
      return this.end(work, "failed");
    const { ctx, env } = this.on();
    const { job, sent } = work;
    const pieces = ctx.storage.kv.get<Piece[]>("again-pieces") ?? [];
    if (sent < pieces.length) {
      const some = pieces.slice(sent, sent + piecesAStep);
      const there = await Promise.all(
        some.map((_, i) => this.piece(job, sent + i, fetch)),
      );
      return there.includes(false)
        ? this.end(work, "never")
        : this.next({ ...work, sent: sent + some.length });
    }
    const now = Date.now();
    const weights = work.weights ?? handover((job.until - now) / 2);
    const state = { ...work, weights };
    const more = await handWeights(
      env.HONE_WEIGHTS,
      fetch,
      weights,
      () => {
        if (this.stored()?.end) throw new Over();
        ctx.storage.kv.put<Work>("again", state);
      },
      [
        ...liveWeights("review", undefined, job.nets),
        ...liveWeights("bodies", undefined, job.nets),
      ],
      true,
      [...liveWeights("review"), ...liveWeights("bodies")],
    );
    if (more) return this.next(state);
    if (work.begins >= maxBegins) return this.end(work, "failed");
    // An older film program refuses a job with a field it does not know.
    const answer =
      sheets === true
        ? await this.tell(work, { action: "sheets" })
        : { sheets: null };
    if (!("sheets" in answer)) return this.refused(work, answer);
    const kept =
      rink === true ? await keptRink(env.HONE_FILM, job.rink) : undefined;
    const reply = await fetch("/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(orderAgain(job, pieces, answer.sheets, kept)),
      signal: this.limit(callWait),
    });
    if (reply.status === 202) {
      await reply.body?.cancel();
      return this.next({ ...work, begins: work.begins + 1 }, lookEvery);
    }
    const said = await reply.json<Status>().catch((): Status => ({}));
    if (reply.status >= 500) throw new Error("The film program did not answer");
    return this.end(work, faultOf(said.error));
  }
  private async piece(
    job: AgainJob,
    n: number,
    fetch: ReturnType<AgainWork["asks"]>,
  ) {
    const bucket = this.on().env.HONE_FILM;
    const signal = this.limit(fileWait);
    const key = `${filmFolder(job)}${n}.mp4`;
    const file = await within(bucket.get(key), signal);
    if (!file) return false;
    const reply = await fetch(`/input/${n}`, {
      method: "PUT",
      headers: {
        "Content-Length": String(file.size),
        "X-Hone-Object": sha256Hex(
          new TextEncoder().encode(
            JSON.stringify([key, file.version, file.etag, file.size]),
          ),
        ),
        "Content-Type": "application/octet-stream",
      },
      body: stored(bucket, key, file),
      signal,
    });
    await reply.body?.cancel();
    if (reply.status !== 204) throw new Error("A piece did not arrive");
    return true;
  }

  /** The program's answer is kept here: it is asked for once, its files as often as needed. */
  private async took(work: Work, { record, numbers, maps, rink }: Status) {
    const { ctx, env } = this.on();
    const head = jobHead(record);
    if (
      !head ||
      !Array.isArray(numbers) ||
      JSON.stringify(numbers).length > rowBytes ||
      !Array.isArray(maps) ||
      !maps.every((n) => Number.isInteger(n) && n >= 0 && n < replayPartLimit)
    )
      return this.end(work, "failed");
    ctx.storage.kv.put<Took>("again-took", { head, maps, rows: numbers });
    await this.tellNets(work, head);
    await keepRink(env.HONE_FILM, work.job.rink, rink);
    return this.next({ ...work, stage: "take", step: firstStep });
  }
  private async tellNets({ job, weights }: Work, head: Head) {
    const { doubted } = job;
    const nets = doubted ?? job.nets;
    if (!nets?.length) return;
    try {
      await within(
        Promise.resolve(
          this.coordinator().netsRan(job.made, {
            nets,
            ...(doubted
              ? { refused: doubted.map((n) => n.part), inferred: true }
              : { said: head.nets, refused: weights?.refused }),
          }),
        ),
        AbortSignal.timeout(callWait),
      );
    } catch {
      console.error(JSON.stringify({ event: "film_networks_failed" }));
    }
  }
  private answer(): Took {
    const took = this.on().ctx.storage.kv.get<Took>("again-took");
    if (!took) throw new Error("No answer is kept");
    return took;
  }
  private async take(work: Work, lease: Lease) {
    const { head, maps } = this.answer();
    const reserved = await this.tell(work, { action: "write" });
    if (!("own" in reserved)) return this.refused(work, reserved);
    // The skeletons come by themselves, once it is known whose are left out.
    const { body: _, ...parts } = head.parts;
    const step = await transferAgain(
      this.on().env.HONE_FILM,
      this.asks(lease),
      { ...againOf(work.job), own: reserved.own },
      { head: { ...head, parts }, maps },
      work.step,
      this.limit(fileWait),
    );
    if (step === "refused") return this.end(work, "failed");
    return this.next(
      step === "done" ? { ...work, stage: "close" } : { ...work, step },
    );
  }
  private async close(work: Work) {
    const { rows } = this.answer();
    const answer = await this.tell(work, { action: "closed", rows }, fileWait);
    // What is counted may only have been lost on its way: it is asked for once more.
    if ("refused" in answer && answer.refused === "less" && !work.recounted)
      return this.next({
        ...work,
        stage: "take",
        step: { of: "record", at: 0 },
        recounted: true,
      });
    if (!("closed" in answer)) return this.refused(work, answer);
    const { revision, closed } = answer;
    return this.next({
      ...work,
      stage: "bodies",
      at: 0,
      closed: { revision, closed },
    });
  }
  private async bodies(work: Work, lease: Lease) {
    const reserved = await this.tell(work, { action: "write" });
    if (!("own" in reserved)) return this.refused(work, reserved);
    const at = await transferSkeletons(
      this.on().env.HONE_FILM,
      this.asks(lease),
      againOf(work.job),
      this.answer().head,
      work.closed?.closed ?? [],
      work.at,
      this.limit(fileWait),
    );
    if (at === "refused") return this.end(work, "failed");
    return this.next(
      at === "done" ? { ...work, stage: "switch" } : { ...work, at },
    );
  }
  /** The program is kept until the new record stands: the skeletons may be needed once more. */
  private async switch(work: Work, lease?: Lease) {
    const { closed } = work;
    if (!closed) throw new Error("No numbers are kept");
    const now = Date.now();
    if (lease && !lease.ended && now - work.said >= sayEvery) {
      if (!(await this.holds(work, lease))) this.on().leases.drop("own", true);
      work.said = now;
    }
    const { rows } = this.answer();
    const answer = await this.tell(
      work,
      { action: "switch", ...closed, rows },
      fileWait,
    );
    return this.refused(work, answer);
  }

  /** What follows from a word of the Workshop that is not the one asked for. */
  private refused(work: Work, answer: AgainAnswer) {
    if ("done" in answer || "over" in answer) return this.end(work, "done");
    if (!("refused" in answer)) throw new Error("An answer to something else");
    switch (answer.refused) {
      case "changed":
        return this.next({ ...work, stage: "close" });
      case "busy":
        return this.next(work, waitFor);
      // Its folder was given up. Another night has another.
      case "late":
        return this.end(work, "stopped");
      case "gone":
        return this.end(work, "gone");
      default:
        return this.end(work, "never");
    }
  }

  /** The machine first, then its place, then the row: whatever is cut off here is said again. */
  private async clear(work: Work) {
    const { ctx, leases } = this.on();
    const done = work.end === "done";
    leases.end(done ? "done" : "stopped", done);
    await leases.settle();
    await within(
      Promise.resolve(this.coordinator().leaveNight(ctx.id.toString())),
      AbortSignal.timeout(callWait),
    );
    if (work.end && work.end !== "done")
      await this.tell(work, { action: "end", why: work.end });
    const { kv } = ctx.storage;
    kv.delete("again-pieces");
    kv.delete("again-took");
    kv.put<Work>("again", { ...work, stage: "gone" });
    await ctx.storage.setAlarm(Date.now() + keptFor);
  }
  private async forget() {
    const { storage } = this.on().ctx;
    await storage.deleteAll();
    await storage.deleteAlarm();
  }
}

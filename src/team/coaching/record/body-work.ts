// One try at a film's bodies, in the runner. A place of our own makes them where one is there, for nothing, and else the
// container, which is held and paid for. It reads the kept replay and the record, and never the network: neither has any. Every step may be cut off and run again. Bodies are named in the head last, and whatever is not
// named in the end is removed twice: at once, and when the last write that was given up has landed.

import type { Env } from "../../../env";
import { type Ask, type Leases, opened, stored } from "../places/lease";
import {
  manifestBytes,
  type ReplayManifest,
  type ReplaySpan,
  validReplayManifest,
} from "../replay-format";
import { type Handover, handover, handWeights, liveWeights } from "../weights";
import { type BodyJob, type BodyUpdate, bodyLimit } from "./bodies";
import { type Head, headKey, type Made, recordKey, validHead } from "./form";
import { madeIn } from "./making";
import { isMapOf, readRink } from "./rinks";
import {
  lateWait,
  nameBody,
  spendSkeletons,
  tidyBodies,
  transferBody,
  withBody,
  within,
} from "./store";

const second = 1000;
/** A step that was cut off begins again after this. */
const watch = 30 * second;
/** While a place of our own is awaited. */
const waitFor = 15 * second;
/** The container ends by itself when nobody asks it for this long. */
const idle = 45 * second;
/** How long one call to the Workshop or the coordinator may take. */
const callWait = 12 * second;
/** How long one file, on its way in or out, may take. */
const fileWait = 45 * second;
/** Failures in a row of one step. A container has over a minute to come up. */
const patience = 6;
const filesAStep = 24;
/** How often a job is begun in one try, as often as a review's film is sent. */
const maxBegins = 3;
/** So many tries with a container, and a film's skeletons count as tried. */
const paidTries = 3;

type Piece = Pick<ReplaySpan, "start" | "seconds"> & { n: number };
type Work = {
  job: BodyJob;
  /** Of this try alone: the container's password, and the sign that nothing newer took its place. */
  token: string;
  stage: "enter" | "open" | "film" | "take" | "name" | "done";
  /** A place of our own has it, by this lease. */
  own?: true;
  n?: number;
  /** One had it before and did not finish: from here on it is the container's. */
  tried?: true;
  /** The place in the installation is asked for until then, and so long the try may work. */
  until?: number;
  /** When the container was started, and how long it worked. */
  began?: number;
  seconds?: number;
  /** From here on there may be files of this try. */
  wrote?: true;
  /** The record the try began with. */
  etag?: string;
  head?: Head;
  lens?: ReplayManifest["lens"];
  view?: ReplayManifest["view"];
  /** The kept map, where the record's rink was drawn from a film. */
  rink?: string;
  pieces: Piece[];
  /** The program in the container, by the mark of its start, and how many there were. */
  program?: string;
  begins: number;
  weights?: Handover;
  /** Files of the record handed to the container, and files of bodies taken from it. */
  sent: number;
  made?: Made;
  at: number;
  /** When the Workshop was last asked while the program worked or our machine was paused. */
  asked?: number;
  /** Files are being written, and when a write was last given up. */
  writing?: boolean;
  lost?: number;
  /** The container is gone and the place is free. */
  left?: true;
  fails: number;
  end?: Omit<Extract<BodyUpdate, { action: "end" }>, "action">;
  /** When the files are removed the second time. */
  late?: number;
};
type Status =
  | { state: "empty" | "working" | "failed" }
  /** The next piece it wants. The one before is deleted. */
  | { state: "film"; next: number }
  | { state: "done"; body: Made };
const fresh = (job: BodyJob): Work => ({
  job,
  token: crypto.randomUUID(),
  stage: "enter",
  pieces: [],
  begins: 0,
  sent: 0,
  at: 0,
  fails: 0,
});
/** The step belongs to a try that ended meanwhile. */
class Over extends Error {}

export class BodyWork {
  /** Of the step that is running. */
  private making = new AbortController();
  constructor(
    private readonly on: () => {
      ctx: DurableObjectState;
      env: Env;
      leases: Leases;
    },
  ) {}

  /** A try that is under way, or still removes its files, goes on. The Workshop sends a start until it has an end. */
  async start(job: BodyJob) {
    const { storage } = this.on().ctx;
    if (!storage.kv.get("body")) storage.kv.put<Work>("body", fresh(job));
    if ((await storage.getAlarm()) === null)
      await storage.setAlarm(Date.now() + 1);
  }

  /** A review needs the place: it is free when this returns. Bodies that are already taken need none and go on. The
   * answer is that of `AgainWork`, for a place of our own. */
  async yield(): Promise<boolean | undefined> {
    const { env, leases } = this.on();
    const work = this.stored();
    // Before that the newest lease is an earlier try's.
    const there =
      work?.n === undefined ? undefined : leases.there(env.HONE_PACKAGE);
    if (work && !work.end && work.stage !== "name" && work.stage !== "done")
      await this.end(work, "busy");
    await this.shut();
    return there;
  }

  /** The server's records are being deleted. */
  async stop() {
    const work = this.stored();
    if (!work) return;
    if (!work.end) await this.end(work, "busy");
    await this.shut();
  }

  /** True: this object makes bodies, and the alarm was for them. */
  async alarm(): Promise<boolean> {
    const work = this.stored();
    if (!work) return false;
    try {
      if (work.end) await this.clear(work);
      else await this.step(work);
    } catch (error) {
      if (!(error instanceof Over)) await this.failed(work.token);
    }
    return true;
  }

  private stored() {
    return this.on().ctx.storage.kv.get<Work>("body");
  }
  /** Checked before everything that lasts: an end that came while a step waited holds. */
  private mine(work: Work) {
    const now = this.stored();
    if (now?.token !== work.token || (now.end && !work.end)) throw new Over();
  }
  private async keep(work: Work, wait = watch) {
    this.mine(work);
    const { storage } = this.on().ctx;
    storage.kv.put("body", work);
    await storage.setAlarm(Date.now() + wait);
  }
  private next(work: Work, wait = 1) {
    work.fails = 0;
    return this.keep(work, wait);
  }
  private async failed(token: string) {
    // As it was before the step.
    const work = this.stored();
    if (work?.token !== token) return;
    const n = work.fails++;
    // An end is told until it is heard. So are bodies that the record already names.
    if (work.end || work.stage === "done")
      return this.keep(work, Math.min(300, 30 * 2 ** n) * second);
    if (work.fails < patience)
      return this.keep(work, Math.min(30, 5 * 2 ** n) * second);
    return this.end(work, work.wrote ? "failed" : "busy");
  }
  private async end(work: Work, why: NonNullable<Work["end"]>["why"]) {
    this.mine(work);
    // Its trouble there says nothing of the film.
    if (work.own && (why === "failed" || why === "form"))
      return this.fall(work);
    work.end = { why, seconds: this.seconds(work) };
    work.fails = 0;
    this.making.abort();
    // The container is paid for until then.
    await this.keep(work, 1);
  }
  /** A place of our own did not finish. The try begins again for the container, under a mark of its own. */
  private async fall(work: Work) {
    this.mine(work);
    this.making.abort();
    const { ctx, leases } = this.on();
    leases.end("stopped");
    await leases.settle();
    this.mine(work);
    ctx.storage.kv.put<Work>("body", {
      ...fresh(work.job),
      tried: true,
      wrote: work.wrote,
      // What it was still writing may land later.
      lost: work.writing ? Date.now() : work.lost,
    });
    await ctx.storage.setAlarm(Date.now() + 1);
  }
  private seconds({ seconds, began }: Work) {
    if (seconds !== undefined) return seconds;
    return began ? Math.ceil((Date.now() - began) / second) : 0;
  }
  private async shut() {
    const { ctx, leases } = this.on();
    const { container } = ctx;
    if (container?.running) await within(container.destroy());
    const stage = this.stored()?.stage;
    const delivered = stage === "name" || stage === "done";
    leases.end(delivered ? "done" : "stopped", delivered);
    await leases.settle();
  }
  private async leave() {
    const { ctx, env } = this.on();
    await this.shut();
    await this.answer(
      env.HONE_COORDINATOR.getByName("installation").leaveBody(
        ctx.id.toString(),
      ),
    );
  }
  private answer<T>(asked: PromiseLike<T>) {
    return within(Promise.resolve(asked), AbortSignal.timeout(callWait));
  }
  private tell({ job }: Work, update: BodyUpdate) {
    const { guildId, teamId, film, run } = job;
    return this.answer(
      this.on()
        .env.WORKSHOPS.getByName(guildId)
        .honeBodies({ guildId, teamId, film, run }, update),
    );
  }
  /** Whether the film is as it was, and the try still the one that is under way. */
  private holds(work: Work) {
    const { revision } = work.job;
    return this.tell(work, { action: "check", revision });
  }
  /** The same while it only waits, asked every half a minute. */
  private async stands(work: Work) {
    if (Date.now() - (work.asked ?? 0) < watch) return true;
    if (!(await this.holds(work))) return false;
    work.asked = Date.now();
    return true;
  }

  private async step(work: Work) {
    this.making = new AbortController();
    await this.keep(work);
    if (work.stage === "name") return this.name(work);
    if (work.stage === "done") return this.done(work);
    if (work.until && Date.now() >= work.until) return this.end(work, "failed");
    if (work.stage === "enter") return this.enter(work);
    if (work.stage === "open") return this.open(work);
    if (work.own) {
      const lease = this.on().leases.last();
      if (lease?.n !== work.n || lease?.ended) return this.fall(work);
      // A pause has its own limit, at which the lease ends.
      if (lease?.paused)
        return (await this.stands(work))
          ? this.next(work, waitFor)
          : this.end(work, "changed");
      // It begins in its own time. Its lease ends by itself when it does not.
      if (!lease?.program) return this.next(work, 3 * second);
    } else if (!this.on().ctx.container?.running)
      return this.end(work, "failed");
    return work.stage === "film" ? this.film(work) : this.take(work);
  }

  private async enter(work: Work) {
    // First: a start that arrives after its try has ended must not touch a file.
    if (!(await this.holds(work))) return this.end(work, "changed");
    // Kept before the call: an answer that is lost cannot make the time longer.
    work.until ??= Date.now() + bodyLimit * second;
    await this.keep(work);
    const { ctx, env } = this.on();
    const coordinator = env.HONE_COORDINATOR.getByName("installation");
    const id = ctx.id.toString();
    if (!(await this.answer(coordinator.enterBody(id, work.until))))
      return this.end(work, "busy");
    if (work.job.recorded && !work.tried) {
      const place = await this.answer(coordinator.chooseBody(id));
      if (place === "wait") {
        // The time of the try begins with its place.
        delete work.until;
        return this.next(work, waitFor);
      }
      if (place === "own") work.own = true;
    }
    work.stage = "open";
    await this.next(work);
  }

  private async open(work: Work) {
    const { ctx, env, leases } = this.on();
    const prefix = madeIn(work.job);
    work.wrote = true;
    await this.keep(work);
    await tidyBodies(env.HONE_FILM, prefix);
    const [record, index] = await Promise.all([
      within<R2ObjectBody | null>(env.HONE_FILM.get(headKey(prefix))),
      within<R2ObjectBody | null>(env.HONE_FILM.get(`${prefix}index.json`)),
    ]);
    if (!record || !index || index.size > manifestBytes)
      return this.end(work, "failed");
    const [head, replay] = await Promise.all([
      within(record.json()),
      within(index.json()),
    ]);
    if (!validHead(head) || !validReplayManifest(replay))
      return this.end(work, "failed");
    // The program cuts whole-rink pictures, whose index has a lens. It is built with its maps: one drawn from a film only
    // counts for a film four times as wide as high, the one picture measured with it. It has to be handed that map, the
    // very one the record was made with. Said before a container is paid for.
    work.view = replay.view;
    const found = head.rink.id.startsWith("found-");
    const measured = found && replay.view?.join() === "180,45";
    const rink = measured
      ? await readRink(env.HONE_FILM, work.job.sheet)
      : undefined;
    if (!replay.lens || (found && !isMapOf(rink, head.rink)))
      return this.end(work, "uncut");
    work.etag = record.etag;
    work.head = head;
    work.lens = replay.lens;
    work.rink = rink;
    // A piece from a flat camera has no map: nobody's place in it is known.
    work.pieces = replay.parts.flatMap(({ start, seconds, plain }, n) =>
      plain ? [] : [{ n, start, seconds }],
    );
    if (!work.pieces.length) return this.end(work, "failed");
    const { sheet, revision } = work.job;
    if (work.own && sheet) {
      await leases.anew();
      this.mine(work);
      work.stage = "film";
      await leases.open(
        "own",
        { request: { recording: { ...sheet, view: "pano" }, feeds: [] } },
        { package: env.HONE_PACKAGE, deadline: work.until ?? 0 },
        // In one write with the lease: a step cut off here must know that it has it.
        () => {
          this.mine(work);
          work.n = leases.current()?.n;
          ctx.storage.kv.put("body", work);
        },
      );
      return this.next(work);
    }
    const { container } = ctx;
    if (!container) return this.end(work, "failed");
    if (!(await this.tell(work, { action: "hold", revision })))
      return this.end(work, (await this.holds(work)) ? "room" : "changed");
    // One of a start that was cut off knows another password.
    await this.shut();
    this.mine(work);
    container.start({
      enableInternet: false,
      env: { HONE_RUN_TOKEN: work.token },
    });
    work.began = Date.now();
    work.stage = "film";
    await this.next(work, 2 * second);
    await container.setInactivityTimeout(idle);
  }

  private fetcher(work: Work) {
    const { ctx, leases } = this.on();
    const { signal } = this.making;
    const { n } = work;
    const limited = (init: Ask) => {
      const signals = [signal, AbortSignal.timeout(fileWait)];
      if (init.signal) signals.push(init.signal);
      return { ...init, signal: AbortSignal.any(signals) };
    };
    if (n !== undefined)
      return (path: string, init: Ask = {}) =>
        leases.ask(n, path, limited(init));
    const { container } = ctx;
    if (!container) throw new Over();
    const port = container.getTcpPort(8080);
    return async (path: string, init: Ask = {}) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${work.token}`);
      return port.fetch(`http://hone.internal${path}`, {
        ...(await opened(limited(init))),
        headers,
        redirect: "error",
      });
    };
  }
  private async send(
    fetch: ReturnType<BodyWork["fetcher"]>,
    path: string,
    key: string,
  ) {
    const bucket = this.on().env.HONE_FILM;
    const file = await within<R2ObjectBody | null>(bucket.get(key));
    if (!file) throw new Error("The film lost a file");
    await this.accepted(
      fetch(path, {
        method: "PUT",
        headers: {
          "Content-Length": String(file.size),
          "Content-Type": "application/octet-stream",
        },
        body: stored(bucket, key, file),
      }),
    );
  }
  private async accepted(sent: Promise<Response>) {
    const reply = await sent;
    await reply.body?.cancel();
    if (!reply.ok) throw new Error("Not accepted");
  }

  /**
   * What the container says of itself. A program that began anew holds nothing: the job goes back to the record, in the
   * same try, on the same hold and within the same time. Nothing is returned then.
   */
  private async status(work: Work, fetch: ReturnType<BodyWork["fetcher"]>) {
    const reply = await fetch("/status");
    if (!reply.ok) throw new Error("No status");
    const status = await reply.json<Status>();
    const program = reply.headers.get("X-Hone-Program") ?? "";
    if (status.state !== "empty" || program === work.program) return status;
    if (work.begins >= maxBegins) return void (await this.end(work, "failed"));
    work.begins++;
    work.program = program;
    work.stage = "film";
    work.sent = work.at = 0;
    delete work.weights;
    delete work.made;
    await this.next(work);
  }

  private async film(work: Work) {
    const { head, job, pieces } = work;
    if (!head) return this.end(work, "failed");
    const fetch = this.fetcher(work);
    const status = await this.status(work, fetch);
    if (!status) return;
    if (status.state === "empty") return this.hand(work, head, fetch);
    if (status.state === "working") {
      // Also while it makes the files: that takes minutes, and it asks for no piece.
      if (!(await this.stands(work))) return this.end(work, "changed");
      return this.next(work, 5 * second);
    }
    if (status.state === "film") {
      const { next } = status;
      if (!pieces.some(({ n }) => n === next)) return this.end(work, "failed");
      if (!(await this.holds(work))) return this.end(work, "changed");
      await this.send(fetch, `/map/${next}`, `${madeIn(job)}${next}.json`);
      await this.send(fetch, `/film/${next}`, `${job.prefix}${next}.mp4`);
      return this.next(work, 5 * second);
    }
    if (status.state !== "done") return this.end(work, "failed");
    if (!withBody(head, status.body)) return this.end(work, "form");
    work.made = status.body;
    work.stage = "take";
    await this.next(work);
  }

  /** The model, the record as it is stored, and what to do. No name and no number. */
  private async hand(
    work: Work,
    head: Head,
    fetch: ReturnType<BodyWork["fetcher"]>,
  ) {
    const { env } = this.on();
    const { closed } = work.job;
    const prefix = madeIn(work.job);
    work.weights ??= handover((work.until ?? 0) - Date.now());
    if (
      await handWeights(
        env.HONE_WEIGHTS,
        fetch,
        work.weights,
        () => this.keep(work),
        liveWeights("bodies"),
        work.own,
      )
    )
      return this.next(work);
    const files = (["paths", "places"] as const).flatMap((part) => {
      const { make, files } = head.parts[part];
      return Array.from({ length: files }, (_, n) => ({
        path: `/record/${part}/${n}`,
        key: recordKey(prefix, part, make, n, files),
      }));
    });
    const step = files.slice(work.sent, work.sent + filesAStep);
    for (const { path, key } of step) await this.send(fetch, path, key);
    work.sent += step.length;
    if (work.sent < files.length) return this.next(work);
    if (!(await this.holds(work))) return this.end(work, "changed");
    await this.accepted(
      fetch("/bodies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          head,
          lens: work.lens,
          view: work.view,
          rink: work.rink,
          pieces: work.pieces,
          closed,
        }),
      }),
    );
    await this.next(work, 5 * second);
  }

  private async take(work: Work) {
    const { head, made, job } = work;
    const named = head && made && withBody(head, made);
    if (!named) return this.end(work, "form");
    const fetch = this.fetcher(work);
    if (!(await this.status(work, fetch))) return;
    // The step before was cut off: a file of it may still be on its way.
    if (work.writing) work.lost = Date.now();
    work.writing = true;
    await this.keep(work);
    const closed = new Set(job.closed);
    const at = await transferBody(
      this.on().env.HONE_FILM,
      fetch,
      madeIn(job),
      named,
      closed,
      work.at,
      this.making.signal,
    );
    if (at === "refused") return this.end(work, "form");
    work.writing = false;
    if (at === "done") {
      work.stage = "name";
      work.seconds = this.seconds(work);
      // Nothing that goes wrong from here on is the place's.
      delete work.own;
    } else work.at = at;
    await this.next(work);
  }

  private async name(work: Work) {
    const { etag, made, job } = work;
    const bucket = this.on().env.HONE_FILM;
    if (!work.left) {
      await this.leave();
      work.left = true;
      await this.keep(work);
    }
    // Were the film deleted now, a file that lands late would stay behind.
    const wait = work.lost ? work.lost + lateWait - Date.now() : 0;
    if (wait > 0) return this.next(work, wait);
    if (!etag || !made || !(await this.holds(work)))
      return this.end(work, "changed");
    this.mine(work);
    if (!(await nameBody(bucket, madeIn(job), etag, made)))
      return this.end(work, "changed");
    await tidyBodies(bucket, madeIn(job), made.make);
    work.stage = "done";
    await this.next(work);
  }

  /** The Workshop looks once more: somebody may have been forgotten while the head was written. */
  private async done(work: Work) {
    const { revision } = work.job;
    const seconds = this.seconds(work);
    if (!(await this.tell(work, { action: "done", revision, seconds })))
      return this.end(work, "changed");
    this.on().ctx.storage.kv.delete("paid");
    await this.forget(work);
  }

  private async forget(work: Work) {
    this.mine(work);
    const { storage } = this.on().ctx;
    storage.kv.delete("body");
    await storage.deleteAlarm();
  }

  /** Nothing of a try that ended stays: no container, no place, no file, no word in the head. */
  private async clear(work: Work) {
    const { end, job, late } = work;
    if (!end) return;
    const bucket = this.on().env.HONE_FILM;
    if (late !== undefined) {
      if (late > Date.now()) return this.keep(work, late - Date.now());
      await this.keep(work);
      await tidyBodies(bucket, madeIn(job));
      return this.forget(work);
    }
    await this.keep(work);
    await this.leave();
    if (work.wrote) await tidyBodies(bucket, madeIn(job));
    // Left without: a later raise of another part does not give a four to one film three more paid tries.
    const again = await this.tell(work, { action: "end", ...end });
    const { storage } = this.on().ctx;
    // Paid: its container worked. Kept by the try's name, so that an end that is told twice counts once.
    const paid = new Set(storage.kv.get<string[]>("paid"));
    if (end.seconds > 0) paid.add(job.run);
    if (again) storage.kv.put("paid", [...paid]);
    else {
      if (paid.size >= paidTries && work.view?.join() === "180,45")
        await spendSkeletons(bucket, madeIn(job));
      storage.kv.delete("paid");
    }
    if (!work.wrote) return this.forget(work);
    work.late = Date.now() + lateWait;
    await this.next(work, lateWait);
  }
}

// One try at counting a number reader on the open set, in a runner of its own: the second witness against the machine
// that taught it, so it runs in the app's container and nowhere else. The container has no internet and gets both files
// from the weights bucket by hash. It holds the body job's place and gives it up to every review. A try that fails is
// forgotten; a later hourly question begins another, when the coordinator says so.

import openSet from "../../../../video/open-set.json";
import type { Env } from "../../../env";
import type { ModelFile } from "../places/networks";
import { within } from "./store";

const second = 1000;
/** A step that was cut off begins again after this. */
const watch = 30 * second;
/** The container ends by itself when nobody asks it for this long. */
const idle = 45 * second;
/** How long one call to the coordinator or the container may take. */
const callWait = 12 * second;
/** How long one of the two files may take to the container. */
const fileWait = 300 * second;
/** A try that has not ended by then is given up. */
const limit = 3600 * second;
/** No answer this long after the order, and the count hangs. It takes about 8 minutes on slow processors. */
const answerWait = 1200 * second;
/** Tries in a row of one step. A container has over a minute to come up. */
const patience = 6;

type Result = { share: number; cuts: number };
type Work = {
  file: ModelFile;
  /** The release it was ordered in: its result and its failure count only there. */
  release: string;
  /** Of this try alone: the container's password, and the sign that nothing newer took its place. */
  token: string;
  stage: "enter" | "open" | "network" | "set" | "order" | "follow" | "end";
  until: number;
  began?: number;
  /** By when `done` or `failed` is to have come. */
  due?: number;
  /** Tries of this step, kept before each. */
  fails: number;
  result?: Result;
  /** Told to the coordinator, which allows only a few of either for one hash in a night. */
  failed?: "try" | "stop";
};
type Status =
  | { state: "empty" }
  | { state: "working" }
  | ({ state: "done" } & Result)
  | { state: "failed"; code: string };
/** The step belongs to a try that ended meanwhile. */
class Over extends Error {}

export class CountWork {
  /** Of the step that is running. */
  private counting = new AbortController();
  constructor(
    private readonly on: () => { ctx: DurableObjectState; env: Env },
  ) {}

  /** One at a time: a try that is under way goes on. */
  async start(file: ModelFile, release: string) {
    const { storage } = this.on().ctx;
    if (!storage.kv.get("count"))
      storage.kv.put<Work>("count", {
        file,
        release,
        token: crypto.randomUUID(),
        stage: "enter",
        until: Date.now() + limit,
        fails: 0,
      });
    if ((await storage.getAlarm()) === null)
      await storage.setAlarm(Date.now() + 1);
  }

  /** A review needs the place: it is free when this returns. A share that is already read is kept. */
  async yield() {
    const work = this.stored();
    if (!work) return;
    if (work.stage !== "end") await this.end(work);
    await this.shut();
  }

  /** True: this object counts, and the alarm was for that. */
  async alarm(): Promise<boolean> {
    const work = this.stored();
    if (!work) return false;
    try {
      if (work.stage === "end") await this.clear(work);
      else await this.step(work);
    } catch (error) {
      if (!(error instanceof Over)) await this.again(work.token);
    }
    return true;
  }

  private stored() {
    return this.on().ctx.storage.kv.get<Work>("count");
  }
  /** Checked before everything that lasts: an end that came while a step waited holds. */
  private mine(work: Work) {
    const now = this.stored();
    if (
      now?.token !== work.token ||
      (now.stage === "end" && work.stage !== "end")
    )
      throw new Over();
  }
  private async keep(work: Work, wait = watch) {
    this.mine(work);
    const { storage } = this.on().ctx;
    storage.kv.put("count", work);
    await storage.setAlarm(Date.now() + wait);
  }
  private next(work: Work, wait = 1) {
    work.fails = 0;
    return this.keep(work, wait);
  }
  private async again(token: string) {
    const work = this.stored();
    if (work?.token !== token) return;
    // An end is told until it is heard. A step is tried again before the container idles out.
    const most = work.stage === "end" ? 300 : 30;
    await this.keep(work, Math.min(most, 5 * 2 ** work.fails) * second);
  }
  /** `why` is given where it is worth a line: giving way is not. A stop is not the network's failure. */
  private async end(work: Work, why?: string, failed: Work["failed"] = "try") {
    this.mine(work);
    if (why) {
      console.error(JSON.stringify({ event: "film_count_failed", code: why }));
      work.failed = failed;
    }
    work.stage = "end";
    this.counting.abort();
    await this.next(work);
  }
  private async shut() {
    const { container } = this.on().ctx;
    if (container?.running) await within(container.destroy());
  }
  private answer<T>(asked: PromiseLike<T>) {
    return within(Promise.resolve(asked), AbortSignal.timeout(callWait));
  }
  private coordinator() {
    return this.on().env.HONE_COORDINATOR.getByName("installation");
  }

  private async step(work: Work) {
    this.counting = new AbortController();
    if (Date.now() >= work.until) return this.end(work, "late");
    if (work.stage === "follow" && Date.now() >= (work.due as number))
      return this.end(work, "slow");
    if (work.fails >= patience) return this.end(work, "stuck");
    // Kept before anything that may take the object down: such a step is not tried for ever.
    work.fails++;
    await this.keep(work);
    if (work.stage === "enter") return this.enter(work);
    if (work.stage === "open") return this.open(work);
    if (!this.on().ctx.container?.running)
      return this.end(work, "stopped", "stop");
    if (work.stage === "network")
      return this.give(work, "set", `/weights/${work.file.sha256}`, work.file, {
        "X-Hone-Part": "numbers",
        "X-Hone-File": "numbers-reader.onnx",
      });
    if (work.stage === "set")
      return this.give(
        work,
        "order",
        `/count/set/${openSet.sha256}`,
        openSet,
        {},
      );
    if (work.stage === "order") return this.order(work);
    return this.follow(work);
  }

  private async enter(work: Work) {
    const entered = await this.answer(
      this.coordinator().enterCount(this.on().ctx.id.toString(), work.until),
    );
    // A review has or wants a place, or something else holds this one.
    if (!entered) return this.end(work);
    work.stage = "open";
    await this.next(work);
  }

  private async open(work: Work) {
    const { ctx, env } = this.on();
    const { container } = ctx;
    if (!container) return this.end(work, "no_container");
    // Looked at before a container is paid for.
    for (const { sha256, bytes } of [work.file, openSet]) {
      const held = await within<R2Object | null>(env.HONE_WEIGHTS.head(sha256));
      if (held?.size !== bytes) return this.end(work, "file");
    }
    // One of a start that was cut off knows another password.
    await this.shut();
    this.mine(work);
    container.start({
      enableInternet: false,
      env: { HONE_RUN_TOKEN: work.token },
    });
    work.began = Date.now();
    work.stage = "network";
    await this.next(work, 2 * second);
    await container.setInactivityTimeout(idle);
  }

  private fetch(work: Work, path: string, init: RequestInit, wait = callWait) {
    const { container } = this.on().ctx;
    if (!container) throw new Over();
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${work.token}`);
    return container.getTcpPort(8080).fetch(`http://hone.internal${path}`, {
      ...init,
      headers,
      redirect: "error",
      signal: AbortSignal.any([
        this.counting.signal,
        AbortSignal.timeout(wait),
      ]),
    });
  }

  private async give(
    work: Work,
    then: Work["stage"],
    path: string,
    { sha256, bytes }: ModelFile,
    headers: Record<string, string>,
  ) {
    const file = await within<R2ObjectBody | null>(
      this.on().env.HONE_WEIGHTS.get(sha256),
    );
    if (file?.size !== bytes) {
      await file?.body.cancel();
      return this.end(work, "file");
    }
    const reply = await this.fetch(
      work,
      path,
      {
        method: "PUT",
        headers: {
          ...headers,
          "Content-Length": String(bytes),
          "Content-Type": "application/octet-stream",
        },
        body: file.body,
      },
      fileWait,
    );
    await reply.body?.cancel();
    if (!reply.ok) throw new Error("Not accepted");
    work.stage = then;
    await this.next(work);
  }

  /** The same order again is taken as the first: a reply may be lost. */
  private async order(work: Work) {
    const { sha256, bytes } = work.file;
    const reply = await this.fetch(work, "/count", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        network: { sha256, bytes },
        set: {
          sha256: openSet.sha256,
          bytes: openSet.bytes,
          cuts: openSet.cuts,
        },
      }),
    });
    await reply.body?.cancel();
    if (!reply.ok) throw new Error("Not accepted");
    work.stage = "follow";
    work.due = Date.now() + answerWait;
    await this.next(work, 5 * second);
  }

  private async follow(work: Work) {
    const reply = await this.fetch(work, "/status", {});
    if (!reply.ok) throw new Error("No status");
    const status = await reply.json<Status>();
    if (status.state === "working") return this.next(work, 5 * second);
    // "empty": the program began anew and knows nothing of the order.
    if (status.state === "empty") return this.end(work, "restarted", "stop");
    if (status.state === "failed")
      return this.end(
        work,
        status.code,
        status.code === "stopped" ? "stop" : "try",
      );
    const { share, cuts } = status;
    // Only the released number of cuts is a count. Whether the share is enough, the store says.
    if (cuts !== openSet.cuts) return this.end(work, "cuts");
    if (!Number.isFinite(share) || share < 0 || share > 100)
      return this.end(work, "share");
    work.result = { share, cuts };
    await this.end(work);
  }

  /** No container, no place, and a share that was read is handed over. */
  private async clear(work: Work) {
    work.fails++;
    await this.keep(work);
    await this.shut();
    const { file, release, result, began, failed, token } = work;
    const coordinator = this.coordinator();
    if (failed)
      await this.answer(
        coordinator.countFailed(file.sha256, release, token, failed),
      );
    if (result) {
      await this.answer(coordinator.counted(file.sha256, release, result));
      console.log(
        JSON.stringify({
          event: "film_count_done",
          sha256: file.sha256,
          ...result,
          minutes: Math.round((Date.now() - (began ?? Date.now())) / 60_000),
        }),
      );
    }
    await this.answer(coordinator.leaveBody(this.on().ctx.id.toString()));
    const { storage } = this.on().ctx;
    storage.kv.delete("count");
    await storage.deleteAlarm();
  }
}

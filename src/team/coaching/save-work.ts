// One night of saving film, in a runner of its own. The container buys a half hour only after the saver has written it
// down, and the pieces go from the container to the store without staying here. Every step may be cut off and run again.

import type { Env } from "../../env";
import type { FilmAt, Piece } from "./film-store";
import { within } from "./record/store";
import type { SaidHalf, SaveEnd } from "./saver";

const second = 1000;
/** A step that was cut off begins again after this. */
const watch = 60 * second;
/** The container ends by itself when nobody asks it for this long. */
const idle = 20 * 60 * second;
const callWait = 60 * second;
/** How long one part may take from the container to the store. */
const partWait = 5 * 60 * second;
/** The most the store takes at once. */
const partBytes = 64 * 1024 * 1024;
/** Failures in a row before the container has the job. */
const patience = 6;

/** What the container buys: its own fields and no others. Times are in seconds. */
export type SaveOrder = {
  sheet: number;
  venue: number;
  surface: number;
  at: number;
  films: { start: number; from: number; to: number }[];
}[];
export type SaveJob = { run: string; until: number; order: SaveOrder };
type Offered = Piece & { film: FilmAt };
type Status = {
  state: "empty" | "saving" | "complete" | "failed";
  halves?: (SaidHalf & { uncut?: FilmAt[] })[];
  key?: string;
  remaining?: number;
  pieces?: Offered[];
  error?: string;
};
/** The pieces of one half hour on their way to the store. */
type Move = {
  key: string;
  n: number;
  upload?: { token: string; etags: string[] };
  /** Failures in a row of one part. */
  misses: number;
  stored: number[];
  refused: { start: number; why: string }[];
};
type Work = {
  job: SaveJob;
  /** The container's password. */
  token: string;
  stage: "enter" | "open" | "post" | "run";
  /** The program in the container, by the mark of its start. */
  program?: string;
  /** Counts what is said to the saver, so that a late word changes nothing. */
  seq: number;
  halves: SaidHalf[];
  /** The half hours as the saver last heard them. */
  heard?: string;
  move?: Move;
  fails: number;
  end?: SaveEnd;
};
class Over extends Error {}

export class SaveWork {
  private awake = false;
  constructor(
    private readonly on: () => { ctx: DurableObjectState; env: Env },
  ) {}

  /** The same run again changes nothing. False: another one is under way. */
  async start(job: SaveJob): Promise<boolean> {
    const { storage } = this.on().ctx;
    const work = this.stored();
    if (work && work.job.run !== job.run) return false;
    if (!work) {
      storage.kv.delete("save-stop");
      storage.kv.put<Work>("save", {
        job,
        token: crypto.randomUUID(),
        stage: "enter",
        seq: 0,
        halves: [],
        fails: 0,
      });
    }
    if ((await storage.getAlarm()) === null)
      await storage.setAlarm(Date.now() + 1);
    return true;
  }

  /** A review needs the place. The half hour under way is stored first: it is paid for. */
  yield() {
    if (this.stored()) this.on().ctx.storage.kv.put("save-stop", true);
  }

  /** True: this object saves film, and the alarm was for it. */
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
    return this.on().ctx.storage.kv.get<Work>("save");
  }
  private async keep(work: Work, wait = watch) {
    if (this.stored()?.token !== work.token) throw new Over();
    const { storage } = this.on().ctx;
    storage.kv.put("save", work);
    await storage.setAlarm(Date.now() + wait);
  }
  private next(work: Work, wait = 1) {
    work.fails = 0;
    return this.keep(work, wait);
  }
  private async failed(token: string) {
    // As it was last kept.
    const work = this.stored();
    if (work?.token !== token) return;
    const n = work.fails++;
    // Once the container has the job it may hold a half hour that is paid for: asked until its time is over.
    if (!work.end && work.stage !== "run" && work.fails >= patience)
      return this.end(work, { error: "no_container" });
    return this.keep(
      work,
      work.end
        ? Math.min(300, 30 * 2 ** n) * second
        : Math.min(30, 5 * 2 ** n) * second,
    );
  }
  private end(work: Work, end: SaveEnd) {
    work.end = end;
    return this.next(work);
  }
  private async shut() {
    const { container } = this.on().ctx;
    if (container?.running) await within(container.destroy());
  }
  private answer<T>(asked: PromiseLike<T>, wait = callWait) {
    return within(Promise.resolve(asked), AbortSignal.timeout(wait));
  }
  private coordinator() {
    return this.on().env.HONE_COORDINATOR.getByName("installation");
  }
  private saver() {
    return this.on().env.HONE_SAVER.getByName("installation");
  }
  private stops() {
    return !!this.on().ctx.storage.kv.get("save-stop");
  }
  /** Kept before the call it counts. */
  private async seq(work: Work) {
    work.seq++;
    await this.keep(work);
    return work.seq;
  }

  private async step(work: Work) {
    await this.keep(work);
    if (Date.now() >= work.job.until) return this.end(work, { error: "late" });
    if (work.stage !== "run" && this.stops())
      return this.end(work, { yielded: true });
    if (work.stage === "enter") return this.enter(work);
    if (work.stage === "open") return this.open(work);
    const { container } = this.on().ctx;
    if (!container?.running) return this.end(work, { error: "died" });
    if (!this.awake) {
      // An object that began anew gives its container the short time of a review.
      await container.setInactivityTimeout(idle);
      this.awake = true;
    }
    return work.stage === "post" ? this.post(work) : this.work(work);
  }

  private async enter(work: Work) {
    const token = this.on().ctx.id.toString();
    if (
      !(await this.answer(this.coordinator().enterSave(token, work.job.until)))
    )
      return this.end(work, { error: "busy" });
    work.stage = "open";
    await this.next(work);
  }

  private async open(work: Work) {
    const { container } = this.on().ctx;
    if (!container) return this.end(work, { error: "no_container" });
    await this.shut();
    container.start({
      enableInternet: true,
      env: { HONE_RUN_TOKEN: work.token },
    });
    work.stage = "post";
    await this.next(work, 2 * second);
  }

  private fetcher(work: Work) {
    const { container } = this.on().ctx;
    if (!container) throw new Over();
    const port = container.getTcpPort(8080);
    return (path: string, init: RequestInit = {}, wait = callWait) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${work.token}`);
      return port.fetch(`http://hone.internal${path}`, {
        ...init,
        headers,
        redirect: "error",
        signal: AbortSignal.timeout(wait),
      });
    };
  }
  private async status(fetch: ReturnType<SaveWork["fetcher"]>) {
    const reply = await fetch("/status");
    if (!reply.ok) throw new Error("No status");
    return {
      status: await reply.json<Status>(),
      program: reply.headers.get("X-Hone-Program") ?? "",
    };
  }

  private async post(work: Work) {
    const { env } = this.on();
    const fetch = this.fetcher(work);
    const { program } = await this.status(fetch);
    // The password goes to one program only: after a new start nobody knows what the last one did with it.
    if (work.program !== undefined && work.program !== program)
      return this.end(work, { error: "died" });
    work.program = program;
    await this.keep(work);
    if (!(await this.answer(this.saver().isRun(work.job.run))))
      return this.end(work, { error: "busy" });
    if (!(await this.answer(this.coordinator().maySignIn())))
      return this.end(work, { error: "sign_in_refused" });
    const reply = await fetch("/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "save",
        livebarnEmail: env.HONE_LIVEBARN_EMAIL,
        livebarnPassword: env.HONE_LIVEBARN_PASSWORD,
        halves: work.job.order,
      }),
    });
    await reply.body?.cancel();
    // An image from before this job does not know it. Nothing was spent.
    if (reply.status === 404 || reply.status === 400)
      return this.end(work, { error: "old_image" });
    if (reply.status !== 202) throw new Error("Not accepted");
    work.stage = "run";
    await this.next(work, 5 * second);
  }

  private async work(work: Work) {
    const fetch = this.fetcher(work);
    const { status, program } = await this.status(fetch);
    if (program !== work.program || status.state === "empty")
      return this.end(work, { error: "died" });
    work.halves = (status.halves ?? []).map(
      ({ sheet, at, state, minutes, error }) => ({
        sheet,
        at,
        state,
        minutes,
        error,
      }),
    );
    // The debit is written down before anything else is asked or answered.
    const said = JSON.stringify(work.halves);
    if (said !== work.heard) {
      const seq = await this.seq(work);
      await this.answer(this.saver().heard(work.job.run, seq, work.halves));
      work.heard = said;
      await this.keep(work);
    }
    if (status.state !== "saving")
      return this.end(work, {
        error:
          status.error === "dropped"
            ? (work.move?.refused[0]?.why ?? status.error)
            : status.error,
        yielded: this.stops(),
      });
    const { key } = status;
    const half = status.halves?.find(({ state }) =>
      ["claim", "offered"].includes(state),
    );
    if (key && half?.state === "offered")
      return this.move(work, fetch, key, half, status.pieces ?? []);
    if (this.stops()) await this.say(fetch, { word: "stop" });
    else if (key && half) {
      const seq = await this.seq(work);
      const word = await this.answer(
        this.saver().claim(
          work.job.run,
          seq,
          key,
          half.sheet,
          half.at,
          status.remaining ?? 0,
        ),
      );
      await this.say(fetch, word === "stop" ? { word } : { key, word });
    }
    await this.next(work, 5 * second);
  }
  private async say(
    fetch: ReturnType<SaveWork["fetcher"]>,
    body: { word: string; key?: string },
  ) {
    const reply = await fetch("/save/word", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    await reply.body?.cancel();
    // 409: the question is over. The next status says how.
    if (!reply.ok && reply.status !== 409) throw new Error("Not accepted");
  }

  /** One part of one piece at a time, each its own step. */
  private async move(
    work: Work,
    fetch: ReturnType<SaveWork["fetcher"]>,
    key: string,
    half: SaidHalf & { uncut?: FilmAt[] },
    pieces: Offered[],
  ) {
    if (work.move?.key !== key)
      work.move = {
        key,
        n: 0,
        misses: 0,
        stored: [],
        refused: (half.uncut ?? []).map(({ start }) => ({
          start,
          why: "cut_failed",
        })),
      };
    const { move } = work;
    const offered = pieces[move.n];
    if (!offered) {
      await this.answer(
        this.saver().stored(
          work.job.run,
          half.sheet,
          half.at,
          move.stored,
          move.refused,
        ),
      );
      await this.say(fetch, { key, word: "stored" });
      return this.next(work, 5 * second);
    }
    const { film, ...piece } = offered;
    const store = this.on().env.HONE_STORE;
    if (!move.upload) {
      const answer = await this.answer(store.piece(film, piece));
      if (answer.state === "upload") {
        move.upload = { token: answer.token, etags: [] };
        move.misses = 0;
        return this.next(work);
      }
      return this.moved(
        work,
        fetch,
        film.start,
        answer.state === "refused" ? answer.why : null,
      );
    }
    const { token, etags } = move.upload;
    const from = etags.length * partBytes;
    if (from < piece.bytes) {
      try {
        const last = Math.min(from + partBytes, piece.bytes) - 1;
        const reply = await fetch(
          `/piece/${move.n}`,
          { headers: { Range: `bytes=${from}-${last}` } },
          partWait,
        );
        if (reply.status !== 206 || !reply.body) {
          await reply.body?.cancel();
          throw new Error("No piece");
        }
        etags.push(
          await this.answer(
            store.part(token, etags.length + 1, reply.body),
            partWait,
          ),
        );
        move.misses = 0;
        return this.next(work);
      } catch {
        // The store may have closed this upload: after two failures it is begun anew.
        if (++move.misses >= 2) {
          move.misses = 0;
          delete move.upload;
        }
        return this.keep(work, 5 * second);
      }
    }
    const answer = await this.answer(store.finish(token, etags));
    if (
      answer.state === "again" ||
      (answer.state === "refused" && answer.why === "replaced")
    ) {
      delete move.upload;
      return this.next(work, 5 * second);
    }
    return this.moved(
      work,
      fetch,
      film.start,
      answer.state === "refused" ? answer.why : null,
    );
  }
  /** One piece is in the store, or never will be. */
  private async moved(
    work: Work,
    fetch: ReturnType<SaveWork["fetcher"]>,
    start: number,
    why: string | null,
  ) {
    const { move } = work;
    if (!move) throw new Over();
    if (why === "short") {
      // It does not cover its half hour. Paid for and lost, so nothing of it is called stored.
      move.refused = [{ start, why }];
      await this.keep(work);
      await this.say(fetch, { key: move.key, word: "drop" });
      return this.next(work, 5 * second);
    }
    if (why === null || why === "saved") move.stored.push(start);
    else move.refused.push({ start, why });
    move.n++;
    delete move.upload;
    await this.next(work);
  }

  private async clear(work: Work) {
    const { end = {}, job, halves } = work;
    const { ctx } = this.on();
    await this.keep(work);
    await this.shut();
    if (end.error === "sign_in_refused" && work.stage === "run")
      await this.answer(this.coordinator().refuseSignIn());
    if (end.error === "sign_in_unanswered")
      await this.answer(this.coordinator().unansweredSignIn(job.run));
    await this.answer(this.coordinator().leaveSave(ctx.id.toString()));
    const seq = await this.seq(work);
    await this.answer(this.saver().ended(job.run, seq, halves, end));
    if (this.stored()?.token !== work.token) return;
    ctx.storage.kv.delete("save");
    ctx.storage.kv.delete("save-stop");
    await ctx.storage.deleteAlarm();
  }
}

import { DurableObject } from "cloudflare:workers";
import type { Env } from "../../env";
import { sha256Hex } from "../../sha256";
import { FILM_KEPT } from "./admission";
import { scoutLimitAll } from "./auto-scout";
import type { Span } from "./film-standing";
import { iceRink } from "./ice-rinks";
import type { Dispatch } from "./jobs";
import { type Choice, type Choosing, Places } from "./places/choose";
import type { LeaseRunner, Said } from "./places/doors";
import { MachineNotes, type MachineNow, type NetsRan } from "./places/machine";
import type { Word } from "./places/networks";
import {
  bodiesCourier,
  oldestCourier,
  type StopWord,
  spareCourier,
} from "./places/report";
import { nightOf } from "./record/again";
import { within } from "./record/store";
import { nextSignIn, signInDay, unansweredLimit } from "./sign-in-hold";

export const processorSlots = 2;
/** When the audit or a game being read is tried again. */
const retryAfter = 60_000;
/** How long a finished review has to be taken, past the job's time if need be. */
export const handInWindow = 600_000;
export type RecordingQuote = {
  state: "recording";
  key: string;
  venue: string;
  surface: string;
  view: "auto" | "pano";
  blocks: number[];
};

export function canonicalBlocks(job: Dispatch, quote: RecordingQuote) {
  const recording = job.request.recording;
  if (job.request.sessionId) {
    const sheet = recording && iceRink(recording);
    if (
      !sheet ||
      sheet.venueId !== quote.venue ||
      sheet.surfaceId !== quote.surface
    )
      return [];
  }
  const start = Math.floor(job.startsAt / 1800) * 1800;
  if (
    !recording ||
    recording.view !== quote.view ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(quote.key) ||
    !/^\d{1,15}$/.test(quote.venue) ||
    !/^\d{1,15}$/.test(quote.surface) ||
    !Array.isArray(quote.blocks) ||
    !quote.blocks.length ||
    quote.blocks.length !== job.quote.downloads ||
    start + 1800 * quote.blocks.length !==
      Math.ceil(job.endsAt / 1800) * 1800 ||
    // A camera's clock is not ours: a recording begins up to 30 s off its half hour, so
    // the film may begin or end that far inside the game, and one may run that far over.
    !quote.blocks.every((v, i) => {
      const prior = quote.blocks[i - 1];
      return (
        Number.isSafeInteger(v * 1000) &&
        Math.abs(v - (start + 1800 * i)) <= 30 &&
        (prior === undefined || (v - prior > 1710 && v - prior <= 1830))
      );
    })
  )
    return [];
  // A claim is the team's own: another team entitled to the same ice may still record it.
  return quote.blocks.map((at) =>
    sha256Hex(
      new TextEncoder().encode(
        JSON.stringify([
          job.guildId,
          job.teamId,
          Number(quote.venue),
          Number(quote.surface),
          quote.view,
          at,
          // Nobody sees a reading without plays: it is in no review's way.
          ...(job.request.recordOnly ? ["record"] : []),
        ]),
      ),
    ),
  );
}

type Lease = {
  until: number;
  recording: boolean;
  blocks?: string[];
  /** When it was last entered. */
  since?: number;
};
type Waiting = { recording: boolean; seen: number };
/** The one body job of the installation. It takes a place only while no review needs it. The count of a number reader
 * holds the same one, and gives way to every review. */
type Body = {
  token: string;
  until: number;
  count?: true;
  /** It has `own`, since then: a place of our own makes it, and no container. */
  own?: number;
};
/** The one run that saves film. It takes a place and the sign-in, and only while no review needs them. */
type Save = Pick<Body, "token" | "until">;
/** The one film that is read again at night. It takes no processor, only `own` while no job wants anything. `seen` is its
 * runner's last word, `heard` that of the place. */
type Night = Save & { seen: number; heard?: number };
/** A run of the night whose runner says nothing for this long has none any more. */
const nightSilent = 300_000;
/** Within a runner's wait for its answer. */
const yieldWait = 8000;
const untilExpiry = 181 * 86400000;

/** The installation has one LiveBarn subscription. This private object
 * serializes balance changes across all teams. Only opaque attempt ids and
 * hashes of each team's provider blocks are retained here. No footage and no
 * readable team identity. */
export class HoneCoordinator extends DurableObject<Env> implements Choosing {
  private places: Places;
  private notes: MachineNotes;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.places = new Places(ctx.storage, env.HONE_PACKAGE);
    this.notes = new MachineNotes(ctx.storage, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS blocks(
      hash TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS blocks_expiry ON blocks(expires)`);
  }
  async work({ report, origin = "", ...said }: Said) {
    const word = this.notes.word();
    const old = !!report && report.courier < oldestCourier;
    const body = this.body();
    const records = !!report && report.courier >= bodiesCourier;
    const found = this.places.work(
      { ...said, records },
      old || word === "none",
      body?.own && records
        ? body.token
        : word === "all"
          ? this.night()?.token
          : undefined,
    );
    await this.notes.note(said.state, report, origin, said.package);
    if ("runner" in found) this.notes.taken();
    const spare = this.spare(word, report?.courier ?? 0);
    return {
      ...found,
      ...(word !== "all" && { word }),
      ...(spare && { spare }),
    };
  }
  /** Until when `own` may work for the learning store: in the night, while nothing of ours wants it. */
  private spare(word: StopWord, courier: number) {
    const now = Date.now();
    const night = nightOf(now);
    return word === "all" &&
      courier >= spareCourier &&
      now >= night.from &&
      !this.places.holder() &&
      !this.places.awaited() &&
      !this.body()?.own &&
      !this.night()
      ? night.until
      : undefined;
  }
  keyed(hash: string, listed: string[]) {
    return this.notes.keyed(hash, listed);
  }
  lost() {
    return this.notes.tell("lease");
  }
  /** The newest numbers of the place and its last failures, for the operator. */
  machine(): MachineNow {
    const reading = this.places.reading() ?? this.body()?.own;
    const now = this.notes.now();
    const heard = this.night()?.heard;
    return {
      ...now,
      // A place that reads asks for no work, but it was heard.
      ...(now.last &&
        heard && { last: { ...now.last, at: Math.max(now.last.at, heard) } }),
      ...(reading && { reading }),
    };
  }
  /** Read apart from the rest: a slow store holds none of that back. */
  learned() {
    return this.notes.learned();
  }
  /** Each hour: which networks are live, and whether a number reader waits to be counted. */
  async wake() {
    await this.notes.networks();
    const next = this.env.HONE_PROCESSING === "on" && this.notes.toCount();
    if (next)
      await this.env.HONE_RUNNERS.getByName("count").startCount(
        next.file,
        next.release,
      );
  }
  counted(
    sha256: string,
    release: string,
    result: { share: number; cuts: number },
  ) {
    this.notes.counted(sha256, release, result);
  }
  countFailed(
    sha256: string,
    release: string,
    token: string,
    how: "try" | "stop",
  ) {
    this.notes.countFailed(sha256, release, token, how);
  }
  netsNow() {
    return this.notes.netsNow();
  }
  netsReleased() {
    return this.notes.netsReleased();
  }
  networksNow() {
    return this.notes.networksNow();
  }
  /** The operator's word on new networks: the next job follows it, and the store is asked at once. */
  async setNetworksWord(
    to: Word["word"],
    seen: Word["word"],
    operatorId: string,
  ) {
    const result = this.notes.setNetworks(to, seen, operatorId);
    if (result === "saved") {
      // Before anything is tried: what is left undone is found again.
      await this.soon();
      await this.notes.networks();
      await this.follow();
    }
    return result;
  }
  netsRan(job: string, ran: NetsRan) {
    return this.notes.netsRan(job, ran);
  }
  /** The operator's stop word. Under `none` a game being read ends at once and goes on elsewhere. */
  async setStopWord(to: StopWord, seen: StopWord, operatorId: string) {
    const result = this.notes.setWord(to, seen, operatorId);
    if (result === "saved") {
      // Before anything is tried: what is left undone is found again.
      await this.soon();
      await this.follow();
    }
    return result;
  }
  async alarm() {
    await this.notes.alarm();
    await this.follow();
  }
  /** What follows from the stored word and its lines: the audit, and a game moved away. */
  private async follow() {
    let left = false;
    const failed = (event: string) => {
      left = true;
      console.error(JSON.stringify({ event }));
    };
    const directory = this.env.WORKSHOPS.getByName("member-directory");
    for (const line of this.notes.untold())
      try {
        await directory.platformFilmWork(line);
        this.notes.audited(line.id);
      } catch {
        failed("film_audit_failed");
      }
    const night = this.notes.word() !== "all" && this.night();
    if (night) await this.endNight(night);
    const body = this.body();
    const holder =
      this.notes.word() === "none" &&
      (this.places.holder() ?? (body?.own && body.token));
    if (holder)
      try {
        const runners = this.env
          .HONE_RUNNERS as unknown as DurableObjectNamespace<LeaseRunner>;
        await within(
          Promise.resolve(
            runners.get(runners.idFromString(holder)).drop("own", true),
          ),
          AbortSignal.timeout(yieldWait),
        );
        this.places.free(holder);
      } catch {
        failed("film_move_failed");
      }
    if (left) await this.soon();
  }
  private async soon() {
    const at = Date.now() + retryAfter;
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > at) await this.ctx.storage.setAlarm(at);
  }
  /** Skeletons give `own` back to a review that wants it. */
  choose(...job: Parameters<Choosing["choose"]>): Choice | Promise<Choice> {
    const body = this.body();
    if (!body?.own) return this.places.choose(...job);
    return this.evict(body).then((gone) =>
      gone ? this.places.choose(...job) : { place: "wait" },
    );
  }
  free(token: string) {
    this.places.free(token);
  }
  private leases() {
    const now = Date.now();
    const leases =
      this.ctx.storage.kv.get<Record<string, Lease>>("leases") ?? {};
    for (const [key, l] of Object.entries(leases))
      if (l.until <= now) delete leases[key];
    return leases;
  }
  private body() {
    const body = this.ctx.storage.kv.get<Body>("body");
    return body && body.until > Date.now() ? body : undefined;
  }
  private save() {
    const save = this.ctx.storage.kv.get<Save>("save");
    return save && save.until > Date.now() ? save : undefined;
  }
  /** Only when no body job works, no review waits and none records. */
  enterSave(token: string, until: number) {
    const now = Date.now();
    // Six hours, and a minute for the difference between two clocks.
    if (
      !Number.isSafeInteger(until) ||
      until <= now ||
      until > now + 6 * 3600000 + 60000
    )
      return false;
    const { kv } = this.ctx.storage;
    const save = this.save();
    if (save) return save.token === token;
    const leases = Object.values(this.leases());
    if (
      this.body() ||
      leases.length >= processorSlots ||
      leases.some((l) => l.recording) ||
      Object.values(kv.get<Record<string, Waiting>>("waiting") ?? {}).some(
        (w) => w.seen > now - 120000,
      )
    )
      return false;
    // As long as its container may outlive it.
    kv.put<Save>("save", { token, until: until + 1200000 });
    return true;
  }
  leaveSave(token: string) {
    const { kv } = this.ctx.storage;
    if (kv.get<Save>("save")?.token === token) kv.delete("save");
  }
  /** The half hour it has paid for is stored first. The review asks again meanwhile. */
  private async askSave({ token }: Save) {
    const runners = this.env.HONE_RUNNERS;
    try {
      await within(
        Promise.resolve(runners.get(runners.idFromString(token)).yieldSave()),
        AbortSignal.timeout(yieldWait),
      );
    } catch {
      // The next question asks it again.
    }
    return false;
  }
  private night() {
    const night = this.ctx.storage.kv.get<Night>("night");
    const now = Date.now();
    return night && night.until > now && night.seen > now - nightSilent
      ? night
      : undefined;
  }
  /** Reading a film again: only at the word `all`, while nothing works or waits and `own` has just asked. The run asks
   * this over and over, and has ended when it hears no. */
  enterNight(token: string, until: number, heard?: number) {
    const now = Date.now();
    // Seven hours in the night that has an hour twice.
    if (
      !Number.isSafeInteger(until) ||
      until <= now ||
      until > now + 7 * 3600000 + 60000
    )
      return false;
    const { kv } = this.ctx.storage;
    const night = this.night();
    if (night && night.token !== token) return false;
    if (
      this.notes.word() !== "all" ||
      (!night &&
        (this.body() ||
          Object.keys(this.leases()).length > 0 ||
          Object.values(kv.get<Record<string, Waiting>>("waiting") ?? {}).some(
            (w) => w.seen > now - 120000,
          ) ||
          !this.places.idle()))
    )
      return false;
    kv.put<Night>("night", {
      token,
      until,
      seen: now,
      ...(heard && { heard }),
    });
    return true;
  }
  leaveNight(token: string) {
    const { kv } = this.ctx.storage;
    if (kv.get<Night>("night")?.token === token) kv.delete("night");
  }
  /** Its place is gone before it hears of it, so a runner that does not answer is in nobody's way. */
  private async endNight({ token }: Night) {
    this.leaveNight(token);
    this.places.yielding();
    const runners = this.env.HONE_RUNNERS;
    try {
      const there = await within(
        Promise.resolve(runners.get(runners.idFromString(token)).yieldAgain()),
        AbortSignal.timeout(yieldWait),
      );
      if (there !== undefined) this.places.yielded(there);
    } catch {
      // The place itself says whether it is free, and a job waits for that a moment.
    }
  }
  /** A film of the night gives way to every job, also to one that must wait for something else. */
  enter(
    token: string,
    recording: boolean,
    deadline: number,
  ): boolean | Promise<boolean> {
    const placed = this.place(token, recording, deadline);
    const night = this.night();
    if (
      !night ||
      !(
        placed === true ||
        this.ctx.storage.kv.get<Record<string, Waiting>>("waiting")?.[token]
      )
    )
      return this.entered(placed);
    return Promise.all([this.entered(placed), this.endNight(night)]).then(
      ([answer]) => answer,
    );
  }
  /** A review that has its place still waits while the body job in it ends. */
  private entered(placed: boolean | "save"): boolean | Promise<boolean> {
    const save = this.save();
    if (placed === "save" && save) return this.askSave(save);
    if (placed !== true) return false;
    const body = this.body();
    return body &&
      (body.count ||
        body.own ||
        Object.keys(this.leases()).length >= processorSlots)
      ? this.evict(body)
      : true;
  }
  private async evict(body: Body) {
    const { token, until, own } = body;
    const { kv } = this.ctx.storage;
    const runners = this.env.HONE_RUNNERS;
    const mine = () => kv.get<Body>("body")?.token === token;
    if (own) this.places.yielding();
    try {
      const there = await within(
        Promise.resolve(runners.get(runners.idFromString(token)).yieldBody()),
        AbortSignal.timeout(yieldWait),
      );
      if (own && there !== undefined) this.places.yielded(there);
    } catch {
      // The review asks again. A runner that never answers holds it for a minute.
      if (mine())
        kv.put<Body>("body", {
          ...body,
          until: Math.min(until, Date.now() + 60000),
        });
      return false;
    }
    if (mine()) kv.delete("body");
    return true;
  }
  /** One body job in the installation, and none while a review waits. Asked again it is without `own`, for as long. */
  enterBody(token: string, until: number) {
    const now = Date.now();
    // `bodyLimit`, and a minute for the difference between two clocks.
    if (
      !Number.isSafeInteger(until) ||
      until <= now ||
      until > now + 3 * 3600000 + 60000
    )
      return false;
    const { kv } = this.ctx.storage;
    const body = this.body();
    if (body && body.token !== token) return false;
    if (
      !body &&
      (this.save() ||
        Object.keys(this.leases()).length >= processorSlots ||
        Object.values(kv.get<Record<string, Waiting>>("waiting") ?? {}).some(
          (w) => w.seen > now - 120000,
        ))
    )
      return false;
    if (body?.own) this.places.yielding();
    // Outlive a stopped runner and its container, as a review's place does.
    kv.put<Body>("body", { token, until: until + 120000 });
    return true;
  }
  /** Where the body job that has the place is done. A film that is read again gives way to it. */
  async chooseBody(token: string): Promise<Choice["place"]> {
    const mine = () => {
      const body = this.body();
      return body?.token === token ? body : undefined;
    };
    const night = this.night();
    if (mine() && night && this.places.records()) await this.endNight(night);
    const body = mine();
    if (!body) return "wait";
    const place = this.places.bodies();
    if (place === "own")
      this.ctx.storage.kv.put<Body>("body", { ...body, own: Date.now() });
    return place;
  }
  /** The count of a number reader: only while no review has a place or waits for one. */
  enterCount(token: string, until: number) {
    if (Object.keys(this.leases()).length || !this.enterBody(token, until))
      return false;
    const { kv } = this.ctx.storage;
    const body = this.body();
    if (body) kv.put<Body>("body", { ...body, count: true });
    return true;
  }
  leaveBody(token: string) {
    const { kv } = this.ctx.storage;
    const body = kv.get<Body>("body");
    if (body?.token !== token) return;
    if (body.own) this.places.yielding();
    kv.delete("body");
  }
  /** "save": only the run that saves film is in the way. */
  private place(
    token: string,
    recording: boolean,
    deadline: number,
  ): boolean | "save" {
    const now = Date.now();
    if (
      !Number.isSafeInteger(deadline) ||
      deadline <= now ||
      deadline > now + 6 * 3600000
    )
      return false;
    const { kv } = this.ctx.storage;
    // A request can arrive after its job has ended.
    if (kv.get<Record<string, number>>("ended")?.[token]) return false;
    const leases = this.leases();
    const mine = leases[token];
    if (mine) {
      mine.since = now;
      kv.put("leases", leases);
      return true;
    }
    // A runner asks every 15 seconds. One that stopped asking loses its place.
    const waiting = Object.entries(
      kv.get<Record<string, Waiting>>("waiting") ?? {},
    ).filter(([, w]) => w.seen > now - 120000);
    const save = this.save();
    const blocked = (r: boolean, saves = !!save) =>
      Object.keys(leases).length + (saves ? 1 : 0) >= processorSlots ||
      (r && (saves || Object.values(leases).some((l) => l.recording)));
    // Oldest first, but nobody waits behind a job that could not start itself.
    const place = waiting.findIndex(([key]) => key === token);
    const before = place < 0 ? waiting : waiting.slice(0, place);
    if (blocked(recording) || before.some(([, w]) => !blocked(w.recording))) {
      kv.put(
        "waiting",
        Object.fromEntries([
          ...before,
          [token, { recording, seen: now }],
          ...(place < 0 ? [] : waiting.slice(place + 1)),
        ]),
      );
      return blocked(recording) && !blocked(recording, false) ? "save" : false;
    }
    kv.put(
      "waiting",
      Object.fromEntries(waiting.filter(([key]) => key !== token)),
    );
    // Outlive a stopped runner and its last container inactivity window.
    leases[token] = {
      until: deadline + handInWindow + 120000,
      recording,
      since: now,
    };
    this.ctx.storage.sql.exec("DELETE FROM blocks WHERE expires<=?", now);
    kv.put("leases", leases);
    return true;
  }
  authorize(token: string, blocks: string[]) {
    const leases = this.leases();
    const slot = leases[token];
    if (
      !slot?.recording ||
      !blocks.length ||
      blocks.length > 8 ||
      new Set(blocks).size !== blocks.length ||
      blocks.some((h) => !/^[a-f0-9]{64}$/.test(h))
    )
      return false;
    if (slot.blocks)
      return JSON.stringify(slot.blocks) === JSON.stringify(blocks);
    const { storage } = this.ctx;
    if (
      storage.sql
        .exec(
          "SELECT 1 FROM blocks WHERE hash IN (SELECT value FROM json_each(?)) LIMIT 1",
          JSON.stringify(blocks),
        )
        .toArray().length
    )
      return false;
    storage.transactionSync(() => {
      for (const h of blocks)
        storage.sql.exec(
          "INSERT INTO blocks VALUES(?,?,?)",
          h,
          token,
          Date.now() + untilExpiry,
        );
      slot.blocks = blocks;
      storage.kv.put("leases", leases);
    });
    // A new claim: a container asks for its recording only after it has signed
    // in. A claim heard again says nothing about now.
    this.signedIn();
    return true;
  }
  /** A job goes on without its container, or gives its place back before it claimed anything. It keeps
   * the blocks it claimed and may enter again. One said before it did is late: a call given up can still arrive. */
  leave(token: string, said: number) {
    const leases = this.leases();
    if ((leases[token]?.since ?? 0) > said) return;
    delete leases[token];
    this.ctx.storage.kv.put("leases", leases);
  }
  /** Only an explicit, confirmed unbilled suffix may be reused. A lost
   * acknowledgement leaves all blocks claimed, including after lease expiry. */
  release(token: string, downloads: number | null, finished: boolean) {
    const leases = this.leases();
    const slot = leases[token];
    const { storage } = this.ctx;
    if (finished) {
      this.places.free(token);
      const now = Date.now();
      const ended = Object.entries(
        storage.kv.get<Record<string, number>>("ended") ?? {},
      ).filter(([, until]) => until > now);
      // No deadline that enter accepts is further off than this.
      storage.kv.put(
        "ended",
        Object.fromEntries([...ended, [token, now + 6 * 3600000]]),
      );
    }
    if (!slot) {
      const waiting = storage.kv.get<Record<string, Waiting>>("waiting");
      if (waiting?.[token]) {
        delete waiting[token];
        storage.kv.put("waiting", waiting);
      }
      return;
    }
    storage.transactionSync(() => {
      if (
        slot.recording &&
        slot.blocks &&
        downloads !== null &&
        Number.isSafeInteger(downloads) &&
        downloads >= 0
      ) {
        for (const h of slot.blocks.slice(downloads))
          storage.sql.exec(
            "DELETE FROM blocks WHERE hash=? AND owner=?",
            h,
            token,
          );
      }
      if (finished) delete leases[token];
      else slot.recording = false;
      storage.kv.put("leases", leases);
    });
  }
  /** A sign-in that worked ends a hold at once. */
  private signedIn() {
    const { kv } = this.ctx.storage;
    const held = kv.get<Span>("sign-in-held");
    if (held && held.until > Date.now())
      kv.put("sign-in-held", { from: held.from, until: Date.now() });
    kv.delete("sign-in-unanswered");
  }
  /** When sign-in was last held, in milliseconds. */
  /** Scouting's month for every server together. The same claim is counted once. */
  claimScout(key: string, month: string, micros: number, minutes: number) {
    const { sql } = this.ctx.storage;
    sql.exec(
      "CREATE TABLE IF NOT EXISTS scouted(key TEXT PRIMARY KEY, month TEXT, micros INTEGER, minutes INTEGER)",
    );
    // A season is kept; a month only ever asks for its own.
    const year = `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`;
    sql.exec("DELETE FROM scouted WHERE month<?", year);
    if (sql.exec("SELECT 1 FROM scouted WHERE key=?", key).toArray().length)
      return true;
    const sum = sql
      .exec<{ micros: number; minutes: number }>(
        "SELECT coalesce(sum(micros),0) micros,coalesce(sum(minutes),0) minutes FROM scouted WHERE month=?",
        month,
      )
      .one();
    if (
      sum.micros + micros > scoutLimitAll.micros ||
      sum.minutes + minutes > scoutLimitAll.minutes
    )
      return false;
    sql.exec(
      "INSERT INTO scouted VALUES(?,?,?,?)",
      key,
      month,
      micros,
      minutes,
    );
    return true;
  }

  /** Gives back a claim whose order was not made. */
  releaseScout(key: string) {
    this.ctx.storage.sql.exec("DELETE FROM scouted WHERE key=?", key);
  }

  signInHold() {
    return this.ctx.storage.kv.get<Span>("sign-in-held") ?? null;
  }
  /** False while a refused sign-in still holds. */
  maySignIn() {
    return (this.signInHold()?.until ?? 0) <= Date.now();
  }
  /** A password that got neither yes nor no. Each job counts once. */
  unansweredSignIn(job: string) {
    this.ctx.storage.transactionSync(() => {
      const day = signInDay(Date.now());
      const kept = this.ctx.storage.kv.get<{ day: string; jobs: string[] }>(
        "sign-in-unanswered",
      );
      const jobs = new Set(kept?.day === day ? kept.jobs : []).add(job);
      this.ctx.storage.kv.put("sign-in-unanswered", { day, jobs: [...jobs] });
      if (jobs.size >= unansweredLimit) this.refuseSignIn();
    });
  }
  /** LiveBarn refused our sign-in. The operator reads of it once, not per job. */
  refuseSignIn() {
    const { storage } = this.ctx;
    storage.transactionSync(() => {
      const now = Date.now();
      const held = this.maySignIn() ? null : this.signInHold();
      if (!held)
        console.error(JSON.stringify({ event: "livebarn_sign_in_refused" }));
      // Holds add up: an earlier one that a waiting game may have sat through
      // moves the start back by as long as it lasted.
      const last = this.signInHold();
      const before =
        last && now - last.until < FILM_KEPT * 1000
          ? last.until - last.from
          : 0;
      storage.kv.put("sign-in-held", {
        from: held?.from ?? now - before,
        until: nextSignIn(now),
      });
    });
  }
}

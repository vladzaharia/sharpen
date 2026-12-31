import openSet from "../../../../video/open-set.json";
import manifest from "../../../../video/weights.json";
import type { FilmWorkLine } from "../../../core/platform";
import { platformOperators } from "../../../core/platform-operators";
import { discordRequest } from "../../../discord";
import { press, sentence } from "../../../discord/parts";
import type { Env } from "../../../env";
import { publicUrl } from "../../../hosts";
import { outgoing } from "../../../pictures/spec";
import { nightOf } from "../record/again";
import { within } from "../record/store";
import {
  type Answer,
  type LiveNet,
  type ModelFile,
  maxForm,
  maxNetwork,
  type Net,
  type Networks,
  type TaughtPart,
  type Word,
} from "./networks";
import { oldestCourier, type Report, type StopWord } from "./report";

const hour = 60 * 60_000;
const awayAfter = 12 * hour;
const failuresKept = 10;
/** How long the program's port is taken before the operators hear of it. */
const portHeld = 15 * 60_000;
/** How long a free machine may have another film program before the operators hear of it: it fetches a release's by
 * itself within minutes. */
const behindHeld = 3 * hour;
/** A machine not heard for this long was off meanwhile. A shorter silence may be a download that fails. */
const behindSilent = hour;
/** A courier not heard for this long was not seen to have the port taken meanwhile. */
const courierSilent = 5 * 60_000;
/** How long the old key opens once the new one is used. */
const changing = hour;
/** Between the tries of a message that did not go out, the last one from then on. */
const pauses = [1, 5, 30, 60].map((minutes) => minutes * 60_000);
const givenUp = 24 * hour;
/** This long with work waiting and none done is told. */
const untaught = 7 * 24 * hour;
/** For the learning store's answer: nothing waits long for it. */
const storeWait = 1000;
/** A count asked for that has not come by then is told. */
const uncountedAfter = 72 * hour;
/** So many tries of one hash may fail in a night, or be stopped under way; then it waits for the next night, and that
 * is told at once. A release stops the container, so stops have room of their own. */
const countMost = { try: 3, stop: 6 };
/** Between a try that failed and the next, so that one bad hour does not take a night's tries. */
const countApart = 3 * hour;

const messages = {
  walls: "Film walls do not hold. Games go elsewhere.",
  film: "Film could not be deleted. No games until it is.",
  away: "No word about film for 12 hours. Games go elsewhere.",
  lease: "A film job ended early: a restart, or a copied key.",
  short: "Film jobs keep ending early. Check the machine.",
  port: "Film cannot start: another program has its port.",
  learning: "No teaching for 7 days.",
  behind: "The machine runs an older version. Games go elsewhere.",
};
export type Trouble = keyof typeof messages;
type Owed = { what: Trouble; since: number; tries: number; next: number };
export type Part = "numbers" | "puck";
/** Why the store last gave the machine no film to read. */
export type Idle = "no_film" | "no_time" | "resting" | "no_map";
/** What the learning store says of itself: numbers and fixed words, nothing of any film. */
type Bar =
  | "answered"
  | "sure"
  | "offRoster"
  | "agree"
  | "open"
  | "seen"
  | "tooFast"
  | "twoPlaces"
  | "outside"
  | "hidden"
  /** Too few of its games were better. */
  | "better"
  /** It fell far behind in one game. */
  | "fall"
  | "longer"
  | "complete"
  | "ran"
  | "form"
  /** It was tried before. */
  | "again"
  /** For 14 nights it got no step further. */
  | "stuck";
export type Learned = {
  /** The night that ended last; null before the first. */
  night: {
    /** Its end. */
    until: number;
    films: number;
    gaveWay: number;
    teaching: { part: Part; done: number; of: number }[];
  } | null;
  exceptions: /** `trial`: it had passed its exam, and did not go live after all. */
  (
    | { what: "failed"; part: Part; bar: Bar | null; trial?: true }
    /** A network that went live was taken back. */
    | { what: "back"; part: Part; bar: Bar | null }
    /** It has no network or open set to start from. */
    | { what: "empty"; part: Part }
    /** So many nights its form for the machine's graphics was tried, and none came. */
    | { what: "form"; part: Part; nights: number }
    /** So many nights in a row its teaching, its trial or its watch got no step further. */
    | { what: "teaching" | "trial" | "watch"; part: Part; nights: number }
    /** So many nights in a row a fault of the store stopped all of this part. */
    | { what: "broken"; part: Part; nights: number }
    /** So many films are too long to be read. */
    | { what: "long"; films: number }
    /** Nothing to do until there are this many games more. */
    | {
        what: "games";
        needed: number;
        part: Part;
        side: "teach" | "choose" | "exam" | "trial" | "watch";
      }
    /** A number reader has waited three days for its count. */
    | { what: "uncounted" }
    /** The released network itself failed twice in a row. */
    | { what: "released"; part: Part }
    /** Game records whose summary could not be read for five nights. */
    | { what: "heads"; missing: number }
  )[];
  /** The trials and watches underway: so many games said something. `passed`: the trial said yes. */
  beside?: {
    part: Part;
    stage: "trial" | "watch";
    done: number;
    of: number;
    passed?: true;
  }[];
  /** Since when work has waited with none of it done; null while nothing waits. */
  stuck: number | null;
  /** Why the last night read nothing, when it gave a reason. */
  why?: Idle;
};
export type LearningStore = { now(): Promise<Learned> } & Networks;
type Last = {
  at: number;
  state: string;
  origin: string;
  /** Absent where its numbers were refused. */
  report?: Report;
};
/** For each part, what a new job takes and since when; no day where only the released one was ever live. */
export type NetworksNow = {
  word: Word["word"];
  parts: { part: Part; learned: boolean; since?: number }[];
};
export type MachineNow = {
  word: StopWord;
  last?: Omit<Last, "origin">;
  tooOld: boolean;
  failures: { at: number; what: Trouble }[];
  /** Since when a game is being read. Its numbers are not asked for until it ends. */
  reading?: number;
};

/** What a job reading said of its list: each part of the head's `nets`, and the files that were refused. */
export type NetsRan = {
  nets: LiveNet[];
  said?: Partial<Record<TaughtPart, string>>;
  refused?: string[];
  /** Not said by the network's own check: read off a job that broke. */
  inferred?: boolean;
};
/** This many films in a row, and the released network takes its place. */
const failedTwice = 2;
/** Jobs heard of: one said again counts once. */
const heardKept = 50;
type Failed = Word["failed"][number];
type Counted = NonNullable<Word["counted"]>;
/** The count the store asks for, on which open set, and since when. */
type Asked = ModelFile & { set: string; since: number };
type Tries = {
  /** Of the night that began at `night`. */
  try: number;
  stop: number;
  night: number;
  token: string;
  /** When a try last failed. */
  failed?: number;
  /** A night's tries were all used: it is named until it is counted. */
  gave?: true;
};

const only = (v: unknown, keys: string[]): v is Record<string, unknown> =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  Object.keys(v).every((k) => keys.includes(k));
const modelFile = (v: unknown, most: number): v is ModelFile => {
  const { sha256, bytes } = v as ModelFile;
  return (
    typeof sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(sha256) &&
    Number.isInteger(bytes) &&
    bytes >= 1 &&
    bytes <= most
  );
};
function liveNet(v: unknown): v is LiveNet {
  if (!only(v, ["part", "floor", "net", "since", "settled"])) return false;
  const { part, floor, net, since, settled } = v;
  if (part !== "numbers" && part !== "puck-judge") return false;
  // A number reader has a form, the puck's judge never.
  const formed = part === "numbers";
  return (
    floor === manifest[part].live &&
    only(net, ["sha256", "bytes", ...(formed ? ["form"] : [])]) &&
    modelFile(net, maxNetwork) &&
    (!formed ||
      (only((net as Net).form, ["sha256", "bytes"]) &&
        modelFile((net as Net).form, maxForm))) &&
    Number.isSafeInteger(since) &&
    (since as number) >= 0 &&
    typeof settled === "boolean"
  );
}
/** The rows that stand up to every check, or nothing where the answer itself does not. */
function checked(answer: unknown): LiveNet[] | undefined {
  if (!only(answer, ["v", "networks", "count"])) return;
  const { v, networks } = answer as Answer;
  if (v !== 1 || !Array.isArray(networks)) return;
  return networks.filter(
    (row) =>
      liveNet(row) &&
      networks.filter((other) => other?.part === row.part).length === 1,
  );
}

/** The newest numbers of the place that asks for work, its failures, and who hears of them. */
export class MachineNotes {
  #storage: DurableObjectStorage;
  #env: Env;
  constructor(storage: DurableObjectStorage, env: Env) {
    this.#storage = storage;
    this.#env = env;
  }
  word(): StopWord {
    return this.#storage.kv.get<StopWord>("word") ?? "all";
  }
  /**
   * Sets the word for an operator who saw `seen`, and in the same write the line the audit is told from.
   * A word that already stands is left as it is.
   */
  setWord(
    to: StopWord,
    seen: StopWord,
    operatorId: string,
  ): "saved" | "changed" {
    return this.#storage.transactionSync(() => {
      const from = this.word();
      if (from === to) return "saved";
      if (from !== seen) return "changed";
      this.#storage.kv.put("word", to);
      this.#storage.kv.put("untold", [
        ...this.untold(),
        { id: crypto.randomUUID(), operatorId, at: Date.now(), from, to },
      ]);
      return "saved";
    });
  }
  /** As `setWord`, for which networks new jobs take. */
  setNetworks(
    to: Word["word"],
    seen: Word["word"],
    operatorId: string,
  ): "saved" | "changed" {
    return this.#storage.transactionSync(() => {
      const from = this.netsWord();
      if (from === to) return "saved";
      if (from !== seen) return "changed";
      this.#storage.kv.put("networks-word", to);
      this.#storage.kv.put("networks-word-at", Date.now());
      this.#storage.kv.put("untold", [
        ...this.untold(),
        { id: crypto.randomUUID(), operatorId, at: Date.now(), from, to },
      ]);
      return "saved";
    });
  }
  /** Changes the audit does not have yet. */
  untold() {
    return this.#storage.kv.get<FilmWorkLine[]>("untold") ?? [];
  }
  audited(id: string) {
    this.#storage.kv.put(
      "untold",
      this.untold().filter((line) => line.id !== id),
    );
  }
  /** The last hash listed is the new one; an hour after its first use the one before it is refused. */
  keyed(hash: string, listed: string[]): boolean {
    const newest = listed.at(-1);
    const first = this.#storage.kv.get<{ hash: string; at: number }>("newest");
    const since = first?.hash === newest ? first?.at : undefined;
    if (hash !== newest)
      return since === undefined || Date.now() - since < changing;
    if (since === undefined)
      this.#storage.kv.put("newest", { hash, at: Date.now() });
    return true;
  }
  /** A game is handed: what is said of walls after it is of another job. */
  taken() {
    this.#storage.kv.delete("walled");
  }
  now(): MachineNow {
    const kept = this.#storage.kv.get<Last>("machine");
    const last = kept && {
      at: kept.at,
      state: kept.state,
      report: kept.report,
    };
    return {
      word: this.word(),
      ...(last && { last }),
      tooOld: !!last?.report && last.report.courier < oldestCourier,
      failures: this.#storage.kv.get<MachineNow["failures"]>("failures") ?? [],
    };
  }
  async note(
    state: string,
    said: Report | undefined,
    origin: string,
    has: string | null,
  ) {
    const at = Date.now();
    // A spare machine asks beside its job: the film it has then is that job's own.
    const working = state === "spare";
    const report = said && working ? { ...said, left: false } : said;
    const before = this.#storage.kv.get<Last>("machine");
    this.#storage.kv.put<Last>("machine", { at, state, origin, report });
    if (report?.why === "walls" || report?.last?.ended === "walls") {
      const job = JSON.stringify(report.last);
      if (this.#storage.kv.get<string>("walled") !== job) {
        this.#storage.kv.put("walled", job);
        this.#owe("walls");
      }
    } else if (report) this.taken();
    // Told once, until a job ends well again.
    if (report?.last?.ended === "app") this.#storage.kv.delete("stuck");
    else if (
      report?.last?.ended === "stuck" &&
      !this.#storage.kv.get("stuck")
    ) {
      this.#storage.kv.put("stuck", true);
      this.#owe("short");
    }
    if (report?.why === "port") {
      const held = this.#storage.kv.get<{ since: number; told?: true }>(
        "port",
      ) ?? { since: at };
      if (!before || at - before.at >= courierSilent) held.since = at;
      if (!held.told && at - held.since >= portHeld) {
        held.told = true;
        this.#owe("port");
      }
      this.#storage.kv.put("port", held);
    } else if (report) this.#storage.kv.delete("port");
    const behind = this.#storage.kv.get<{ since: number; told?: true }>(
      "behind",
    );
    if (has === this.#env.HONE_PACKAGE) this.#storage.kv.delete("behind");
    // It names none where a release needs libraries that only its own update brings.
    else if (state === "free" && this.#env.HONE_PACKAGE) {
      const held = behind ?? { since: at };
      if (!before || at - before.at >= behindSilent) held.since = at;
      if (!held.told && at - held.since >= behindHeld) {
        held.told = true;
        this.#owe("behind");
      }
      this.#storage.kv.put("behind", held);
    }
    // A break starts the hours anew; what was told stays told.
    else if (!behind?.told) this.#storage.kv.delete("behind");
    // Told once, until a question between jobs says that none is left.
    if (report?.left) {
      if (!this.#storage.kv.get("left") && this.#owe("film"))
        this.#storage.kv.put("left", true);
    } else if (report && !working) this.#storage.kv.delete("left");
    await this.#schedule();
  }
  /** The one sender: no question waits for Discord. It also finds the place away, 12 hours after a question. */
  async alarm() {
    const last = this.#storage.kv.get<Last>("machine");
    // Once: the next question starts the 12 hours anew.
    if (last && Date.now() >= this.#awayAt()) {
      this.#storage.kv.put("away", last.at);
      this.#owe("away");
    }
    await this.#send();
    // After the others are out: what it finds is sent by the next alarm, at once.
    await this.#look();
    await this.#schedule();
  }
  /** What the store says, or what it last said where it is slow or down. */
  async learned(): Promise<Learned | undefined> {
    const said =
      (await this.#ask()) ?? this.#storage.kv.get<Learned>("learned");
    const asked = this.#uncounted();
    const overdue = asked && Date.now() - asked.since >= uncountedAfter;
    const wanted = [asked, this.#releasedUncounted()];
    const uncounted =
      overdue || wanted.some((file) => file && this.#tries(file.sha256)?.gave);
    // Only while jobs take it. Its count is kept for a way back to it.
    const live = this.netsNow();
    const released = this.#failed().filter(
      (f) =>
        f.inRow >= failedTwice &&
        f.sha256 === manifest[f.part].live &&
        !live.some((r) => r.part === f.part && r.net.sha256 !== f.sha256),
    );
    if (!uncounted && !released.length) return said;
    return {
      night: null,
      stuck: null,
      ...said,
      exceptions: [
        ...(said?.exceptions ?? []).filter(
          ({ what }) => !uncounted || what !== "uncounted",
        ),
        ...(uncounted ? [{ what: "uncounted" as const }] : []),
        ...released.map(({ part }) => ({
          what: "released" as const,
          part: part === "numbers" ? part : ("puck" as const),
        })),
      ],
    };
  }
  /** Nothing where no store is bound, or it does not answer in time. A late answer is still kept. */
  async #ask(): Promise<Learned | undefined> {
    try {
      const asked = Promise.resolve(this.#env.HONE_LEARNING?.now()).then(
        (said) => {
          if (said) this.#storage.kv.put("learned", said);
          return said;
        },
      );
      return await within(asked, AbortSignal.timeout(storeWait));
    } catch {
      console.error(JSON.stringify({ event: "film_learning_failed" }));
    }
  }
  #netsAsked = 0;
  #netsKept = 0;
  netsWord(): Word["word"] {
    return this.#storage.kv.get<Word["word"]>("networks-word") ?? "itself";
  }
  /** Since when only released networks are taken; nothing while the store's own are. */
  netsReleased(): number | undefined {
    if (this.netsWord() !== "released") return;
    return this.#storage.kv.get<number>("networks-word-at") ?? 0;
  }
  #failed() {
    return this.#storage.kv.get<Failed[]>("networks-failed") ?? [];
  }
  /** Asks the store which networks are live and keeps its answer. Down, slow or older: what was kept stays. */
  async networks(): Promise<void> {
    const said: Word = {
      v: 1,
      word: this.netsWord(),
      failed: this.#failed().slice(-4),
      counted: this.#storage.kv.get<Counted>("counted") ?? null,
    };
    const turn = ++this.#netsAsked;
    try {
      const asked = Promise.resolve(
        this.#env.HONE_LEARNING?.networks(said),
      ).then((answer) => {
        // A late answer never takes the place of one asked for after it.
        if (!checked(answer) || turn < this.#netsKept) return;
        this.#netsKept = turn;
        this.#storage.kv.put("networks", answer);
        this.#askedFor((answer as Answer).count);
      });
      await within(asked, AbortSignal.timeout(storeWait));
    } catch {
      console.error(JSON.stringify({ event: "film_networks_failed" }));
    }
  }
  /** Another network or open set asked for: the last count is no longer said, and its three days begin. */
  #askedFor(count: unknown) {
    const { kv } = this.#storage;
    if (!only(count, ["sha256", "bytes"]) || !modelFile(count, maxNetwork)) {
      kv.delete("count-asked");
      return;
    }
    const { sha256, bytes } = count;
    const before = kv.get<Asked>("count-asked");
    if (before?.sha256 === sha256 && before.set === openSet.sha256) return;
    const set = openSet.sha256;
    kv.put<Asked>("count-asked", { sha256, bytes, set, since: Date.now() });
    if (!this.#isCounted(sha256)) kv.delete("counted");
  }
  /** A count on another open set is none. */
  #isCounted(sha256: string) {
    const done = this.#storage.kv.get<Counted>("counted");
    return done?.sha256 === sha256 && done.set === openSet.sha256;
  }
  #uncounted() {
    let asked = this.#storage.kv.get<Asked>("count-asked");
    if (!asked || this.#isCounted(asked.sha256)) return;
    // A release brought another set before the store asked again: the wait is new.
    if (asked.set !== openSet.sha256) {
      asked = { ...asked, set: openSet.sha256, since: Date.now() };
      this.#storage.kv.put("count-asked", asked);
    }
    return asked;
  }
  /** The released number reader, and the mark of the release it was counted in. */
  #released() {
    const sha256 = manifest.numbers.live;
    const { versions } = manifest.numbers;
    const { bytes } = (versions as Record<string, { bytes: number }>)[
      sha256
    ] as { bytes: number };
    const release = `${sha256}:${openSet.sha256}:${this.#env.HONE_PACKAGE}`;
    return { file: { sha256, bytes }, release };
  }
  #releasedUncounted(): ModelFile | undefined {
    const { file, release } = this.#released();
    const done = this.#storage.kv.get<{ release: string }>("counted-released");
    return done?.release === release ? undefined : file;
  }
  #tries(sha256: string, release = this.#released().release) {
    return this.#storage.kv.get<Tries>(`count-tries:${release}:${sha256}`);
  }
  /** Whether no try begins now: one failed a short while ago, or this night's are used. */
  #waits(sha256: string) {
    const tries = this.#tries(sha256);
    if (!tries) return false;
    const now = Date.now();
    if (tries.failed !== undefined && now - tries.failed < countApart)
      return true;
    return (
      tries.night === nightOf(now).from &&
      (tries.try >= countMost.try || tries.stop >= countMost.stop)
    );
  }
  /** A try told twice counts once. */
  countFailed(
    sha256: string,
    release: string,
    token: string,
    how: "try" | "stop",
  ) {
    const before = this.#tries(sha256, release);
    if (before?.token === token) return;
    const now = Date.now();
    const night = nightOf(now).from;
    const used = before?.night === night ? before : { try: 0, stop: 0 };
    const tries: Tries = {
      ...before,
      try: used.try,
      stop: used.stop,
      night,
      token,
      ...(how === "try" && { failed: now }),
    };
    if (++tries[how] >= countMost[how]) tries.gave = true;
    this.#storage.kv.put<Tries>(`count-tries:${release}:${sha256}`, tries);
  }
  /** What is to be counted now: what the store asks for, else the released reader once after a release. */
  toCount(): { file: ModelFile; release: string } | undefined {
    const asked = this.#uncounted();
    const { release } = this.#released();
    if (asked && !this.#waits(asked.sha256))
      return { file: { sha256: asked.sha256, bytes: asked.bytes }, release };
    const file = this.#releasedUncounted();
    return file && !this.#waits(file.sha256) ? { file, release } : undefined;
  }
  /** A result ordered before a release is dropped: the release is counted anew. */
  counted(
    sha256: string,
    ordered: string,
    { share, cuts }: { share: number; cuts: number },
  ) {
    const { file, release } = this.#released();
    if (cuts !== openSet.cuts || ordered !== release) return;
    const { kv } = this.#storage;
    // The release mark names the open set, so this result is of the set of today.
    const found: Counted = { sha256, set: openSet.sha256, share, cuts };
    if (sha256 === file.sha256)
      kv.put("counted-released", { release, ...found });
    if (kv.get<Asked>("count-asked")?.sha256 === sha256)
      kv.put<Counted>("counted", found);
  }
  /** The list a new job takes. A part without a row runs the released network. */
  netsNow(): LiveNet[] {
    if (this.netsWord() === "released") return [];
    const failed = this.#failed();
    return (checked(this.#storage.kv.get("networks")) ?? []).filter(
      ({ part, net, floor }) =>
        // Nothing stands in for the released one: it stays, and a good run clears it.
        net.sha256 === floor ||
        !failed.some(
          (f) =>
            f.part === part &&
            f.sha256 === net.sha256 &&
            f.inRow >= failedTwice,
        ),
    );
  }
  networksNow(): NetworksNow {
    const live = this.netsNow();
    return {
      word: this.netsWord(),
      parts: (["numbers", "puck-judge"] as const).map((part) => {
        const row = live.find((one) => one.part === part);
        return {
          part: part === "numbers" ? "numbers" : "puck",
          learned: !!row && row.net.sha256 !== row.floor,
          ...(row?.since && { since: row.since }),
        };
      }),
    };
  }
  /** Counts the failures in a row of each network a job had. The second one is told to the store at once. */
  async netsRan(job: string, { nets, said, refused = [], inferred }: NetsRan) {
    const heard = this.#storage.kv.get<string[]>("networks-heard") ?? [];
    if (heard.includes(job)) return;
    let failed = this.#failed();
    let tell = false;
    for (const { part, net } of nets) {
      // The program says "failed" for the judge only where there was a puck to judge.
      const no =
        said?.[part] === "failed" ||
        refused.some((name) => name.split(".")[0] === part);
      if (!no && said?.[part] !== net.sha256) continue;
      // One incident can break two jobs: what is read off them counts once in 24 hours.
      if (inferred) {
        const key = `networks-inferred:${part}`;
        const last = this.#storage.kv.get<{ sha256: string; at: number }>(key);
        const at = Date.now();
        if (last?.sha256 === net.sha256 && at - last.at < 24 * 60 * 60 * 1000)
          continue;
        this.#storage.kv.put(key, { sha256: net.sha256, at });
      }
      const before = failed.find(
        (f) => f.part === part && f.sha256 === net.sha256,
      );
      failed = failed.filter((f) => f !== before);
      if (!no) continue;
      const inRow = (before?.inRow ?? 0) + 1;
      failed.push({ part, sha256: net.sha256, inRow });
      tell ||= inRow === failedTwice;
    }
    this.#storage.kv.put("networks-failed", failed.slice(-4));
    this.#storage.kv.put("networks-heard", [...heard, job].slice(-heardKept));
    if (tell) await this.networks();
  }
  /** The store is looked at once a day, when a night is over. */
  #lookAt() {
    if (!this.#env.HONE_LEARNING) return Number.POSITIVE_INFINITY;
    const set = this.#storage.kv.get<number>("look");
    if (set !== undefined) return set;
    const { until } = nightOf(Date.now());
    this.#storage.kv.put("look", until);
    return until;
  }
  async #look() {
    if (Date.now() < this.#lookAt()) return;
    this.#storage.kv.put("look", nightOf(Date.now()).until);
    const since = (await this.#ask())?.stuck;
    if (!since || Date.now() - since < untaught) return;
    // The oldest of what waits may be taken away, and the wait then looks like another one.
    if (Date.now() - (this.#told().learning ?? 0) < untaught) return;
    // Once for one wait, however long it lasts.
    if (this.#storage.kv.get<number>("untaught") === since) return;
    this.#storage.kv.put("untaught", since);
    this.#owe("learning");
  }
  #awayAt() {
    const last = this.#storage.kv.get<Last>("machine");
    return last && this.#storage.kv.get<number>("away") !== last.at
      ? last.at + awayAfter
      : Number.POSITIVE_INFINITY;
  }
  /** The alarm stands at whichever comes first. A message waits for an origin its link can be made from. */
  async #schedule() {
    const origin = this.#storage.kv.get<Last>("machine")?.origin;
    const next = Math.min(
      this.#awayAt(),
      this.#lookAt(),
      ...(origin ? this.#owed().map(({ next }) => next) : []),
    );
    const set = await this.#storage.getAlarm();
    if (Number.isFinite(next) && (set === null || set > next))
      await this.#storage.setAlarm(next);
  }
  #told() {
    return this.#storage.kv.get<Partial<Record<Trouble, number>>>("told") ?? {};
  }
  #owed() {
    return this.#storage.kv.get<Owed[]>("owed") ?? [];
  }
  /** Whether it is to be told now: not while it waits to be sent, nor within the hour after it was. */
  #owe(what: Trouble) {
    const now = Date.now();
    if (this.#owed().some((one) => one.what === what)) return false;
    if (now - (this.#told()[what] ?? -hour) < hour) return false;
    this.#storage.kv.put("owed", [
      ...this.#owed(),
      { what, since: now, tries: 0, next: now },
    ]);
    this.#storage.kv.put(
      "failures",
      [...this.now().failures, { at: now, what }].slice(-failuresKept),
    );
    return true;
  }
  /** Tells the operators, each kind at most once an hour after it went out. */
  async tell(what: Trouble) {
    this.#owe(what);
    await this.#schedule();
  }
  /** Sends what is due. What reaches no operator waits longer each time, for a day. */
  async #send() {
    const origin = this.#storage.kv.get<Last>("machine")?.origin;
    if (!origin) return;
    const link = press("dashboard", publicUrl("/platform", origin));
    const token = this.#env.DISCORD_BOT_TOKEN;
    for (const { what, next } of this.#owed()) {
      if (next > Date.now()) continue;
      const message = outgoing(
        sentence({ say: messages[what], buttons: [link] }),
        false,
      );
      let sent = false;
      for (const id of platformOperators(this.#env))
        try {
          const channel = await discordRequest<{ id: string }>(
            "POST",
            "/users/@me/channels",
            { recipient_id: id },
            token,
          );
          await discordRequest(
            "POST",
            `/channels/${channel?.id}/messages`,
            message,
            token,
          );
          sent = true;
        } catch {
          console.error(JSON.stringify({ event: "film_tell_failed", what }));
        }
      const now = Date.now();
      if (sent) this.#storage.kv.put("told", { ...this.#told(), [what]: now });
      // Read again: a question may have added one meanwhile.
      this.#storage.kv.put(
        "owed",
        this.#owed().flatMap((one) => {
          if (one.what !== what) return [one];
          if (sent) return [];
          if (now - one.since >= givenUp) {
            // It reached nobody, so what is still there is told anew.
            if (what === "film") this.#storage.kv.delete("left");
            return [];
          }
          const pause = pauses[one.tries] ?? (pauses.at(-1) as number);
          return [{ ...one, tries: one.tries + 1, next: now + pause }];
        }),
      );
    }
  }
}

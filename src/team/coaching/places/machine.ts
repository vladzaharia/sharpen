import type { FilmWorkLine } from "../../../core/platform";
import { platformOperators } from "../../../core/platform-operators";
import { discordRequest } from "../../../discord";
import { press, sentence } from "../../../discord/parts";
import type { Env } from "../../../env";
import { publicUrl } from "../../../hosts";
import { outgoing } from "../../../pictures/spec";
import { oldestCourier, type Report, type StopWord } from "./report";

const hour = 60 * 60_000;
export const awayAfter = 12 * hour;
const failuresKept = 10;
/** How long the old key opens once the new one is used. */
const changing = hour;

const messages = {
  walls: "Film walls do not hold. Games go elsewhere.",
  film: "Film could not be deleted. No games until it is.",
  away: "No word about film for 12 hours. Games go elsewhere.",
  lease: "A film job ended early: a restart, or a copied key.",
};
export type Trouble = keyof typeof messages;
type Last = {
  at: number;
  state: string;
  origin: string;
  /** Absent where its numbers were refused. */
  report?: Report;
};
export type MachineNow = {
  word: StopWord;
  last?: Omit<Last, "origin">;
  tooOld: boolean;
  failures: { at: number; what: Trouble }[];
  /** Since when a game is being read. Its numbers are not asked for until it ends. */
  reading?: number;
};

/** The newest numbers of the place that asks for work, its failures, and who hears of them. */
export class MachineNotes {
  #storage: DurableObjectStorage;
  #env: Env;
  #sending = new Set<Trouble>();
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
  /** Of the listed hashes, the one first used last is the new one; an hour later the others are refused. */
  keyed(hash: string, listed: string[]): boolean {
    const at = Date.now();
    const used = this.#storage.kv.get<Record<string, number>>("keys") ?? {};
    if (used[hash] === undefined) {
      used[hash] = at;
      this.#storage.kv.put("keys", used);
    }
    const newest = Math.max(...listed.map((one) => used[one] ?? 0));
    return used[hash] === newest || at - newest < changing;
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
  async note(state: string, report: Report | undefined, origin: string) {
    const at = Date.now();
    this.#storage.kv.put<Last>("machine", { at, state, origin, report });
    if ((await this.#storage.getAlarm()) === null)
      await this.#storage.setAlarm(at + awayAfter);
    if (report?.why === "walls" || report?.last?.ended === "walls") {
      const job = JSON.stringify(report.last);
      if (this.#storage.kv.get<string>("walled") !== job) {
        this.#storage.kv.put("walled", job);
        this.#owe("walls");
      }
    } else if (report) this.taken();
    if (report?.left) this.#owe("film");
    await this.#send();
  }
  /** Due 12 hours after a question: told when none came since. */
  async alarm() {
    const last = this.#storage.kv.get<Last>("machine");
    if (!last) return;
    if (Date.now() - last.at < awayAfter)
      return this.#storage.setAlarm(last.at + awayAfter);
    // Once: the next question sets the next alarm. One that did not go out is tried again.
    // The alarm also rings for other retries, so what was told of is kept.
    if (this.#storage.kv.get<number>("awayTold") === last.at) return;
    await this.tell("away");
    if (this.#owed().includes("away"))
      await this.#storage.setAlarm(Date.now() + hour);
    else this.#storage.kv.put("awayTold", last.at);
  }
  #told() {
    return this.#storage.kv.get<Partial<Record<Trouble, number>>>("told") ?? {};
  }
  #owed() {
    return this.#storage.kv.get<Trouble[]>("owed") ?? [];
  }
  #owe(what: Trouble) {
    const now = Date.now();
    if (this.#owed().includes(what)) return;
    if (now - (this.#told()[what] ?? -hour) < hour) return;
    this.#storage.kv.put("owed", [...this.#owed(), what]);
    this.#storage.kv.put(
      "failures",
      [...this.now().failures, { at: now, what }].slice(-failuresKept),
    );
  }
  /** Tells the operators, each kind at most once an hour after it went out. */
  async tell(what: Trouble) {
    this.#owe(what);
    await this.#send();
  }
  /** Sends what is owed. What reaches no operator stays owed. */
  async #send() {
    const origin = this.#storage.kv.get<Last>("machine")?.origin;
    if (!origin) return;
    const link = press("dashboard", publicUrl("/platform", origin));
    const token = this.#env.DISCORD_BOT_TOKEN;
    for (const what of this.#owed()) {
      if (this.#sending.has(what)) continue;
      this.#sending.add(what);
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
      this.#sending.delete(what);
      if (!sent) continue;
      this.#storage.kv.put("told", { ...this.#told(), [what]: Date.now() });
      this.#storage.kv.put(
        "owed",
        this.#owed().filter((kind) => kind !== what),
      );
    }
  }
}

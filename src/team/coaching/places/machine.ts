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
  report: Report;
};
export type MachineNow = {
  word: StopWord;
  last?: Omit<Last, "origin">;
  tooOld: boolean;
  failures: { at: number; what: Trouble }[];
};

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
  setWord(word: StopWord) {
    this.#storage.kv.put("word", word);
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
      tooOld: !!last && last.report.courier < oldestCourier,
      failures: this.#storage.kv.get<MachineNow["failures"]>("failures") ?? [],
    };
  }
  async note(state: string, report: Report, origin: string) {
    const at = Date.now();
    this.#storage.kv.put<Last>("machine", { at, state, origin, report });
    if ((await this.#storage.getAlarm()) === null)
      await this.#storage.setAlarm(at + awayAfter);
    if (report.why === "walls" || report.last?.ended === "walls")
      await this.tell("walls");
    if (report.left) await this.tell("film");
  }
  /** Due 12 hours after a question: told when none came since. */
  async alarm() {
    const last = this.#storage.kv.get<Last>("machine");
    if (!last) return;
    if (Date.now() - last.at < awayAfter)
      return this.#storage.setAlarm(last.at + awayAfter);
    // Once: the next question sets the next alarm.
    await this.tell("away");
  }
  /** Tells the operators, each kind at most once an hour. */
  async tell(what: Trouble) {
    const now = Date.now();
    const told =
      this.#storage.kv.get<Partial<Record<Trouble, number>>>("told") ?? {};
    if (now - (told[what] ?? -hour) < hour) return;
    this.#storage.kv.put("told", { ...told, [what]: now });
    this.#storage.kv.put(
      "failures",
      [...this.now().failures, { at: now, what }].slice(-failuresKept),
    );
    const origin = this.#storage.kv.get<Last>("machine")?.origin;
    if (!origin) return;
    const link = press("dashboard", publicUrl("/platform", origin));
    const message = outgoing(
      sentence({ say: messages[what], buttons: [link] }),
      false,
    );
    const token = this.#env.DISCORD_BOT_TOKEN;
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
      } catch {
        console.error(JSON.stringify({ event: "film_tell_failed", what }));
      }
  }
}

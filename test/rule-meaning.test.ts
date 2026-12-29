import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ruleKey } from "../src/mobile/model";
import { teamModule } from "../src/team/module";
import stock from "../src/team/rules/books/vectors.json" with { type: "json" };
import {
  findByMeaning,
  modelKey,
  PICK_MODEL,
  PICK_WORDING,
  pickedOf,
  pickInput,
  rankByMeaning,
  takeSearch,
} from "../src/team/rules/meaning";
import {
  ruleHash,
  ruleTexts,
  VECTOR_MODEL,
} from "../src/team/rules/meaning-text";
import { boundSets, listRules, seedRules } from "../src/team/rules/store";
import used from "./fixtures/rule-search.json" with { type: "json" };
import { admin, guildId, interaction, workshop } from "./helpers";
import { expectLogs, outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const words = (base64: string) => {
  // A loop, as in the app: Uint8Array.from with a callback takes most of a second for the books.
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Int16Array(bytes.buffer);
};
const rule = (key: string, title: string, body: string) => ({
  key,
  topic: "conduct" as const,
  title,
  body,
  group: "league" as const,
  provider: "khl",
});
const assets = {
  fetch: async () => Response.json(stock),
};
/** Words no stock book holds, so their vectors are the team's own. */
const own = [
  rule("zamboni", "Zamboni", "Stay off. The machine goes first."),
  rule("coolers", "Coolers", "No glass."),
];
const vector = (at = 0) => {
  const v = new Array<number>(1024).fill(0);
  v[at] = 1;
  return v;
};
type Call = { model: string; input: Record<string, unknown> };
/** Workers AI, faked: the reply of the pick, or never. */
function fake(reply?: string, hang: "vector" | "pick" | "" = "") {
  const calls: Call[] = [];
  return {
    calls,
    run(model: string, input: Record<string, unknown>): Promise<unknown> {
      calls.push({ model, input });
      if (hang === (model === VECTOR_MODEL ? "vector" : "pick"))
        return new Promise(() => {});
      if (model === VECTOR_MODEL)
        return Promise.resolve({
          data: (input.text as string[]).map(() => vector()),
        });
      return Promise.resolve({
        choices: [{ message: { content: reply ?? "none" } }],
      });
    },
  };
}
const inSql = <T>(
  work: (sql: SqlStorage, storage: DurableObjectStorage) => Promise<T> | T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    work(state.storage.sql, state.storage),
  );
const table = (sql: SqlStorage) =>
  sql.exec(
    "CREATE TABLE IF NOT EXISTS rule_vectors (hash TEXT PRIMARY KEY, vector BLOB NOT NULL)",
  );
const kept = (sql: SqlStorage) =>
  sql.exec("SELECT hash FROM rule_vectors").toArray().length;
/** Own rules are computed apart from the search: waits for this many. */
const stored = (sql: SqlStorage, count: number) =>
  vi.waitFor(() => expect(kept(sql)).toBe(count));
const stockRules = () =>
  inSql((sql, storage) => {
    seedRules(storage);
    return listRules(sql, boundSets(sql), "reference");
  });

describe("search by meaning", () => {
  describe("asks the model the examined prompt, to the letter", () => {
    const readBooks = async () => {
      const { league, usah } = await inSql((sql, storage) => {
        seedRules(storage);
        const sets = boundSets(sql);
        return {
          league: listRules(sql, sets, "reference"),
          usah: listRules(sql, { ...sets, league: null }, "reference"),
        };
      });
      const withVectors = async (entries: typeof league) =>
        [
          entries,
          await Promise.all(
            entries.map(async (e) =>
              words(
                (stock as Record<string, string>)[await ruleHash(e)] as string,
              ),
            ),
          ),
        ] as const;
      return {
        league: await withVectors(league),
        usah: await withVectors(usah),
      };
    };
    let books: Awaited<ReturnType<typeof readBooks>>;
    beforeAll(async () => {
      books = await readBooks();
    });

    it("for 100 questions", () => expect(used).toHaveLength(100));

    // Every question ranks a whole book, so a test holds ten of them.
    it.each(
      Array.from({ length: Math.ceil(used.length / 10) }, (_, at) => at * 10),
    )("from question %i on", async (from) => {
      const unequal: string[] = [];
      for (const one of used.slice(from, from + 10)) {
        const [entries, vectors] = books[one.usah ? "usah" : "league"];
        const listed = rankByMeaning(entries, one.q, vectors, [
          ...words(one.vector),
        ]).slice(0, 20);
        const sent = new TextEncoder().encode(
          JSON.stringify(pickInput(one.q.trim().slice(0, 100), listed)),
        );
        const digest = await crypto.subtle.digest("SHA-256", sent);
        const hex = [...new Uint8Array(digest, 0, 8)]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("");
        if (hex !== one.prompt) unequal.push(one.q);
      }
      expect(unequal).toEqual([]);
    });
  });

  it("takes only listed keys, at most three", () => {
    const listed = [...own, rule("skates", "Skates", "Sharp.")];
    const read = (content: string) =>
      pickedOf({ choices: [{ message: { content } }] }, listed).map(
        (e) => e.key,
      );
    expect(read("khl:coolers, khl:zamboni")).toEqual(["coolers", "zamboni"]);
    expect(read("none")).toEqual([]);
    expect(read("khl:coolers, khl:foreign")).toEqual([]);
    expect(read("The answer is khl:coolers.")).toEqual([]);
    expect(read(Array(10).fill("khl:coolers").join(", "))).toEqual([]);
    expect(pickedOf(undefined, listed)).toEqual([]);
  });

  it("sends only the words and the rules' text", async () => {
    const ai = fake("khl:coolers");
    const found = await inSql(async (sql) => {
      table(sql);
      const ask = () =>
        findByMeaning({
          assets,
          ai,
          sql,
          entries: own,
          words: `beer box ${"x".repeat(200)}`,
        });
      await ask();
      await stored(sql, 2);
      return ask();
    });
    const question = `beer box ${"x".repeat(91)}`;
    expect(found?.map((e) => e.key)).toEqual(["coolers"]);
    expect(ai.calls[0]).toEqual({
      model: VECTOR_MODEL,
      input: { text: [question] },
    });
    expect(ai.calls[1]?.input).toEqual({
      text: [
        "Zamboni. Stay off. The machine goes first.",
        "Zamboni. Stay off.",
        "Zamboni. The machine goes first.",
        "Coolers. No glass.",
        "Coolers. No glass.",
      ],
    });
    const pick = ai.calls.at(-1);
    const listed = JSON.parse(
      (pick!.input as { messages: { content: string }[] }).messages[1]!.content,
    ) as { entries: { key: string }[] };
    expect(pick).toEqual({
      model: PICK_MODEL,
      input: {
        messages: [
          { role: "system", content: PICK_WORDING },
          {
            role: "user",
            content: JSON.stringify({
              question,
              entries: listed.entries.map(({ key }) => ({
                key,
                text:
                  key === "khl:coolers"
                    ? "Coolers. No glass."
                    : "Zamboni. Stay off. The machine goes first.",
              })),
            }),
          },
        ],
        temperature: 0,
        max_tokens: 100,
        chat_template_kwargs: { enable_thinking: false },
      },
    });
  });

  it("answers with the ranking when the pick is late, and fails when the vector is or the service is gone", async () => {
    // The budget is a timer: the suite's fake clock would never ring it.
    vi.useRealTimers();
    const entries = await stockRules();
    const ask = (ai: ReturnType<typeof fake> | undefined) =>
      inSql((sql) =>
        findByMeaning({
          assets,
          ai,
          sql,
          entries,
          words: "beer",
          budget: 500,
        }),
      );
    expect(await ask(fake("none", "pick"))).toHaveLength(3);
    expect(await ask(fake("none", "vector"))).toBeUndefined();
    expect(await ask(undefined)).toBeUndefined();
    expect(
      await ask({
        calls: [],
        run: () => Promise.reject(new Error("no service")),
      }),
    ).toBeUndefined();
  });

  it("keeps a team's vectors, redoes an edited rule and drops a removed one", async () => {
    await inSql(async (sql) => {
      table(sql);
      const ai = fake();
      const ask = (entries: typeof own) =>
        findByMeaning({
          assets,
          ai,
          sql,
          entries,
          words: "beer",
        });
      const embedded = () =>
        ai.calls.filter(
          (c) =>
            c.model === VECTOR_MODEL &&
            (c.input.text as string[])[0] !== "beer",
        ).length;
      // Side by side, they compute each rule once.
      await Promise.all([ask(own), ask(own)]);
      await stored(sql, 2);
      expect(embedded()).toBe(1);
      const before = embedded();
      await ask(own);
      expect(embedded()).toBe(before);
      await ask([
        own[0] as (typeof own)[number],
        rule("coolers", "Coolers", "Cans."),
      ]);
      await stored(sql, 2);
      expect(embedded()).toBe(before + 1);
      await ask([own[0] as (typeof own)[number]]);
      expect(kept(sql)).toBe(1);
    });
  });

  it("stops at 20 an hour for a person and 500 a day for a server", () => {
    const stored = new Map<string, unknown>();
    const kv = {
      get: <T>(key: string) => stored.get(key) as T,
      put: <T>(key: string, value: T) => void stored.set(key, value),
    };
    const now = 1_800_000_000_000;
    for (let n = 0; n < 20; n++) expect(takeSearch(kv, "a", now)).toBe(true);
    expect(takeSearch(kv, "a", now)).toBe(false);
    expect(takeSearch(kv, "a", now + 3_600_001)).toBe(true);
    for (let n = 0; n < 479; n++)
      expect(takeSearch(kv, `p${n}`, now + 3_600_001)).toBe(true);
    expect(takeSearch(kv, "b", now + 3_600_001)).toBe(false);
    expect(takeSearch(kv, "b", now + 90_000_001)).toBe(true);
    // Who asked is not kept past the hour, by a refusal's write either.
    expect(takeSearch(kv, "c", now + 93_600_002)).toBe(true);
    expect(JSON.stringify(stored.get("rule-searches"))).not.toContain('"b"');
  });

  it("throws away the question's late vector, and still keeps the rules' own", async () => {
    vi.useRealTimers();
    await inSql(async (sql) => {
      table(sql);
      sql.exec("DELETE FROM rule_vectors");
      const late: (() => void)[] = [];
      const signals: AbortSignal[] = [];
      const found = await findByMeaning({
        assets,
        ai: {
          run(_, input, options) {
            signals.push(options!.signal);
            return new Promise((done) =>
              late.push(() =>
                done({
                  data: (input.text as string[]).map(() => vector()),
                }),
              ),
            );
          },
        },
        sql,
        entries: own,
        words: "beer",
        budget: 50,
      });
      expect(found).toBeUndefined();
      expect(signals.map((s) => s.aborted)).toEqual([true, false]);
      for (const send of late) send();
      await stored(sql, 2);
    });
  });

  it("answers from the other rules at once while an own rule's vectors never come", async () => {
    const stock = await stockRules();
    const zamboni = own[0] as (typeof own)[number];
    await inSql(async (sql) => {
      table(sql);
      sql.exec("DELETE FROM rule_vectors");
      const indexed: AbortSignal[] = [];
      const ask = () =>
        findByMeaning({
          assets,
          ai: {
            run(model, input, options) {
              if (model !== VECTOR_MODEL)
                return Promise.resolve({ response: "none" });
              if ((input.text as string[])[0] === "beer")
                return Promise.resolve({ data: [vector()] });
              indexed.push(options!.signal);
              return new Promise(() => {});
            },
          },
          sql,
          entries: [...stock, zamboni],
          words: "beer",
        });
      // No clock moves: a search that waited for them would never return.
      expect(await ask()).toEqual([]);
      expect(await ask()).toEqual([]);
      expect(indexed).toHaveLength(1);
      // Their own clock ends the run, and a later search tries again.
      await vi.advanceTimersByTimeAsync(10_000);
      expect(indexed[0]?.aborted).toBe(true);
      await ask();
      expect(indexed).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(kept(sql)).toBe(0);
    });
  });

  it("sends at most 50 texts of a rule, and computes at most 100 rules a run", async () => {
    const long = rule("long", "Long", "Yes. ".repeat(120).trim());
    expect(ruleTexts(long)).toHaveLength(50);
    await inSql(async (sql) => {
      table(sql);
      const ai = fake();
      const many = [
        long,
        ...Array.from({ length: 149 }, (_, n) =>
          rule(`r${n}`, `Rule ${n}`, "No."),
        ),
      ];
      const ask = () =>
        findByMeaning({
          assets,
          ai,
          sql,
          entries: many,
          words: "beer",
        });
      sql.exec("DELETE FROM rule_vectors");
      await ask();
      await stored(sql, 100);
      const sizes = ai.calls
        .filter((c) => c.model === VECTOR_MODEL)
        .map((c) => (c.input.text as string[]).length);
      expect(Math.max(...sizes)).toBe(50);
      await ask();
      await stored(sql, 150);
    });
  });

  it("starts after the last rule tried, so that failing ones hold nobody back", async () => {
    await inSql(async (sql) => {
      table(sql);
      sql.exec("DELETE FROM rule_vectors");
      const many = Array.from({ length: 150 }, (_, n) =>
        rule(`f${n}`, `Failing ${n}`, "No."),
      );
      const sent = new Set<string>();
      const ask = () =>
        findByMeaning({
          assets,
          ai: {
            run(model, input) {
              const texts = input.text as string[];
              if (model !== VECTOR_MODEL || texts[0] === "beer")
                return Promise.resolve({ data: [vector()] });
              for (const one of texts) sent.add(one.split(".")[0]!);
              return Promise.reject(new Error("no service"));
            },
          },
          sql,
          entries: many,
          words: "beer",
        });
      await ask();
      await vi.waitFor(() => expect(sent.size).toBe(100));
      await vi.waitFor(async () => {
        await ask();
        expect(sent.size).toBe(150);
      });
    });
  });
});

type AiFake = ReturnType<typeof fake>;
const give = (ai: AiFake) =>
  runInDurableObject(workshop(), (instance) => {
    const object = instance as unknown as { env: Env };
    object.env = { ...object.env, AI: ai as unknown as Env["AI"] };
  });
const setup = () =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "module-state",
    module: "team",
    on: true,
  });
const command = (value: string) =>
  interaction({
    type: 2,
    data: { name: "rules", options: [{ name: "search", type: 3, value }] },
  });
/** Runs the alarm and returns what Discord was sent for the deferred reply. */
async function delivered() {
  outbound.mockImplementation(async () => Response.json({ id: "1" }));
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.sql.exec("UPDATE replies SET next_attempt = 0");
  });
  await runDurableObjectAlarm(workshop());
  const patch = outbound.mock.calls.find(([url]) =>
    String(url).endsWith("/messages/@original"),
  );
  return String(patch?.[1]?.body);
}

describe("/rules by meaning", () => {
  it("makes no call for a number or a title", async () => {
    await setup();
    const ai = fake();
    await give(ai);
    for (const words of ["appeals", "201", "9999"])
      expect(await workshop().handle(command(words))).toMatchObject({
        type: 4,
      });
    expect(ai.calls).toEqual([]);
  });

  it("defers, survives a restart and a duplicate, and sends the card", async () => {
    await setup();
    await give(fake());
    const asked = command("zzzzqx");
    const deferred = { type: 5, data: { flags: 64 } };
    expect(await workshop().handle(asked)).toEqual(deferred);
    expect(await workshop().handle(asked)).toEqual(deferred);
    await evictDurableObject(workshop());
    await give(fake("none"));
    expect(await delivered()).toContain("No rules found");
  });

  it("answers the Another word form in place", async () => {
    await setup();
    await give({
      calls: [],
      async run(model, input) {
        if (model === VECTOR_MODEL) return { data: [vector()] };
        const { entries } = JSON.parse(
          (input as { messages: { content: string }[] }).messages[1]!.content,
        ) as { entries: { key: string; text: string }[] };
        return { response: entries[0]?.key };
      },
    });
    const form = interaction({
      type: 5,
      message: { id: "100000000000000050", flags: 64 },
      data: {
        custom_id: "tm:rules:-:found",
        components: [
          {
            type: 18,
            component: { type: 4, custom_id: "words", value: "zzzzqx" },
          },
        ],
      },
    });
    expect(await workshop().handle(form)).toEqual({ type: 6 });
    const card = await delivered();
    expect(card).toContain("###");
    expect(card).not.toContain("No rules found");
  });

  it("gives the web keys, and nothing of what was typed to the log", async () => {
    await setup();
    await give(fake());
    const spy = vi.spyOn(console, "log");
    expect(await workshop().askRules(admin, "zzzzqx")).toEqual({ keys: [] });
    expect(spy.mock.calls.flat().join()).toContain("rule_search");
    expect(spy.mock.calls.flat().join()).not.toContain("zzzzqx");
    const typed = await workshop().askRules(admin, "appeals");
    expect("keys" in typed && typed.keys?.length).toBeTruthy();
  });

  const reference = () =>
    inSql((sql, storage) => {
      seedRules(storage);
      return listRules(sql, boundSets(sql), "reference");
    });
  /** Picks the listed entry at this place, and keeps what was listed. */
  const picks = (at: number) => {
    const listed: string[] = [];
    return {
      calls: [],
      listed,
      async run(model: string, input: Record<string, unknown>) {
        if (model === VECTOR_MODEL) return { data: [vector()] };
        const { entries } = JSON.parse(
          (input as { messages: { content: string }[] }).messages[1]!.content,
        ) as { entries: { key: string }[] };
        listed.push(...entries.map((e) => e.key));
        return { response: entries[at]?.key };
      },
    };
  };

  it("gives the web what the model picked, from the topic asked for", async () => {
    await setup();
    const ai = picks(1);
    await give(ai);
    const entries = await reference();
    const topic = entries[0]!.topic;
    const answered = await workshop().askRules(admin, "zzzzqx", topic);
    const second = entries.find((e) => modelKey(e) === ai.listed[1])!;
    expect(answered).toEqual({ keys: [ruleKey(second)] });
    expect(ai.listed.length).toBeGreaterThan(1);
    expect(
      ai.listed.map((key) => entries.find((e) => modelKey(e) === key)?.topic),
    ).toEqual(ai.listed.map(() => topic));
  });

  it("says a failed search failed, on the web and in Discord", async () => {
    await setup();
    await give(undefined as unknown as AiFake);
    expect(await workshop().askRules(admin, "zzzzqx")).toEqual({
      failed: "Couldn’t search the rules",
    });
    await workshop().handle(command("qqzzxj"));
    const card = await delivered();
    expect(card).toContain("Couldn’t do that");
    expect(card).not.toContain("No rules found");
  });

  it("asks nothing for a review server", async () => {
    await setup();
    const ai = fake();
    await give(ai);
    await runInDurableObject(workshop(), (instance) => {
      Object.defineProperty(instance, "review", {
        configurable: true,
        get: () => true,
      });
    });
    expect(await workshop().askRules(admin, "zzzzqx")).toEqual({ keys: [] });
    expect(ai.calls).toEqual([]);
    await runInDurableObject(workshop(), (instance) => {
      delete (instance as unknown as { review?: boolean }).review;
    });
  });

  it("stops deferring at a person's 20th search in an hour", async () => {
    await setup();
    await give(fake());
    for (let n = 0; n < 20; n++)
      expect(await workshop().handle(command(`zzzzqx ${n}`))).toMatchObject({
        type: 5,
      });
    const past = await workshop().handle(command("zzzzqx again"));
    expect(past).toMatchObject({ type: 4 });
    expect(JSON.stringify(past)).toContain("enough questions for now");
    expect(JSON.stringify(past)).not.toContain("No rules found");
    expect(await workshop().askRules(admin, "zzzzqx")).toEqual({
      limited: "That’s enough questions for now. Try again later.",
    });
  });

  it("does not count a failed search against the person", async () => {
    await setup();
    await give(undefined as unknown as AiFake);
    for (let n = 0; n < 21; n++)
      expect(await workshop().askRules(admin, "zzzzqx")).toEqual({
        failed: "Couldn’t search the rules",
      });
    await workshop().handle(command("qqzzxj"));
    await delivered();
    await runInDurableObject(workshop(), (_, state) => {
      const taken = state.storage.kv.get<{ by?: string }[]>("rule-searches");
      expect(taken).toHaveLength(22);
      expect(taken?.filter(({ by }) => by)).toEqual([]);
    });
  });

  it("counts a failed call in the server's 500, so a failing service is not asked without end", async () => {
    await setup();
    let calls = 0;
    await give({
      calls: [],
      run: () => {
        calls++;
        return Promise.reject(new Error("no service"));
      },
    });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put(
        "rule-searches",
        Array(498).fill({ at: Date.now() }),
      ),
    );
    const failed = { failed: "Couldn’t search the rules" };
    expect(await workshop().askRules(admin, "zzzzqx")).toEqual(failed);
    expect(await workshop().askRules(admin, "qqzzxj")).toEqual(failed);
    const sent = calls;
    expect(sent).toBeGreaterThan(0);
    expect(await workshop().askRules(admin, "zzzzqx")).toMatchObject({
      limited: expect.any(String),
    });
    expect(await workshop().handle(command("zzzzqx"))).toMatchObject({
      type: 4,
    });
    expect(calls).toBe(sent);
  });

  it("keeps an answer that arrives while Discord holds, and asks it once", async () => {
    await setup();
    expectLogs("discord_delivery_retry");
    const ai = fake("none");
    await give(ai);
    await workshop().handle(command("zzzzqx"));
    await workshop().handle(command("qqzzxj"));
    // The first card is refused for everyone, so the second is left unsent.
    outbound.mockImplementation(async () =>
      Response.json({ retry_after: 60, global: true }, { status: 429 }),
    );
    const alarm = async () => {
      await runInDurableObject(workshop(), (_, state) => {
        state.storage.sql.exec("UPDATE replies SET next_attempt = 0");
      });
      await runDurableObjectAlarm(workshop());
    };
    await alarm();
    const asked = ai.calls.length;
    await runInDurableObject(workshop(), (_, state) => {
      const rows = state.storage.sql
        .exec<{ response: string }>("SELECT response FROM replies")
        .toArray();
      expect(rows.map((r) => r.response).join()).not.toContain("ruleSearch");
      state.storage.kv.delete("discord-hold");
    });
    outbound.mockClear();
    outbound.mockImplementation(async () => Response.json({ id: "1" }));
    await alarm();
    const sent = outbound.mock.calls.filter(([url]) =>
      String(url).endsWith("/messages/@original"),
    );
    expect(sent).toHaveLength(2);
    expect(String(sent[1]?.[1]?.body)).toContain("No rules found");
    expect(ai.calls).toHaveLength(asked);
  });

  it("searches for those waiting together at the same time", async () => {
    // Were they one after the other, the first would run out its time.
    vi.useRealTimers();
    await setup();
    const waiting: (() => void)[] = [];
    await give({
      calls: [],
      run(model) {
        if (model !== VECTOR_MODEL)
          return Promise.resolve({ response: "none" });
        return new Promise((done) => {
          waiting.push(() => done({ data: [vector()] }));
          if (waiting.length === 2) for (const send of waiting) send();
        });
      },
    });
    await workshop().handle(command("zzzzqx"));
    await workshop().handle(command("qqzzxj"));
    const spy = vi.spyOn(console, "log");
    await delivered();
    const ways = spy.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.includes("rule_search"))
      .map((line) => JSON.parse(line).way);
    expect(ways).toEqual(["pick", "pick"]);
  });
});

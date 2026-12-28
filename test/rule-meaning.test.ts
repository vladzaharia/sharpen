import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { teamModule } from "../src/team/module";
import khl from "../src/team/rules/books/khl/2026-09-15-r2.json" with {
  type: "json",
};
import usah from "../src/team/rules/books/usah/2025-29-r2.json" with {
  type: "json",
};
import stock from "../src/team/rules/books/vectors.json" with { type: "json" };
import {
  findByMeaning,
  PICK_MODEL,
  pickedOf,
  pickWording,
  rankByMeaning,
  takeSearch,
} from "../src/team/rules/meaning";
import { ruleHash, VECTOR_MODEL } from "../src/team/rules/meaning-text";
import used from "./fixtures/rule-search.json" with { type: "json" };
import { admin, guildId, interaction, workshop } from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const bytes = (base64: string) =>
  new Int8Array(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer);
const rule = (key: string, title: string, body: string) => ({
  key,
  topic: "conduct" as const,
  title,
  body,
  group: "league" as const,
  provider: "khl",
});
/** Words no stock book holds, so their vectors are the team's own. */
const assets = {
  fetch: async () => Response.json(stock),
};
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
const inSql = <T>(work: (sql: SqlStorage) => Promise<T>) =>
  runInDurableObject(workshop(), (_, state) => work(state.storage.sql));
const table = (sql: SqlStorage) =>
  sql.exec(
    "CREATE TABLE IF NOT EXISTS rule_vectors (hash TEXT PRIMARY KEY, vector BLOB NOT NULL)",
  );
const kept = (sql: SqlStorage) =>
  sql.exec("SELECT hash FROM rule_vectors").toArray().length;

describe("search by meaning", () => {
  it("ranks the first 20 as the tested program did", async () => {
    const view = (book: typeof khl | typeof usah, group: "league" | "usah") =>
      book.entries.map((e) => ({
        key: e.key,
        topic: e.topic as "conduct",
        title: e.title,
        body: e.summary,
        group,
        provider: group === "league" ? "khl" : undefined,
      }));
    const entries = [...view(khl, "league"), ...view(usah, "usah")];
    const vectors = await Promise.all(
      entries.map(async (e) =>
        bytes((stock as Record<string, string>)[await ruleHash(e)] as string),
      ),
    );
    for (const one of used) {
      const first = rankByMeaning(entries, one.q, vectors, [
        ...bytes(one.vector),
      ])
        .slice(0, 20)
        .map((e) => `${e.group === "usah" ? "usah" : "khl"}:${e.key}`);
      expect(first, one.q).toEqual(one.first);
    }
    expect(used).toHaveLength(30);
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
    const found = await inSql((sql) => {
      table(sql);
      return findByMeaning({
        ai,
        assets,
        sql,
        entries: own,
        words: `beer box ${"x".repeat(200)}`,
      });
    });
    const question = `beer box ${"x".repeat(91)}`;
    expect(found.map((e) => e.key)).toEqual(["coolers"]);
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
      ],
    });
    const listed = JSON.parse(
      (ai.calls[2]!.input as { messages: { content: string }[] }).messages[1]!
        .content,
    ) as { entries: { key: string }[] };
    expect(ai.calls[2]).toEqual({
      model: PICK_MODEL,
      input: {
        messages: [
          { role: "system", content: pickWording("khl") },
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

  it("answers with the ranking when the pick is late, nothing when the vector is or the service is gone", async () => {
    // The budget is a timer: the suite's fake clock would never ring it.
    vi.useRealTimers();
    const ask = (ai: ReturnType<typeof fake> | undefined) =>
      inSql((sql) =>
        findByMeaning({
          ai,
          assets,
          sql,
          entries: own,
          words: "beer",
          budget: 200,
        }),
      );
    expect(await ask(fake("none", "pick"))).toHaveLength(2);
    expect(await ask(fake("none", "vector"))).toEqual([]);
    expect(await ask(undefined)).toEqual([]);
    expect(
      await ask({
        calls: [],
        run: () => Promise.reject(new Error("no service")),
      }),
    ).toEqual([]);
  });

  it("keeps a team's vectors, redoes an edited rule and drops a removed one", async () => {
    await inSql(async (sql) => {
      table(sql);
      const ai = fake();
      const ask = (entries: typeof own) =>
        findByMeaning({ ai, assets, sql, entries, words: "beer" });
      const embedded = () =>
        ai.calls.filter(
          (c) =>
            c.model === VECTOR_MODEL &&
            (c.input.text as string[])[0] !== "beer",
        ).length;
      await Promise.all([ask(own), ask(own)]);
      expect(kept(sql)).toBe(2);
      const before = embedded();
      await ask(own);
      expect(embedded()).toBe(before);
      await ask([
        own[0] as (typeof own)[number],
        rule("coolers", "Coolers", "Cans."),
      ]);
      expect(embedded()).toBe(before + 1);
      expect(kept(sql)).toBe(2);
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
});

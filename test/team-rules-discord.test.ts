import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { teamModule } from "../src/team/module";
import {
  admin,
  guildId,
  interaction,
  teamsOff,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

// The real team module in both modes; broken mode's stub steps aside for this file.
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const text = (response: unknown) => JSON.stringify(response);
const search = (value: string, type = 2) =>
  interaction({
    type,
    data: {
      name: "rules",
      options: [{ name: "search", type: 3, value, focused: type === 4 }],
    },
  });
const choose = (customId: string, key: string) =>
  interaction({
    type: 3,
    message: { id: "100000000000000050", flags: 64 },
    data: { custom_id: customId, values: key ? [key] : undefined },
  });
// The words alone: the search by meaning has its own file.
const setup = async () => {
  await runInDurableObject(workshop(), (instance) => {
    const object = instance as unknown as { env: Env };
    object.env = { ...object.env, AI: undefined as unknown as Env["AI"] };
  });
  return workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "module-state",
    module: "team",
    on: true,
  });
};
/** Gives the search a model that finds nothing, asks, and returns the card the alarm sends. */
const fitless = async (words: string) => {
  await runInDurableObject(workshop(), (instance) => {
    const object = instance as unknown as { env: Env };
    object.env = {
      ...object.env,
      AI: {
        run: async (_: string, input: { text?: string[] }) =>
          input.text
            ? { data: input.text.map(() => Array(1024).fill(1)) }
            : { response: "none" },
      } as unknown as Env["AI"],
    };
  });
  expect(await workshop().handle(search(words))).toMatchObject({ type: 5 });
  outbound.mockImplementation(async () => Response.json({ id: "1" }));
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.sql.exec("UPDATE replies SET next_attempt = 0");
  });
  await runDurableObjectAlarm(workshop());
  const patch = outbound.mock.calls.find(([url]) =>
    String(url).endsWith("/messages/@original"),
  );
  return JSON.parse(String(patch?.[1]?.body)) as Card;
};
type Card = { components: { components: unknown[] }[]; flags: number };
const flat = (value: unknown): Record<string, unknown>[] => {
  const found: Record<string, unknown>[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node && typeof node === "object") {
      found.push(node as Record<string, unknown>);
      Object.values(node).forEach(walk);
    }
  };
  walk(value);
  return found;
};

type Menu = { custom_id: string; options: { value: string; label: string }[] };
function menu(response: unknown, placeholder: string) {
  const node = flat(response).find((n) => n.placeholder === placeholder);
  expect(node).toBeDefined();
  return node as Menu;
}
const buttonId = (response: unknown, label: string) => {
  const id = flat(response).find((n) => n.label === label)?.custom_id;
  expect(typeof id).toBe("string");
  return String(id);
};
const press = (id: string, value = "") => workshop().handle(choose(id, value));
const pick = (m: Menu, label: string) => {
  const opt = m.options.find((o) => o.label === label);
  expect(opt).toBeDefined();
  return press(m.custom_id, opt?.value);
};
const nationalFixture = async () => {
  await workshop().handle(search(""));
  return runInDurableObject(workshop(), async (_, state) => {
    const sql = state.storage.sql;
    const {
      id,
      source_url: url,
      page_offset: offset,
    } = sql
      .exec<{ id: string; source_url: string; page_offset: number }>(
        "SELECT id, source_url, page_offset FROM rule_sets WHERE authority='usah' AND state='published'",
      )
      .one();
    const insert = (
      key: string,
      topic: string,
      title: string,
      body: string,
      citation: string,
      seq: number,
    ) =>
      sql.exec(
        "INSERT OR REPLACE INTO rule_entries (rule_set_id, key, topic, title, body, citation, page, sort) VALUES (?,?,?,?,?,?,83,?)",
        id,
        key,
        topic,
        title,
        body,
        citation,
        seq,
      );
    insert(
      "appeals",
      "appeals",
      "Appeals",
      "National publication fixture",
      "999, p.83",
      2,
    );
    for (let n = 1; n <= 29; n++)
      insert(
        `fixture-${n}`,
        "conduct",
        `Fixture ${n}`,
        "Bench review procedure established under section twenty eight",
        "999, p.83",
        n - 100,
      );
    return { id, url, offset };
  });
};

describe("/rules", () => {
  it("is quiet while teams are off", async () => {
    await teamsOff();
    expect(text(await workshop().handle(search("appeal")))).toContain(
      "Teams are off",
    );
    expect(await workshop().handle(search("appeal", 4))).toEqual({
      type: 8,
      data: { choices: [] },
    });
  });

  it("autocompletes titles, at most 25, best matches first", async () => {
    await setup();
    const some = (await workshop().handle(
      search("three pen", 4),
    )) as unknown as {
      type: number;
      data: { choices: { name: string; value: string }[] };
    };
    expect(some.type).toBe(8);
    expect(some.data.choices.map((c) => c.name)).toContain(
      "Three penalties in a game",
    );
    expect(some.data.choices[0]?.name).toMatch(/^Three penalties/);
    const all = (await workshop().handle(
      search("", 4),
    )) as unknown as typeof some;
    expect(all.data.choices).toHaveLength(25);
    const none = (await workshop().handle(
      search("zzzzqx", 4),
    )) as unknown as typeof some;
    expect(none.data.choices).toEqual([]);
  });

  it("opens the printed paragraph and offers the same rule in autocomplete", async () => {
    await setup();
    const query = "USA Hockey rule 205(c)";
    const reply = await workshop().handle(search(query));
    expect(text(reply)).toContain("### Visiting the bench during a stoppage");
    expect(text(reply)).toContain("Casebook.pdf#page=53");
    const suggestions = await workshop().handle(search(query, 4));
    expect(suggestions).toMatchObject({
      data: { choices: [{ name: "Visiting the bench during a stoppage" }] },
    });
  });

  it("answers a title with a private card: source link and a way to the full list", async () => {
    await setup();
    const reply = (await workshop().handle(
      search("Three penalties in a game"),
    )) as unknown as { type: number; data: Card };
    expect(reply.type).toBe(4);
    expect(reply.data.flags & 64).toBe(64);
    const json = text(reply);
    expect(json).toContain("### Three penalties in a game");
    expect(json).toContain("KHL rules p.13");
    expect(json).toContain("National rule");
    expect(json).toContain("Casebook.pdf#page=117");
    expect(json).toContain(
      "KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=13",
    );
    const nodes = flat(reply);

    const link = nodes.find((n) => n.label === "League’s own page");
    expect(link?.style).toBe(5);
    expect(String(link?.url)).toBe(
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf",
    );
  });

  it("says no bare League decides, and shows the rule's topic as chosen", async () => {
    await setup();
    const answer = await workshop().handle(
      search("Repeated three-penalty games"),
    );
    expect(text(answer)).not.toContain("League decides");
    expect(JSON.stringify(answer)).toContain(
      '"value":"suspensions","default":true',
    );
  });

  it("More… edits the message in place with the chosen rule", async () => {
    await setup();
    const first = (await workshop().handle(search("penalty"))) as unknown as {
      data: Card;
    };
    const select = flat(first).find((n) => n.placeholder === "More…") as {
      custom_id: string;
      options: { value: string; label: string }[];
    };
    expect(select.custom_id).toMatch(/^tm:rules:[0-9a-z-]+:more:penalty$/);
    const pick = select.options[0];
    const next = (await workshop().handle(
      choose(select.custom_id, pick?.value ?? ""),
    )) as unknown as { type: number; data: Card };
    expect(next.type).toBe(7);
    expect(text(next)).toContain(`### ${pick?.label}`);
    // The card it replaced is one of the choices now.
    const again = flat(next).find((n) => n.placeholder === "More…") as {
      options: { value: string }[];
    };
    const firstTitle = String(flat(first).find((n) => n.type === 10)?.content)
      .split("\n")[0]
      ?.slice(4);
    expect(again.options).toContainEqual(
      expect.objectContaining({ label: firstTitle }),
    );
    expect(again.options.map((o) => o.value)).not.toContain(pick?.value);
  });

  it("says no rule has the word, with another try", async () => {
    await setup();
    const reply = await fitless("zzzzqx");
    expect(text(reply)).toContain("No rules found");
    expect(flat(reply).some((n) => n.type === 3)).toBe(false);
    const asked = await press(buttonId(reply, "Search again"));
    expect(asked).toMatchObject({ type: 9 });
    const found = await workshop().handle(
      interaction({
        type: 5,
        data: {
          custom_id: "tm:rules:-:found",
          components: [
            {
              type: 18,
              component: { type: 4, custom_id: "words", value: "appeals" },
            },
          ],
        },
      }),
    );
    expect(found).toMatchObject({ type: 7 });
    expect(text(found)).toContain("### Appeals");
  });

  it("offers the rules closest to a word of a search nothing answers", async () => {
    await setup();
    const reply = await fitless("zzzzqx penalties");
    expect(text(reply)).toContain("Two are close");
    const near = menu(reply, "Read one of them");
    expect(near.options).toHaveLength(2);
    const card = await press(near.custom_id, near.options[0]?.value);
    expect(text(card)).toContain(`### ${near.options[0]?.label}`);
  });

  it("is open to everyone, not only captains", async () => {
    await setup();
    expect(userId).not.toBe("");
    const reply = await workshop().handle(search("appeals"));
    expect(text(reply)).toContain("### Appeals");
  });

  it("refuses a More… for a rule no longer listed", async () => {
    await setup();
    const reply = await workshop().handle(
      choose("tm:rules:appeals:more:-", "gone"),
    );
    const nodes = flat(reply);
    expect((reply as unknown as { type: number }).type).toBe(7);
    expect(text(reply)).toContain("This rule is no longer listed");
    expect(nodes.some((n) => n.placeholder === "Choose topic")).toBe(true);
    expect(text(reply)).not.toContain("profile:");
  });

  it("gives no dead link when no rule set is published", async () => {
    await setup();
    await workshop().handle(search("appeals"));
    await runInDurableObject(workshop(), async (_, state) => {
      state.storage.sql.exec("UPDATE rule_sets SET state = 'retired'");
    });
    const reply = await workshop().handle(search("zzzzqx"));
    const nodes = flat(reply);
    expect(text(reply)).toContain("### No rules found");
    expect(nodes.some((n) => n.label === "League’s own page")).toBe(false);
    expect(nodes.some((n) => n.label === "Search on the web")).toBe(true);
  });

  it("keeps a long source inside a select option's 100 characters", async () => {
    await setup();
    await workshop().handle(search("bench"));
    await runInDurableObject(workshop(), async (_, state) => {
      state.storage.sql.exec(
        "UPDATE rule_entries SET citation = ?",
        `201(a) ${"x".repeat(120)}`,
      );
    });
    const reply = await workshop().handle(search("bench"));
    const options = flat(reply).filter(
      (n) => typeof n.description === "string",
    );
    expect(options.length).toBeGreaterThan(0);
    for (const option of options)
      expect(String(option.description).length).toBeLessThanOrEqual(100);
  });

  it("browses books and topics and returns to the same rule page", async () => {
    await setup();
    const national = await nationalFixture();
    const start = await workshop().handle(
      interaction({ data: { name: "rules" } }),
    );
    expect(start).toMatchObject({ type: 4 });
    expect((start as unknown as { data: Card }).data.flags & 64).toBe(64);
    const bookMenu = menu(start, "Choose topic");
    expect(bookMenu.options.map((o) => o.label)).toContain("USA Hockey rules");
    const topic = await pick(bookMenu, "USA Hockey rules");
    expect(text(topic)).toContain("### USA Hockey rules");
    const first = await pick(menu(topic, "Choose topic"), "Conduct");
    const before = menu(first, "Choose rule");
    expect(before.options).toHaveLength(25);
    const second = await press(buttonId(first, "Next page"));
    const after = menu(second, "Choose rule");
    expect(after.options[0]?.label).toBe("Fixture 26");
    const selected = await pick(after, "Fixture 26");
    expect(selected).toMatchObject({ type: 7 });
    expect(text(selected)).toContain(
      `${national.url}#page=${83 + national.offset}`,
    );
    expect(flat(selected).find((n) => n.label === "USA Hockey page")?.url).toBe(
      national.url,
    );
    const back = await pick(menu(selected, "Conduct"), "Conduct");
    expect(menu(back, "Choose rule").options).toEqual(after.options);
    expect(
      menu(await press(buttonId(back, "Previous page")), "Choose rule").options,
    ).toEqual(before.options);
  });

  it("retains search ranking beyond 25, including a long query, when selecting and returning", async () => {
    await setup();
    await nationalFixture();
    const query =
      "bench review procedure established under section twenty eight";
    const start = await workshop().handle(search(query));
    expect(text(start)).toContain("### Fixture 1");
    async function follow(reply: unknown, id: string, value = "") {
      const i = choose(id, value);
      const { data } = reply as { data: Card };
      i.message = {
        id: "100000000000000050",
        flags: 64,
        components: data.components as never,
      };
      return workshop().handle(i);
    }
    const first = await follow(start, buttonId(start, "Search results"));
    expect(menu(first, "Choose rule").options).toHaveLength(25);
    const second = await follow(first, buttonId(first, "Next page"));
    const m = menu(second, "Choose rule");
    expect(m.options.map((o) => o.label)).toEqual([
      "Fixture 26",
      "Fixture 27",
      "Fixture 28",
      "Fixture 29",
    ]);
    const card = await follow(second, m.custom_id, m.options[3]?.value);
    expect(text(card)).toContain("### Fixture 29");
    expect(
      menu(await follow(card, buttonId(card, "Search results")), "Choose rule")
        .options,
    ).toEqual(m.options);
  });

  it("distinguishes identical keys and titles across books while accepting issued legacy selects", async () => {
    await setup();
    const national = await nationalFixture();
    const completion = (await workshop().handle(
      search("Appeals", 4),
    )) as unknown as { data: { choices: { name: string; value: string }[] } };
    const choices = completion.data.choices.filter((c) =>
      c.name.startsWith("Appeals,"),
    );
    expect(choices).toHaveLength(2);
    const nationalChoice = choices.find((c) => c.name.includes("USAH"));
    expect(
      text(await workshop().handle(search(nationalChoice?.value ?? ""))),
    ).toContain("National publication fixture");
    const local = await workshop().handle(search("Appeals"));
    const m = menu(local, "More…");
    const other = m.options.find((o) => o.value === `${national.id}/appeals`);
    const card = await press(m.custom_id, other?.value);
    expect(flat(card).find((n) => n.label === "USA Hockey page")?.url).toBe(
      national.url,
    );
    expect(
      text(await press("tm:rules:appeal-pending:more:appeal", "appeals")),
    ).toContain("KHL rules");
    const legacy = choose("tm:rules:appeal-pending:more:appeal", "appeals");
    legacy.message = {
      id: "100000000000000050",
      flags: 64,
      components: [
        {
          type: 17,
          components: [
            {
              type: 1,
              components: [
                {
                  type: 3,
                  custom_id: legacy.data?.custom_id,
                  options: [
                    {
                      label: "Appeals",
                      value: "appeals",
                      description: "USAH 999",
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(text(await workshop().handle(legacy))).toContain(
      "National publication fixture",
    );
    const nationalCount = await workshop().handle(
      search(`${national.id}/penalties-in-one-game`),
    );
    expect(text(nationalCount)).toContain(
      "Local variation, [Three penalties in a game]",
    );
  });

  it("keeps rule navigation from an appeal DM in that server and message", async () => {
    await setup();
    await nationalFixture();
    outbound.mockImplementation(async () => Response.json({ roles: [] }));
    const dm = (id: string, value = "") => {
      const { guild_id: _g, member: _m, ...rest } = choose(id, value);
      return workshop().handleDm({
        ...rest,
        user: { id: userId, username: "Skater" },
      });
    };
    const initial = await dm(`tm:dm:${guildId}:s1:appeals`);
    const m = menu(initial, "More…");
    expect(m.custom_id).toContain(`tm:dm:${guildId}:`);
    const next = await dm(m.custom_id, m.options[0]?.value);
    expect(next).toMatchObject({ type: 7 });
    const card = flat(next).find((n) =>
      String(n.custom_id).includes(":rule-topic"),
    ) as unknown as Menu;
    expect(card.custom_id).toContain(`tm:dm:${guildId}:`);
    const other = card.options.find((o) => o.label === "USA Hockey rules");
    const topics = await dm(card.custom_id, other?.value);
    const t = menu(topics, "Choose topic");
    const result = await dm(t.custom_id, "conduct");
    const page = await dm(buttonId(result, "Next page"));
    const rules = menu(page, "Choose rule");
    expect(text(await dm(rules.custom_id, rules.options[0]?.value))).toContain(
      "### Fixture 26",
    );
  });
});

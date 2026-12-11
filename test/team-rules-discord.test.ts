import { runInDurableObject } from "cloudflare:test";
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
    data: { custom_id: customId, values: [key] },
  });
const setup = () =>
  workshop().mutate(admin, guildId, {
    requestId: crypto.randomUUID(),
    action: "module-state",
    module: "team",
    on: true,
  });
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

  it("answers a title with a private card: source link and a way to the full list", async () => {
    await setup();
    const reply = (await workshop().handle(
      search("Three penalties in a game"),
    )) as unknown as { type: number; data: Card };
    expect(reply.type).toBe(4);
    expect(reply.data.flags & 64).toBe(64);
    const json = text(reply);
    expect(json).toContain("## Three penalties in a game");
    expect(json).toContain("KHL rules p.13");
    expect(json).toContain("replaces USAH 401(b)");
    expect(json).toContain(
      "KrakenLeagueGuidelinesandRules_v5.7.2026.pdf#page=13",
    );
    const nodes = flat(reply);
    expect(nodes.some((n) => n.type === 3)).toBe(false);
    const link = nodes.find((n) => n.label === "All rules");
    expect(link?.style).toBe(5);
    expect(String(link?.url)).toBe(
      "https://krakenhockeyleague.com/uploads/9941/files/KrakenLeagueGuidelinesandRules_v5.7.2026.pdf",
    );
  });

  it("puts League decides before the source when the entry is flagged, and not otherwise", async () => {
    await setup();
    const flagged = text(
      await workshop().handle(search("Repeated three-penalty games")),
    );
    expect(flagged).toContain("League decides");
    expect(flagged.indexOf("League decides")).toBeLessThan(
      flagged.indexOf("KHL rules p.14"),
    );
    expect(text(await workshop().handle(search("Majors")))).not.toContain(
      "League decides",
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
    expect(text(next)).toContain(`## ${pick?.label}`);
    // The card it replaced is one of the choices now.
    const again = flat(next).find((n) => n.placeholder === "More…") as {
      options: { value: string }[];
    };
    expect(again.options.map((o) => o.value)).toContain(
      select.custom_id.split(":")[2],
    );
    expect(again.options.map((o) => o.value)).not.toContain(pick?.value);
  });

  it("says no rules were found, with a way to the full list", async () => {
    await setup();
    const reply = (await workshop().handle(search("zzzzqx"))) as unknown as {
      type: number;
      data: Card;
    };
    expect(reply.type).toBe(4);
    expect(text(reply)).toContain("## No rules found");
    expect(
      flat(reply).some((n) => n.label === "All rules" && n.style === 5),
    ).toBe(true);
    expect(flat(reply).some((n) => n.type === 3)).toBe(false);
  });

  it("is open to everyone, not only captains", async () => {
    await setup();
    expect(userId).not.toBe("");
    const reply = await workshop().handle(search("appeals"));
    expect(text(reply)).toContain("## Appeals");
  });

  it("refuses a More… for a rule no longer listed", async () => {
    await setup();
    const reply = await workshop().handle(
      choose("tm:rules:appeals:more:-", "gone"),
    );
    const nodes = flat(reply);
    expect((reply as unknown as { type: number }).type).toBe(7);
    expect(text(reply)).toContain("This rule is no longer listed");
    expect(nodes.some((n) => n.label === "All rules" && n.style === 5)).toBe(
      true,
    );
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
    expect(text(reply)).toContain("## No rules found");
    expect(nodes.some((n) => n.label === "All rules")).toBe(false);
    expect(nodes.some((n) => n.label === "Open Sharpen")).toBe(true);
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
});

import { runDurableObjectAlarm } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { commands } from "../src/commands";
import { COMPONENTS_V2 } from "../src/discord-layout";
import { requestsMessage } from "../src/discord-requests";
import type { Message } from "../src/protocol";
import {
  admin,
  due,
  interaction,
  nextId,
  registeredHandle,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

const entrypoints = commands.flatMap((command) => {
  const subcommands = command.options?.filter((o) => o.type === 1) ?? [];
  return subcommands.length
    ? subcommands.map((s) => ({ command: command.name, sub: s.name }))
    : [{ command: command.name, sub: "" }];
});
const forms = new Set([
  "sharpen",
  "hollow-request",
  "hollows request",
  "hollows log",
  "hollows configure",
]);
function expectRich(message: Message) {
  expect((message.flags ?? 0) & COMPONENTS_V2).toBe(COMPONENTS_V2);
  expect(message.content).toBeUndefined();
  expect(message.embeds).toBeUndefined();
  expect(message.components?.[0]?.type).toBe(17);
  expect(message.allowed_mentions.parse).toEqual([]);
  expect(
    JSON.stringify(message).match(/"custom_id":"profile:activity"/g),
  ).toHaveLength(1);
  for (const container of message.components ?? []) {
    if (container.type !== 17) continue;
    let external = false;
    for (const row of container.components) {
      if (row.type !== 1) continue;
      expect(row.components.length).toBeLessThanOrEqual(5);
      for (const button of row.components) {
        if (button.type !== 2 || !("label" in button)) continue;
        expect(button.emoji).toBeDefined();
        const isExternal =
          button.style === 5 ||
          ("custom_id" in button && button.custom_id === "profile:activity");
        if (isExternal) external = true;
        else
          expect(
            external,
            "External links must occupy the final separate row",
          ).toBe(false);
      }
    }
  }
}

describe("every registered Discord command", () => {
  it.each(entrypoints)(
    "/$command $sub provides a native form or rich message",
    async ({ command, sub }) => {
      const input = interaction({
        app_permissions: String(1n << 51n),
        data: { name: command, options: sub ? [{ name: sub, type: 1 }] : [] },
      });
      if (input.member) input.member.permissions = "32";
      const result = (await registeredHandle(input)) as unknown as {
        type: number;
        data?: Message & { components: unknown[] };
      };
      if (
        command === "register" ||
        forms.has(`${command}${sub ? ` ${sub}` : ""}`)
      ) {
        expect(result.type).toBe(9);
        expect(result.data?.components.length).toBeLessThanOrEqual(5);
        return;
      }
      if (command === "sharpen-setup") {
        expect(result.type).toBe(5);
        outbound.mockImplementation(async (_url, options) =>
          options?.method === "PUT"
            ? new Response(null, { status: 204 })
            : Response.json({ id: nextId() }),
        );
        await due();
        await runDurableObjectAlarm(workshop());
        const payload = JSON.parse(String(outbound.mock.calls[0]?.[1]?.body));
        expect(payload.flags).toBe(COMPONENTS_V2);
        expect(payload.components[0].type).toBe(17);
        return;
      }
      expect(result.type).toBe(4);
      expectRich(result.data as Message);
      expect((result.data?.flags ?? 0) & 64).toBe(64);
    },
  );
});

describe("rich empty states, errors, and request controls", () => {
  it.each([
    "hollows:manage",
    "hollows:configure",
    "hollows:requests",
    "teams:list",
    "sharpen:stats:overview",
  ])("keeps %s available through operator buttons", async (custom_id) => {
    const result = (await registeredHandle(
      interaction({
        type: 3,
        member: { user: { id: userId }, roles: [], permissions: "32" },
        data: { custom_id },
      }),
    )) as unknown as { type: number; data: Message };
    if (custom_id === "hollows:configure") expect(result.type).toBe(9);
    else {
      expect(result.type).toBe(4);
      expectRich(result.data);
    }
  });
  it("uses private cards with recovery actions for unavailable controls and denied commands", async () => {
    for (const input of [
      interaction({ type: 3, data: { custom_id: "obsolete" } }),
      interaction({ data: { name: "sharpen-stats" } }),
      interaction({ member: undefined }),
    ]) {
      const result = (await registeredHandle(input)) as unknown as {
        type: number;
        data: Message;
      };
      expect(result.type).toBe(4);
      expectRich(result.data);
      expect((result.data.flags ?? 0) & 64).toBe(64);
    }
    const empty = (await registeredHandle(
      interaction({ type: 3, data: { custom_id: "hollows:mine" } }),
    )) as unknown as { data: Message };
    expectRich(empty.data);
    expect(JSON.stringify(empty)).toContain("Request a Hollow");
  });
  it("lets members browse and withdraw only their own requested hollows", async () => {
    const request = (actor: string) =>
      interaction({
        type: 5,
        member: { user: { id: actor }, permissions: "0", roles: [] },
        data: {
          custom_id: "hollows:request-submit",
          components: [
            {
              type: 18,
              component: {
                type: 3,
                custom_id: "hollow",
                values: ["radius-3_8"],
              },
            },
          ],
        },
      });
    const other = nextId();
    await registeredHandle(request(userId));
    await registeredHandle(request(other));
    const withdraw = interaction({
      type: 3,
      data: { custom_id: "hollows:withdraw:radius-3_8" },
    });
    await registeredHandle(withdraw);
    await registeredHandle(withdraw);
    const snapshot = await workshop().dashboard(admin);
    expect(snapshot.requests).toHaveLength(1);
    expect(snapshot.requests[0]?.user_id).toBe(other);
    const own = await registeredHandle(
      interaction({ type: 3, data: { custom_id: "hollows:mine" } }),
    );
    expect(JSON.stringify(own)).not.toContain(other);
  });
  it("pages the longest escaped request notes without dropping any members", () => {
    const requests = Array.from({ length: 12 }, () => ({
      user_id: nextId(),
      hollow_id: "radius-3_8",
      note: "*".repeat(200),
      created_at: Date.now(),
    }));
    const seen: string[] = [];
    for (let page = 0; page < 3; page++) {
      const message = requestsMessage(requests, true, "radius-3_8", page);
      expectRich(message);
      const json = JSON.stringify(message);
      expect(json).not.toContain("more");
      seen.push(
        ...requests
          .filter((r) => json.includes(`<@${r.user_id}>`))
          .map((r) => r.user_id),
      );
    }
    expect(seen).toEqual(requests.map((r) => r.user_id));
  });
  it("offers Discord's native member picker for statistics", async () => {
    const input = interaction({
      type: 3,
      message: { id: nextId(), flags: COMPONENTS_V2 | 64 },
      data: { custom_id: "sharpen:stats:member", values: [userId] },
    });
    if (input.member) input.member.permissions = "32";
    const result = (await registeredHandle(input)) as unknown as {
      type: number;
      data: Message;
    };
    expect(result.type).toBe(7);
    expectRich(result.data);
    expect(JSON.stringify(result)).toContain('"type":5');
    expect(JSON.stringify(result)).toContain("No recorded sharpenings");
  });
});

import { runDurableObjectAlarm } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { commands } from "../src/commands";
import {
  ACTION_EMOJI,
  actionEmoji,
  COMPONENTS_V2,
  linkedMessage,
  messageRows,
  messageSize,
  richMessage,
} from "../src/discord-layout";
import { requestsMessage } from "../src/discord-requests";
import { componentEmoji, textEmoji } from "../src/emojis";
import { renderSession } from "../src/model";
import type { Message } from "../src/protocol";
import { expectRich } from "./discord-expect";
import {
  admin,
  due,
  interaction,
  nextId,
  registeredHandle,
  userId,
  workshop,
} from "./helpers";
import { allowNoControl, outbound } from "./setup";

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
    expect(JSON.stringify(empty)).toContain("Request a hollow");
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
    expect(JSON.stringify(result)).toContain("No sharpenings yet.");
  });
});

describe("emoji carry meaning", () => {
  it("pins one emoji per action and none for navigation", () => {
    expect(Object.keys(ACTION_EMOJI).sort()).toEqual(
      [
        "hollows:catalog",
        "hollows:mine",
        "hollows:remaining",
        "hollows:replace",
        "hollows:replace-confirm",
        "hollows:request",
        "hollows:requests",
        "hollows:ring",
        "hollows:usage",
        "hollows:withdraw",
        "profile:activity",
        "profile:edit",
        "profile:history",
        "profile:view",
        "sharpen:cancel",
        "sharpen:close",
        "sharpen:confirm-close",
        "sharpen:confirm-hollow",
        "sharpen:equipment",
        "sharpen:finish-cancel",
        "sharpen:finish-confirm",
        "sharpen:manage",
        "sharpen:new",
        "sharpen:reserve",
        "sharpen:stats",
        "sharpen:upcoming",
        "sharpen:view",
        "sp:dropin",
        "sp:dropin-day",
        "sp:dropin-pick",
        "sp:going",
        "sp:going-day",
        "sp:going-pick",
        "teams:list",
        "teams:new",
        "tm:alert",
        "tm:dm",
        "tm:game",
        "tm:me",
        "tm:offer",
        "tm:rules",
      ].sort(),
    );
    expect(
      Object.fromEntries(
        [
          "sharpen:reserve:s",
          "sharpen:new",
          "sharpen:view:s",
          "sharpen:manage:s",
          "sharpen:upcoming",
          "sharpen:cancel:s",
          "sharpen:close:s",
          "sharpen:confirm-close:s",
          "hollows:withdraw:radius-1_2",
          "sharpen:confirm-hollow:p",
          "sharpen:finish-confirm:p",
          "hollows:usage:radius-1_2",
          "hollows:replace:radius-1_2",
          "hollows:replace-confirm:radius-1_2:1",
          "hollows:remaining:radius-1_2",
          "hollows:ring:radius-1_2",
          "hollows:ring:fire-50",
          "hollows:catalog:common",
          "hollows:catalog:fire",
          "hollows:catalog:radius",
          "hollows:request",
          "hollows:mine",
          "hollows:requests",
          "profile:view",
          "profile:edit",
          "profile:history:0",
          "profile:activity",
          "sp:going:2026-12-14:kraken",
          "sp:going-day:2026-12-14:kraken",
          "sp:going-pick:2026-12-14:kraken",
          "sp:dropin:2026-12-14:kraken",
          "sp:dropin-day:2026-12-14:kraken",
          "sp:dropin-pick:2026-12-14:kraken",
          "teams:list",
          "teams:new",
          "sharpen:stats:overview",
          "sharpen:stats:hollows",
          "sharpen:settings:access",
          "sharpen:settings:booking",
          "sharpen:equipment",
          "sharpen:equipment:1",
          "sharpen:change:s",
          "hollows:list",
          "hollows:manage",
          "profile:history:1",
          "hollows:review-page:radius-1_2:1",
        ].map((id) => [id, actionEmoji(id) ?? null]),
      ),
    ).toEqual({
      "sharpen:reserve:s": "reserved",
      "sharpen:new": "calendar",
      "sharpen:view:s": "calendar",
      "sharpen:manage:s": "calendar",
      "sharpen:upcoming": "calendar",
      "sharpen:cancel:s": "cancel",
      "sharpen:close:s": "cancel",
      "sharpen:confirm-close:s": "cancel",
      "hollows:withdraw:radius-1_2": "cancel",
      "sharpen:confirm-hollow:p": "reserved",
      "sharpen:finish-confirm:p": "complete",
      "hollows:usage:radius-1_2": "blade",
      "hollows:replace:radius-1_2": "cycles",
      "hollows:replace-confirm:radius-1_2:1": "cycles",
      "hollows:remaining:radius-1_2": "cycles",
      "hollows:ring:radius-1_2": "radius_ring",
      "hollows:ring:fire-50": "fire_ring",
      "hollows:catalog:common": null,
      "hollows:catalog:fire": "fire_ring",
      "hollows:catalog:radius": "radius_ring",
      "hollows:request": "request",
      "hollows:mine": "request",
      "hollows:requests": "request",
      "profile:view": "activity",
      "profile:edit": "register",
      "profile:history:0": "history",
      "profile:activity": "activity",
      "sp:going:2026-12-14:kraken": "answer_in",
      "sp:going-day:2026-12-14:kraken": null,
      "sp:going-pick:2026-12-14:kraken": null,
      "sp:dropin:2026-12-14:kraken": "answer_in",
      "sp:dropin-day:2026-12-14:kraken": null,
      "sp:dropin-pick:2026-12-14:kraken": null,
      "teams:list": "team",
      "teams:new": "team",
      "sharpen:stats:overview": "stats",
      "sharpen:stats:hollows": null,
      "sharpen:settings:access": null,
      "sharpen:settings:booking": null,
      "sharpen:equipment": "pool",
      "sharpen:equipment:1": null,
      "sharpen:change:s": null,
      "hollows:list": null,
      "hollows:manage": null,
      "profile:history:1": "history",
      "hollows:review-page:radius-1_2:1": null,
    });
  });
  it("never reads an emoji from a title or a label", () => {
    allowNoControl();
    for (const title of [
      "Cancel reservation",
      "Sharpening complete",
      "Hollow requests",
      "Profile settings",
      "Reserve a ring",
      "Team history",
      "Statistics",
      "Warning",
    ]) {
      const text = JSON.stringify(richMessage(title, ["Line"]));
      expect(text).toContain(`"## ${title}\\nLine"`);
    }
    const [row] = messageRows([
      {
        type: 1,
        components: [
          { type: 2, style: 2, label: "Cancel", custom_id: "other:cancel" },
          {
            type: 2,
            style: 2,
            label: "Next",
            custom_id: "profile:history:1",
          },
          {
            type: 2,
            style: 2,
            label: "Complete sharpening",
            custom_id: "other:complete",
            emoji: componentEmoji("complete"),
          },
        ],
      },
    ]);
    for (const button of row?.components ?? [])
      expect("emoji" in button ? button.emoji : undefined).toBeUndefined();
  });
  it("titles a session post with its own name and its status only", () => {
    const config = {
      id: "s",
      guildId: "1",
      channelId: "2",
      creatorId: "3",
      description: "Cancelled ring request",
      startsAt: 2_000_000_000,
      capacity: 2,
      priorityRoleId: null,
      publicAt: null,
    };
    const title = (message: ReturnType<typeof renderSession>) =>
      /"## ([^\\"]*)/.exec(JSON.stringify(message))?.[1];
    expect(title(renderSession(config, [], 1_900_000_000))).toBe(
      "Cancelled ring request",
    );
    expect(
      title(renderSession({ ...config, cancelled: true }, [], 1_900_000_000)),
    ).toBe(`${textEmoji("cancel")} Cancelled ring request`);
  });
});

beforeEach(allowNoControl);

describe("linkedMessage", () => {
  const link = { label: "Arena site", url: "https://example.com/arena" };
  it("passes expectRich, with the heading accessory counted and checked like a link button", () => {
    const message = linkedMessage("Kraken", link, ["one", "two"]);
    expectRich(message);
    expect(JSON.stringify(message)).toContain('"content":"### Kraken"');
    expect(JSON.stringify(message)).toContain(
      '"url":"https://example.com/arena"',
    );
    const going = linkedMessage(
      "Kraken",
      link,
      ["one"],
      [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 3,
              label: "I’m going",
              custom_id: "sp:going:2026-12-14:kraken",
            },
          ],
        },
      ],
    );
    expectRich(going);
    expect(() =>
      expectRich({ ...linkedMessage("Kraken", null, ["one"]) }),
    ).toThrow();
  });
  it("counts a container, a section with text and accessory, two text displays and a one-button row as 7 components", () => {
    const message = linkedMessage(
      "Kraken",
      link,
      ["body"],
      [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 3,
              label: "Go",
              custom_id: "sp:going:2026-12-14:kraken",
            },
          ],
        },
      ],
    );
    expect(messageSize(message)).toEqual({
      text: "### Kraken".length + "body".length,
      components: 7,
    });
  });
  it("pins sp:going to answer_in", () => {
    expect(Object.keys(ACTION_EMOJI)).toContain("sp:going");
    expect(actionEmoji("sp:going:2026-12-14:kraken")).toBe("answer_in");
  });
});

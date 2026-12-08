import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { commands } from "../src/commands";
import { COMPONENTS_V2 } from "../src/discord-layout";
import {
  catalogueMessage,
  privateMessage,
  renderPanel,
  sessionModal,
} from "../src/discord-ui";
import { textEmoji, textHollowEmoji } from "../src/emojis";
import {
  commonHollowIds,
  HOLLOW_CATALOG,
  type HollowStock,
  INITIAL_HOLLOWS,
} from "../src/hollows";
import { DEFAULT_SETTINGS } from "../src/settings";
import {
  action,
  admin,
  creation,
  due,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

const stock: HollowStock[] = HOLLOW_CATALOG.map((h) => ({
  id: h.id,
  enabled: Number(INITIAL_HOLLOWS.includes(h.id)),
  uses: 0,
  ring_uses: 0,
  cycles_used: 0,
  cycle_capacity: 320,
  generation: 1,
  installed_at: 0,
}));

describe("rich Discord interactions", () => {
  it("promotes an available FIRE equivalent into Common when its radius is unavailable, without duplicates", () => {
    expect(commonHollowIds(stock)).toContain("fire-3_8");
    expect(commonHollowIds(stock)).not.toContain("radius-3_8");
    const restored = stock.map((ring) =>
      ring.id === "radius-3_8" ? { ...ring, enabled: 1 } : ring,
    );
    expect(commonHollowIds(restored)).toContain("radius-3_8");
    expect(commonHollowIds(restored)).not.toContain("fire-3_8");
    const noHalfRadius = stock.map((ring) =>
      ring.id === "radius-1_2" ? { ...ring, enabled: 0 } : ring,
    );
    expect(
      commonHollowIds(noHalfRadius).filter((id) => id === "fire-1_2"),
    ).toHaveLength(1);
  });
  it("offers bare slash commands and respects configured form defaults", () => {
    const command = commands.find((c) => c.name === "sharpen");
    expect(
      command?.options?.every((o) => !("required" in o) || !o.required),
    ).toBe(true);
    const modal = sessionModal({
      ...DEFAULT_SETTINGS,
      maxSlots: 3,
      announcementDaysBefore: 11,
    });
    expect(modal.data.components).toHaveLength(5);
    const json = JSON.stringify(modal);
    expect(json).toContain('"value":"11","default":true');
    expect(json).toContain('"label":"3 slots","value":"3","default":true');
  });
  it("keeps the service panel compact and gives every catalogue hollow its own guidance and thumbnail", () => {
    const panel = renderPanel(stock);
    expect(panel.flags).toBe(COMPONENTS_V2);
    expect(privateMessage(panel).data.flags).toBe(COMPONENTS_V2 | 64);
    const container = panel.components?.[0];
    if (container?.type !== 17) throw new Error("Expected container");
    const gallery = container.components.find((c) => c.type === 12);
    expect(gallery).toBeUndefined();
    const text = container.components.find((c) => c.type === 10)?.content;
    expect(text?.split("\n").slice(1)).toEqual([
      `${textEmoji("radius_ring")} ${textEmoji("hollow_1_2")}`,
      `${textEmoji("radius_ring")} ${textEmoji("hollow_5_8")}`,
      `${textEmoji("fire_ring")} ${textEmoji("hollow_3_8")}`,
      `${textEmoji("fire_ring")} ${textEmoji("hollow_1_2")}`,
    ]);
    expect(JSON.stringify(panel)).not.toContain("/terms");
    expect(JSON.stringify(panel)).not.toContain("/privacy");
    const titles: string[] = [];
    for (const category of [
      "common",
      "radius",
      "radius-more",
      "radius-last",
      "fire",
    ] as const) {
      const message = catalogueMessage(stock, category);
      const container = message.components?.[0];
      if (container?.type !== 17) throw new Error("Expected container");
      const sections = container.components.filter((c) => c.type === 9);
      expect(sections.length).toBeLessThanOrEqual(6);
      for (const section of sections) {
        expect(JSON.stringify(section)).toContain("Bite");
        expect(JSON.stringify(section)).toContain("Glide");
        expect(section.accessory.type).toBe(11);
        if (section.accessory.type === 11) {
          expect(section.accessory.media.url).toMatch(
            /^https:\/\/cdn.shopify.com\//,
          );
          const description = section.accessory.description ?? "";
          titles.push(description);
          const hollow = HOLLOW_CATALOG.find((h) => h.label === description);
          expect(section.components[0]?.content).toContain(
            textHollowEmoji(hollow?.id ?? ""),
          );
        }
      }
      // Container + title + sections (including text and accessory) + row + buttons.
      const row = container.components.find((c) => c.type === 1);
      expect(
        3 + sections.length * 3 + (row?.components.length ?? 0),
      ).toBeLessThanOrEqual(40);
    }
    expect(titles.sort()).toEqual(HOLLOW_CATALOG.map((h) => h.label).sort());
  });
  it("opens browsing privately from public posts and pages within the private reply", async () => {
    const button = interaction({
      type: 3,
      message: { id: nextId(), flags: COMPONENTS_V2 },
      data: { custom_id: "hollows:catalog:common" },
    });
    expect(await registeredHandle(button)).toMatchObject({
      type: 4,
      data: { flags: COMPONENTS_V2 | 64 },
    });
    button.id = nextId();
    button.message = { id: nextId(), flags: COMPONENTS_V2 | 64 };
    expect(await registeredHandle(button)).toMatchObject({
      type: 7,
      data: { flags: COMPONENTS_V2 },
    });
  });
  it("rechecks organizer permission when a previously opened form is submitted", async () => {
    expect(
      await registeredHandle(interaction({ data: { name: "sharpen" } })),
    ).toMatchObject({ type: 9 });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "settings",
      settings: { organizerRoleId: nextId() },
    });
    const submit = interaction({
      type: 5,
      data: { custom_id: "sharpen:create" },
    });
    const denied = await registeredHandle(submit);
    expect(denied).toMatchObject({
      type: 4,
      data: { flags: COMPONENTS_V2 | 64 },
    });
    expect(JSON.stringify(denied)).toContain("organizer");
    expect((await workshop().dashboard(admin)).sessions).toHaveLength(0);
  });
  it("delivers illustrated reservations with their private cancellation control and upgrades message edits", async () => {
    const create = creation();
    await registeredHandle(create);
    await registeredHandle(action(create.id, "book"));
    const queued = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql
        .exec<{ response: string }>("SELECT response FROM replies")
        .toArray(),
    );
    const reply = JSON.parse(queued[0]?.response ?? "{}");
    expect(reply.flags).toBe(COMPONENTS_V2);
    expect(reply.components[0].components[0].components[0].content).toContain(
      `${textEmoji("radius_ring")} ${textEmoji("hollow_1_2")}`,
    );
    expect(reply.components[0].components[0].accessory.type).toBe(11);
    expect(reply.components[0].components[1].components[0].custom_id).toBe(
      `sharpen:cancel:${create.id}`,
    );
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await due();
    await runDurableObjectAlarm(workshop());
    const bodies = outbound.mock.calls.map(([, options]) =>
      JSON.parse(String(options?.body)),
    );
    expect(bodies).toHaveLength(2);
    for (const body of bodies)
      expect(body).toMatchObject({
        flags: COMPONENTS_V2,
        content: null,
        embeds: [],
        poll: null,
      });
  });
});

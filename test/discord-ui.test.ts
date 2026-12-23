import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { commands } from "../src/commands";
import { SCHEDULE_REFUSED } from "../src/copy";
import { pick } from "../src/discord/parts";
import { refuse } from "../src/discord/refusals";
import { COMPONENTS_V2 } from "../src/discord-layout";
import { historyMessage } from "../src/discord-profiles";
import { myRequests } from "../src/discord-requests";
import {
  managementMessage,
  privateMessage,
  sessionModal,
} from "../src/discord-ui";
import { textEmoji } from "../src/emojis";
import {
  commonHollowIds,
  HOLLOW_CATALOG,
  type HollowStock,
  INITIAL_HOLLOWS,
} from "../src/hollows";
import type { SessionConfig } from "../src/model";
import type { PictureSpec } from "../src/pictures/spec";
import type { Interaction, Message } from "../src/protocol";
import { DEFAULT_SETTINGS } from "../src/settings";
import { renderSession } from "../src/sharpening/discord-session";
import {
  catalogueMessage,
  renderPanel,
  slotCard,
} from "../src/sharpening/discord-slot";
import {
  action,
  admin,
  channelId,
  creation,
  due,
  failure,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  reservations,
  sentJson,
  userId,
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

const PLACE = { zone: "America/Los_Angeles" };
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
      (command && "options" in command ? command.options : undefined)?.every(
        (o) => !("required" in o) || !o.required,
      ),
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
    const said = JSON.stringify(panel);
    for (const words of [
      "4 hollows to pick from",
      "In the middle",
      "More glide",
      "FIRE",
      "hollows:browse",
      "sharpen:upcoming",
    ])
      expect(said).toContain(words);
    expect(JSON.stringify(panel)).not.toContain("/terms");
    expect(JSON.stringify(panel)).not.toContain("/privacy");
    const sizes: string[] = [];
    for (const category of [
      "common",
      "radius",
      "radius-more",
      "radius-last",
      "fire",
    ] as const) {
      const message = catalogueMessage(stock, category);
      const lines = (message.components ?? []).flatMap((part) =>
        part.type === 10
          ? part.content.split("\n").filter((line) => line.includes("**"))
          : [],
      );
      expect(lines.length).toBeLessThanOrEqual(6);
      for (const line of lines) {
        expect(line).toMatch(/\*\* \S/);
        sizes.push(/\*\*(.+)\*\*/.exec(line)?.[1] ?? "");
      }
      const ids = [...text(message).matchAll(/"custom_id":"([^"]+)"/g)].map(
        (id) => id[1],
      );
      expect(new Set(ids).size).toBe(ids.length);
    }
    expect(new Set(sizes).size).toBe(HOLLOW_CATALOG.length);
    expect(sizes).toHaveLength(HOLLOW_CATALOG.length);
  });

  it("puts a private answer where the press was", () => {
    const shown = refuse(
      "form",
      { why: "Pick a day" },
      { reopen: "tm:v:-:form" },
    );
    const press = (flags: number, type: 3 | 5 = 3) =>
      ({ type, message: { flags } }) as Interaction;
    expect(shown.flags).toBe(COMPONENTS_V2 | 64);
    expect(privateMessage(shown)).toEqual({ type: 4, data: shown });
    expect(privateMessage(shown, press(0)).type).toBe(4);
    expect(privateMessage(shown, press(64)).type).toBe(7);
    expect(privateMessage(shown, press(64, 5)).type).toBe(7);
    // The answer cannot carry a file, so a message with a picture follows it.
    const queue = (message: Message) => ({ type: 5, queued: message });
    expect(privateMessage(shown, press(64), queue)).toMatchObject({ type: 7 });
    const drawn = { ...shown, pictures: [{} as PictureSpec] };
    expect(privateMessage(drawn, press(64), queue)).toEqual(queue(drawn));
    // Without a way to send it the picture would be lost, so this does not compile.
    // @ts-expect-error a picture needs the press and the way to queue it
    void (() => privateMessage(drawn));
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
      data: { flags: COMPONENTS_V2 | 64 },
    });
  });
  it("rechecks organizer permission when a previously opened form is submitted", async () => {
    expect(
      await registeredHandle(
        interaction({
          data: { name: "sharpen" },
          member: {
            user: { id: userId, username: "Skater" },
            roles: [],
            permissions: "32",
          },
        }),
      ),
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
    expect(JSON.stringify(denied)).toContain(SCHEDULE_REFUSED);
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
    expect(text(reply)).toContain(`${textEmoji("hollow_1_2")} 1/2″`);
    expect(text(reply)).toContain(`sharpen:cancel:${create.id}`);
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await due();
    await runDurableObjectAlarm(workshop());
    const bodies = outbound.mock.calls.map(([, options]) =>
      sentJson(options?.body),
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

const config: SessionConfig = {
  id: "session-1",
  guildId,
  channelId: "100000000000000003",
  creatorId: userId,
  description: "[Pay here](https://evil.example)\n# loud",
  startsAt: 2_000_000_000,
  capacity: 2,
  priorityRoleId: null,
  publicAt: null,
  slotMinutes: 5,
};
const text = (value: unknown) => JSON.stringify(value);
const submitBook = (id: string, hollow: string, actor = userId) =>
  interaction({
    id: nextId(),
    type: 5,
    member: {
      user: { id: actor, username: "Skater" },
      roles: [],
      permissions: "0",
    },
    message: { id: nextId(), flags: COMPONENTS_V2 | 64 },
    data: {
      custom_id: `sharpen:book:${id}`,
      components: [
        {
          type: 18,
          component: { type: 3, custom_id: "hollow", values: [hollow] },
        },
      ],
    },
  });
const card = (custom_id: string, actor = userId, channel?: string) =>
  interaction({
    id: nextId(),
    type: 3,
    channel_id: channel ?? "100000000000000999",
    member: {
      user: { id: actor, username: "Skater" },
      roles: [],
      permissions: "0",
    },
    message: { id: nextId(), flags: COMPONENTS_V2 | 64 },
    data: { custom_id },
  });
const queued = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<{ id: string; response: string }>(
        "SELECT id, response FROM replies",
      )
      .toArray(),
  );
const reservedEvents = (id: string) =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<{ hollow_id: string }>(
        "SELECT hollow_id FROM events WHERE kind = 'reserved' AND session_id = ? ORDER BY id",
        id,
      )
      .toArray(),
  );
const notices = () =>
  runInDurableObject(workshop(), (_instance, state) =>
    state.storage.sql
      .exec<{ user_id: string; message: string }>(
        "SELECT user_id, message FROM notices",
      )
      .toArray(),
  );
async function reserved() {
  const create = creation();
  await registeredHandle(create);
  await registeredHandle(action(create.id, "book"));
  return create.id;
}

/** The answer to a press whose picture is drawn after the press is acknowledged. */
const shown = async (input: ReturnType<typeof interaction>) => {
  await workshop().handle(input);
  return runInDurableObject(workshop(), (_, state) =>
    state.storage.sql
      .exec("SELECT response FROM replies WHERE id = ?", input.id)
      .toArray(),
  );
};
describe("player flows in Discord", () => {
  beforeEach(() => {
    // Players can view every channel, so session posts in other channels stay reachable.
    outbound.mockImplementation(async (url) => {
      const path = String(url);
      if (path.endsWith("/roles"))
        return Response.json([{ id: guildId, permissions: "1024" }]);
      if (path.endsWith("/channels"))
        return Response.json([
          { id: channelId, permission_overwrites: [] },
          { id: "100000000000000999", permission_overwrites: [] },
        ]);
      throw new Error("Unexpected network request in test");
    });
  });
  it("escapes link and heading syntax and shows Manage session only to those who can use it", () => {
    const stockAll = stock;
    const post = text(
      renderSession(config, [], 1_900_000_000, PLACE, stockAll),
    );
    expect(post).not.toContain("[Pay here](");
    expect(post).toContain(
      "\\\\[Pay here\\\\]\\\\(<https://evil.example>\\\\)",
    );
    expect(post).not.toContain("sharpen:manage");
    expect(post).toContain("sharpen:view:session-1");
    expect(
      text(
        renderSession(config, [], 1_900_000_000, PLACE, stockAll, {
          manage: false,
        }),
      ),
    ).not.toContain("sharpen:manage");
    expect(
      text(
        renderSession(config, [], 1_900_000_000, PLACE, stockAll, {
          manage: true,
        }),
      ),
    ).toContain("sharpen:manage:session-1");
    expect(text(managementMessage(config, []))).not.toContain("[Pay here](");
  });
  it("keeps the post live through the sharpening window and completes it when work ends", () => {
    const booked = [{ slot: 0, user_id: userId, hollow_id: "radius-1_2" }];
    const working = text(
      renderSession(config, booked, config.startsAt + 60, PLACE, stock),
    );
    expect(working).toContain("Sharpening has started");
    expect(working).toContain(`<@${userId}>`);
    expect(working).not.toContain("sharpen:reserve");
    const done = text(
      renderSession(
        config,
        booked,
        config.startsAt + 3 * 60 * 60,
        PLACE,
        stock,
      ),
    );
    expect(done).toContain("sharpened");
    expect(done).toContain(`<@${userId}>`);
  });
  it("agrees with the public post while sharpening is still open", () => {
    const booked = [{ slot: 0, user_id: userId, hollow_id: "radius-1_2" }];
    const now = config.startsAt + 60;
    const manage = text(managementMessage(config, booked, true, now));
    expect(manage).not.toContain("Session complete");
    expect(manage).toContain("1 left to sharpen");
    expect(text(renderSession(config, booked, now, PLACE, stock))).toContain(
      "1 pair to go",
    );
    expect(
      text(managementMessage(config, booked, true, config.startsAt + 3 * 3600)),
    ).toContain("Session complete");
  });
  it("gives a non-operator organizer controls once the session has started", () => {
    const message = text(
      managementMessage(config, [], false, config.startsAt + 60),
    );
    expect(message).toContain(`sharpen:view:${config.id}`);
    expect(message).not.toContain("sharpen:activity");
    expect(message).not.toContain("sharpen:complete");
  });
  it("labels queue entries by jersey number and profile name like the web", () => {
    const message = text(
      managementMessage(config, [
        {
          slot: 0,
          user_id: userId,
          hollow_id: "radius-1_2",
          user_name: "discord",
          player_name: "Pat Lee",
          player_number: "87",
        },
      ]),
    );
    expect(message).toContain("#87 Pat Lee · slot 1");
  });
  it("lists every pair of a full session, however long their notes are", () => {
    const pair = (n: number) => ({
      user_id: `1000000000000001${String(n).padStart(2, "0")}`,
      hollow_id: "radius-1_2",
      last_note: "*".repeat(200),
      confirmation_note: "_".repeat(200),
    });
    const shown = text(
      managementMessage(
        config,
        Array.from({ length: 24 }, (_, slot) => ({ slot, ...pair(slot) })),
      ),
    );
    for (let slot = 0; slot < 24; slot++)
      expect(shown).toContain(`<@${pair(slot).user_id}>`);
    expect(shown).not.toMatch(/… \d+ more/);
    // With room to spare a note keeps its usual length.
    const [one] = [{ slot: 0, ...pair(0), last_note: "a".repeat(200) }];
    expect(text(managementMessage(config, one ? [one] : []))).toContain(
      `${"a".repeat(79)}…`,
    );
  });
  it("builds dashboard links from the request origin with the server", async () => {
    const operator = interaction({ data: { name: "profile" } });
    if (operator.member) operator.member.permissions = "32";
    await workshop().handle(operator, "https://preview.example");
    const statistics = await workshop().handle(
      Object.assign(card("profile:else"), {
        member: { user: { id: userId }, roles: [], permissions: "32" },
        data: { custom_id: "profile:else", values: ["sharpen:stats:overview"] },
      }),
      "https://preview.example",
    );
    expect(text(statistics)).toContain(
      `https://preview.example/dashboard?guild=${guildId}`,
    );
    expect(text(statistics)).not.toContain("sharpen.here");
  });
  it("makes ring replacement a danger button", async () => {
    const response = await workshop().handle(
      Object.assign(card("hollows:replace:radius-1_2:1"), {
        member: { user: { id: userId }, roles: [], permissions: "32" },
      }),
    );
    const button = text(response).match(
      /"style":(\d),"label":"Confirm new ring"/,
    );
    expect(button?.[1]).toBe("4");
  });
  it("lets a player change a reservation from any channel instead of dead-ending, once per delivery", async () => {
    const id = await reserved();
    const again = await shown(card(`sharpen:reserve:${id}`));
    expect(text(again)).toContain(`sharpen:change:${id}`);
    expect(text(again)).toContain(`sharpen:cancel:${id}`);
    const change = submitBook(id, "fire-3_8");
    const pending = await workshop().handle(change);
    expect(pending).toMatchObject({ type: 6 });
    const confirmId = (await queued()).find((r) => r.id === change.id);
    const confirm = card(
      /sharpen:confirm-hollow:\d+/.exec(confirmId?.response ?? "")?.[0] ?? "",
    );
    expect(await workshop().handle(confirm)).toMatchObject({ type: 6 });
    expect(await workshop().handle(confirm)).toMatchObject({ type: 6 });
    const rows = await reservations(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ hollow_id: "fire-3_8", user_id: userId });
    expect(text(await queued())).toContain("Slot 1");
    expect(await reservedEvents(id)).toEqual([{ hollow_id: "fire-3_8" }]);
  });
  it("opens the hollow form from Change hollow and counts a changed booking once", async () => {
    const id = await reserved();
    const change = card(`sharpen:change:${id}`);
    const form = await workshop().handle(change);
    expect(form).toMatchObject({ type: 9 });
    expect(text(form)).toContain(`sharpen:book:${id}`);
    const same = submitBook(id, "radius-1_2");
    expect(await workshop().handle(same)).toMatchObject({ type: 6 });
    expect(await reservations(id)).toHaveLength(1);
    expect(await reservedEvents(id)).toEqual([{ hollow_id: "radius-1_2" }]);
    await workshop().handle(card(`sharpen:cancel:${id}`));
    await workshop().handle(submitBook(id, "radius-1_2"));
    expect(await reservedEvents(id)).toHaveLength(2);
  });
  it("shows Change hollow only while bookings are open", () => {
    const closed = {
      ...config,
      bookingCloseAt: 1_000_000_000,
      cancellationCloseAt: 1_999_999_999,
    };
    const booking = { slot: 0, user_id: userId, hollow_id: "radius-1_2" };
    const card = text(slotCard(closed, booking as never, PLACE));
    expect(card).not.toContain("sharpen:change");
    expect(card).toContain("sharpen:cancel");
    expect(
      text(
        slotCard(
          { ...closed, bookingCloseAt: 1_999_999_000 },
          booking as never,
          PLACE,
        ),
      ),
    ).toContain("sharpen:change");
  });
  it("wants a hollow change pair at the start of the session, in words and picture", () => {
    const card = (hollow_change: number) =>
      text(
        slotCard(
          config,
          { slot: 1, hollow_id: "radius-1_2", hollow_change } as never,
          PLACE,
        ),
      );
    expect(card(1)).toMatch(/Bring your skates at 8:33.PM, sharpened last/);
    expect(card(1)).toMatch(/"foot":"8:33.PM"/);
    expect(card(1)).not.toContain("8:38");
    expect(card(0)).toMatch(/Skates in at 8:38.PM/);
    expect(card(0)).toMatch(/"foot":"8:38.PM"/);
  });
  it("says like last time only after an earlier pair", () => {
    const booked = { slot: 1, hollow_id: "radius-1_2" } as never;
    expect(text(slotCard(config, booked, PLACE))).not.toContain("last time");
    expect(text(slotCard(config, booked, PLACE, { earlier: true }))).toContain(
      "like last time",
    );
  });
  it("answers a duplicate delivery with the first response type", async () => {
    const withdraw = card("hollows:withdraw:radius-1_2");
    expect(await workshop().handle(withdraw)).toMatchObject({ type: 5 });
    expect(await workshop().handle(withdraw)).toMatchObject({ type: 5 });
    const id = await reserved();
    const cancel = card(`sharpen:cancel:${id}`);
    expect(await workshop().handle(cancel)).toMatchObject({ type: 6 });
    expect(await workshop().handle(cancel)).toMatchObject({ type: 6 });
  });
  it("shows Manage session only in the session's own channel", async () => {
    const id = await reserved();
    const operator = (channel: string) => {
      const input = card(`sharpen:view:${id}`, userId, channel);
      input.message = undefined;
      return input;
    };
    const elsewhere = await shown(operator("100000000000000999"));
    expect(text(elsewhere)).not.toContain("sharpen:manage");
    const home = await shown(operator(channelId));
    expect(text(home)).toContain("sharpen:manage");
  });
  it("updates the confirmation and reserved cards in place and cancels from another channel exactly once", async () => {
    const id = await reserved();
    const cancel = card(`sharpen:cancel:${id}`);
    expect(await workshop().handle(cancel)).toMatchObject({ type: 6 });
    expect(await workshop().handle(cancel)).toMatchObject({ type: 6 });
    expect(await reservations(id)).toHaveLength(0);
    expect(text(await queued())).toContain("slot is cancelled");
    const events = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql
        .exec("SELECT id FROM events WHERE kind = 'cancelled'")
        .toArray(),
    );
    expect(events).toHaveLength(1);
  });
  it("opens a reservation from the profile and lists sessions from any channel", async () => {
    const id = await reserved();
    const profile = await workshop().handle(
      interaction({
        data: { name: "profile" },
        channel_id: "100000000000000999",
      }),
    );
    expect(text(profile)).toContain("profile:reservation");
    expect(text(profile)).toContain("sharpen:upcoming");
    const open = card("profile:reservation");
    open.data = { ...open.data, values: [id] };
    expect(text(await shown(open))).toContain(`sharpen:change:${id}`);
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await due();
    await runDurableObjectAlarm(workshop());
    outbound.mockImplementation(async (url) =>
      Response.json(
        String(url).endsWith("/roles")
          ? [{ id: guildId, permissions: "1024" }]
          : [{ id: channelId, permission_overwrites: [] }],
      ),
    );
    const list = await workshop().handle(card("sharpen:upcoming"));
    expect(text(list)).toContain("sharpen:choose-session");
    const choose = card("sharpen:choose-session");
    choose.message = { id: nextId() };
    choose.data = { ...choose.data, values: [id] };
    expect(text(await shown(choose))).toContain("Friday game");
  });
  it("tells a player privately once when their skates are done", async () => {
    const id = await reserved();
    const finish = {
      requestId: crypto.randomUUID(),
      action: "complete",
      sessionId: id,
      slot: 0,
      profileId: userId,
      pairs: 1,
      cyclesPerBlade: 4,
    };
    await workshop().mutate(admin, guildId, finish);
    expect(
      await failure((i) =>
        i.mutate(admin, guildId, {
          ...finish,
          requestId: crypto.randomUUID(),
        }),
      ),
    ).toContain("already recorded");
    expect(await notices()).toHaveLength(1);
    expect(text(await notices())).not.toContain("profile:activity");
    outbound.mockImplementation(async (url) =>
      Response.json({
        id: String(url).includes("/users/@me/channels")
          ? "100000000000000777"
          : nextId(),
      }),
    );
    // An undo can still take it back, so it does not leave at once.
    await runDurableObjectAlarm(workshop());
    expect(await notices()).toHaveLength(1);
    await runInDurableObject(workshop(), async (_, state) => {
      state.storage.sql.exec("UPDATE notices SET next_attempt = 0");
      await state.storage.setAlarm(Date.now());
    });
    await runDurableObjectAlarm(workshop());
    const calls = outbound.mock.calls.map(([url]) => String(url));
    expect(calls.some((u) => u.endsWith("/users/@me/channels"))).toBe(true);
    expect(
      calls.some((u) => u.endsWith("/channels/100000000000000777/messages")),
    ).toBe(true);
    expect(await notices()).toHaveLength(0);
  });
  it("tells a requester once when the requested hollow becomes bookable", async () => {
    const request = interaction({
      type: 5,
      data: {
        custom_id: "hollows:request-submit",
        components: [
          {
            type: 18,
            component: { type: 3, custom_id: "hollow", values: ["radius-3_8"] },
          },
          { type: 18, component: { type: 4, custom_id: "note", value: "" } },
        ],
      },
    });
    await registeredHandle(request);
    const inventory = (ids: string[]) =>
      workshop().mutate(admin, guildId, {
        requestId: crypto.randomUUID(),
        action: "inventory",
        ids,
      });
    await inventory([...INITIAL_HOLLOWS, "radius-3_8"]);
    await inventory([...INITIAL_HOLLOWS, "radius-3_8"]);
    const sent = await notices();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.user_id).toBe(userId);
    expect(text(sent)).not.toContain("profile:activity");
    expect((await workshop().dashboard(admin)).requests).toHaveLength(1);
    outbound.mockImplementation(async () => Response.json({ id: nextId() }));
    await runDurableObjectAlarm(workshop());
    expect((await workshop().dashboard(admin)).requests).toHaveLength(0);
  });
  it("links a hollow-available notice only to a session the requester can book", async () => {
    const create = creation();
    await registeredHandle(create);
    await runInDurableObject(workshop(), (_instance, state) => {
      state.storage.sql.exec("UPDATE posts SET message_id = '555'");
      state.storage.sql.exec(
        "UPDATE sessions SET config = json_set(config, '$.bookingRoleId', '100000000000000888')",
      );
    });
    await registeredHandle(
      interaction({
        type: 5,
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
            { type: 18, component: { type: 4, custom_id: "note", value: "" } },
          ],
        },
      }),
    );
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "inventory",
      ids: [...INITIAL_HOLLOWS, "radius-3_8"],
    });
    expect(text(await notices())).toContain("Open the server");
    expect(text(await notices())).not.toContain("Reserve slot");
  });
});

describe("the session form's time label", () => {
  it("names the zone as people say it", () => {
    const labels = JSON.stringify(sessionModal(DEFAULT_SETTINGS));
    expect(labels).toContain("Time (Pacific)");
    expect(labels).not.toContain("America/Los_Angeles");
  });
});

it("pages the hollows a player asked for, so each can be withdrawn", () => {
  const asked = HOLLOW_CATALOG.slice(0, 9).map((one) => ({
    user_id: "1",
    hollow_id: one.id,
    note: "",
    created_at: 1_900_000_000_000,
  }));
  const page = (at: number) => JSON.stringify(myRequests(asked, "UTC", at));
  const withdrawn = [page(0), page(1)].flatMap(
    (said) => said.match(/hollows:withdraw:[a-z0-9_-]+/g) ?? [],
  );
  expect(withdrawn).toEqual(
    asked.map((one) => `hollows:withdraw:${one.hollow_id}`),
  );
  expect(page(0)).toContain("hollows:mine:1");
  expect(page(1)).toContain("hollows:mine:0");
});

it("says the passes, the session and an earlier year in the history", () => {
  const year = new Date().getUTCFullYear();
  const done = (at: number, passes_per_blade: number | null) => ({
    id: at,
    session_id: "one",
    description: `Night ${at}`,
    hollow_id: "1-2",
    created_at: at,
    cycles: null,
    passes_per_blade,
  });
  const said = JSON.stringify(
    historyMessage(
      {
        history: [
          done(Date.UTC(year, 0, 1, 12), 10),
          done(Date.UTC(2020, 8, 2, 12), null),
        ],
      } as unknown as Parameters<typeof historyMessage>[0],
      0,
      "UTC",
    ),
  );
  expect(said).toContain("since September 2020");
  expect(said).toContain("10 passes per blade, Night");
  expect(said).toContain("Sep 2, 2020**");
  expect(said).not.toContain(`, ${year}**`);
});

describe("a list that takes several", () => {
  it("marks each present option and accepts none or all", () => {
    const list = pick(
      "id",
      "Nothing",
      [
        { label: "Beer", value: "beer", on: true },
        { label: "Pucks", value: "pucks" },
        { label: "Water", value: "water", on: true },
      ],
      undefined,
      true,
    ).components[0] as {
      min_values?: number;
      max_values?: number;
      options: { default?: boolean }[];
    };
    expect([list.min_values, list.max_values]).toEqual([0, 3]);
    expect(list.options.map((option) => option.default ?? false)).toEqual([
      true,
      false,
      true,
    ]);
  });
});

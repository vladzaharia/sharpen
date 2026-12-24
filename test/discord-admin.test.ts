import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { COMPONENTS_V2 } from "../src/discord-layout";
import type { Interaction, ModalComponent } from "../src/protocol";
import {
  admin,
  channelId,
  creation,
  delivered,
  guildId,
  interaction,
  namespace,
  nextId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

function operator(overrides: Partial<Interaction> = {}) {
  const result = interaction(overrides);
  if (result.member) result.member.permissions = "32";
  return result;
}
const submit = (custom: string, fields: Record<string, string | string[]>) =>
  operator({
    type: 5,
    data: {
      custom_id: custom,
      components: Object.entries(fields).map(
        ([custom_id, value]): ModalComponent => ({
          type: 18,
          component:
            typeof value === "string"
              ? { type: 4, custom_id, value }
              : { type: 3, custom_id, values: value },
        }),
      ),
      resolved: {
        roles: Object.fromEntries(
          Object.values(fields)
            .filter((value) => Array.isArray(value))
            .flat()
            .map((id) => [id, { id }]),
        ),
      },
    },
  });

describe("shared Discord and web controls", () => {
  it("routes sessions to the configured announcement channel and honors a per-session override", async () => {
    const destination = nextId();
    await workshop().mutate(
      admin,
      guildId,
      {
        requestId: crypto.randomUUID(),
        action: "settings",
        settings: { announcementChannelId: destination },
      },
      [destination],
    );
    const first = creation();
    expect(await workshop().handle(first)).toMatchObject({
      type: 5,
      data: { flags: 64 },
    });
    const override = nextId();
    const second = creation(3, [{ name: "channel", type: 7, value: override }]);
    // Another channel is acknowledged first and routed once Discord confirms it.
    expect(await workshop().handle(second)).toEqual({
      type: 5,
      data: { flags: 64 },
    });
    outbound.mockImplementation(async (url) =>
      String(url).endsWith(`/channels/${override}`)
        ? Response.json({ id: override, guild_id: guildId, type: 0 })
        : Response.json({ id: nextId() }),
    );
    await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql.exec("UPDATE replies SET next_attempt = 0"),
    );
    await runDurableObjectAlarm(workshop());
    const snapshot = await workshop().dashboard(admin);
    expect(
      snapshot.sessions.find((session) => session.id === first.id)?.channelId,
    ).toBe(destination);
    expect(
      snapshot.sessions.find((session) => session.id === second.id)?.channelId,
    ).toBe(override);
    const posts = await runInDurableObject(workshop(), (_instance, state) =>
      state.storage.sql
        .exec<{ channel_id: string; original: string | null }>(
          "SELECT channel_id, original FROM posts",
        )
        .toArray(),
    );
    expect(posts).toEqual(
      expect.arrayContaining([
        { channel_id: destination, original: null },
        { channel_id: override, original: null },
      ]),
    );
    const form = await workshop().handle(
      operator({
        data: {
          name: "sharpen",
          options: [{ name: "channel", type: 7, value: override }],
        },
      }),
    );
    expect(form).toMatchObject({
      type: 9,
      data: { custom_id: `sharpen:create:${override}` },
    });
  });
  it("keeps open usage and availability controls tied to their equipment pool", async () => {
    const here = workshop();
    const other = nextId();
    const peer = namespace().getByName(other);
    const hollow = "radius-1_2";
    const stock = async () => {
      // Read the local ledger first to settle queued deliveries before inspecting the peer.
      const local = (await here.dashboard(admin, guildId)).hollows.find(
        (ring) => ring.id === hollow,
      );
      expect(
        (await peer.dashboard(admin, other)).hollows.find(
          (ring) => ring.id === hollow,
        ),
      ).toEqual(local);
      return local;
    };
    const configure = { hollow: ["radius-5_8"] };
    const usage = { hollow: [hollow], uses: "2", cycles: ["6"] };
    const click = (custom_id: string) =>
      here.handle(operator({ type: 3, data: { custom_id } }));
    const target = await peer.equipmentDescriptor(admin, other);
    await here.connectEquipment(admin, guildId, target);
    const { epoch } = await here.equipmentDescriptor(admin, guildId);
    for (const data of [
      { action: "usage", hollow, uses: 2, cyclesPerBlade: 6 },
      { action: "inventory", ids: configure.hollow },
    ]) {
      for (const equipmentEpoch of [0, undefined]) {
        const request = {
          ...data,
          equipmentEpoch,
          requestId: crypto.randomUUID(),
        };
        expect(await here.submit(admin, guildId, request)).toMatchObject({
          error: "The equipment pool changed.",
          field: "equipmentEpoch",
        });
      }
    }
    const log = `hollows:usage:${hollow}`;
    const toggle = `hollows:toggle:${hollow}`;
    for (const refusal of [
      await click(log),
      await click(toggle),
      await here.handle(submit("hollows:usage-submit", usage)),
      await here.handle(submit("hollows:configure-submit", configure)),
    ])
      expect(JSON.stringify(refusal)).toContain("equipment");
    expect(await stock()).toMatchObject({
      enabled: 1,
      uses: 0,
      cycles_used: 0,
    });
    const ring = await delivered(
      here,
      operator({ type: 3, data: { custom_id: `hollows:ring:${hollow}` } }),
    );
    expect(ring).toContain(`hollows:more:${hollow}:1:e${epoch}`);
    expect(ring).toContain(`${log}:e${epoch}`);
    const current = `hollows:usage-submit:e${epoch}`;
    expect(await click(`${log}:e${epoch}`)).toMatchObject({
      type: 9,
      data: { custom_id: current },
    });
    const record = submit(current, usage);
    await here.handle(record);
    await here.handle(record);
    const edit = `hollows:configure-submit:e${epoch}`;
    expect(await click("hollows:configure")).toMatchObject({
      type: 9,
      data: { custom_id: edit },
    });
    await here.handle(submit(edit, configure));
    expect(await stock()).toMatchObject({
      enabled: 0,
      uses: 2,
      cycles_used: 24,
    });
    await click(`${toggle}:e${epoch}`);
    expect(await stock()).toMatchObject({
      enabled: 1,
      uses: 2,
      cycles_used: 24,
    });
  });

  it("logs, replaces, and reconciles rings through Discord using the web's inventory and history", async () => {
    const log = submit("hollows:usage-submit", {
      hollow: ["radius-1_2"],
      uses: "2",
      cycles: ["4"],
    });
    await workshop().handle(log);
    await workshop().handle(log);
    let snapshot = await workshop().dashboard(admin);
    expect(snapshot.hollows.find((h) => h.id === "radius-1_2")).toMatchObject({
      uses: 2,
      cycles_used: 16,
      generation: 1,
    });
    expect(
      await workshop().handle(
        operator({
          type: 3,
          data: { custom_id: "hollows:replace:radius-1_2:1" },
        }),
      ),
    ).toMatchObject({ type: 4 });
    await workshop().handle(
      operator({
        type: 3,
        data: { custom_id: "hollows:replace-confirm:radius-1_2:1" },
      }),
    );
    snapshot = await workshop().dashboard(admin);
    expect(snapshot.hollows.find((h) => h.id === "radius-1_2")).toMatchObject({
      uses: 2,
      cycles_used: 0,
      ring_uses: 0,
      generation: 2,
    });
    expect(snapshot.ringHistory).toHaveLength(1);
    const stale = await workshop().handle(
      submit("hollows:remaining-submit:radius-1_2:1", { remaining: "40" }),
    );
    expect(stale).toMatchObject({
      type: 4,
      data: { flags: COMPONENTS_V2 | 64 },
    });
    expect(JSON.stringify(stale)).toContain("replaced");
    await workshop().handle(
      submit("hollows:remaining-submit:radius-1_2:2", { remaining: "240" }),
    );
    snapshot = await workshop().dashboard(admin);
    expect(snapshot.hollows.find((h) => h.id === "radius-1_2")).toMatchObject({
      uses: 2,
      cycles_used: 80,
      generation: 2,
    });
    await workshop().mutate(admin, guildId, {
      requestId: crypto.randomUUID(),
      action: "replace-ring",
      hollow: "radius-1_2",
      generation: 2,
    });
    const ring = await delivered(
      workshop(),
      operator({
        type: 3,
        data: { custom_id: "hollows:ring", values: ["radius-1_2"] },
      }),
    );
    expect(ring).toContain("hollows:more:radius-1_2:3");
    expect(
      (await workshop().dashboard(admin)).hollows.find(
        (h) => h.id === "radius-1_2",
      ),
    ).toMatchObject({ generation: 3, uses: 2, cycles_used: 0 });
  });
  it("keeps stats and ring controls private and enforces current operator permissions", async () => {
    expect(
      await workshop().handle(interaction({ data: { name: "sharpen-stats" } })),
    ).toMatchObject({ type: 4, data: { flags: COMPONENTS_V2 | 64 } });
    expect(
      await workshop().handle(
        interaction({
          type: 3,
          data: { custom_id: "hollows:toggle:radius-1_2" },
        }),
      ),
    ).toMatchObject({ type: 4, data: { flags: COMPONENTS_V2 | 64 } });
    expect(
      (await workshop().dashboard(admin)).hollows.find(
        (h) => h.id === "radius-1_2",
      )?.enabled,
    ).toBe(1);
    expect(
      await workshop().handle(operator({ data: { name: "sharpen-stats" } })),
    ).toMatchObject({ type: 4, data: { flags: COMPONENTS_V2 | 64 } });
    expect(
      await workshop().handle(
        operator({
          type: 3,
          message: { id: nextId(), flags: COMPONENTS_V2 | 64 },
          data: { custom_id: "sharpen:stats:people" },
        }),
      ),
    ).toMatchObject({ type: 7 });
  });
  it("lists upcoming sessions from channels the member can see", async () => {
    await workshop().handle(creation());
    const privateGame = creation();
    privateGame.channel_id = nextId();
    const description = privateGame.data?.options?.find(
      (o) => o.name === "description",
    );
    if (description) description.value = "Private team practice";
    await workshop().handle(privateGame);
    outbound.mockImplementation(async (url) =>
      Response.json(
        String(url).endsWith("/roles")
          ? [{ id: guildId, permissions: "1024" }]
          : [
              { id: channelId, permission_overwrites: [] },
              {
                id: privateGame.channel_id,
                permission_overwrites: [
                  { id: guildId, type: 0, allow: "0", deny: "1024" },
                ],
              },
            ],
      ),
    );
    const response = await workshop().handle(
      interaction({ type: 3, data: { custom_id: "sharpen:upcoming" } }),
    );
    expect(response).toMatchObject({
      type: 4,
      data: { flags: COMPONENTS_V2 | 64 },
    });
    // The list says when and how full, never a description: the count shows
    // which sessions are on it.
    expect(JSON.stringify(response)).toContain("1 session to come");
    expect(JSON.stringify(response)).not.toContain("Private team practice");
    const privateId = await runInDurableObject(
      workshop(),
      (_i, state) =>
        state.storage.sql
          .exec<{ id: string }>(
            "SELECT id FROM sessions WHERE json_extract(config, '$.description') = 'Private team practice'",
          )
          .one().id,
    );
    await runInDurableObject(workshop(), (_i, state) =>
      state.storage.sql.exec("UPDATE posts SET message_id = '555'"),
    );
    const choose = interaction({
      type: 3,
      data: { custom_id: "sharpen:choose-session", values: [privateId] },
    });
    expect(JSON.stringify(await workshop().handle(choose))).toContain(
      "no longer available",
    );
  });
  it("re-checks channel visibility on reserve and cancel for a session in another channel", async () => {
    await workshop().handle(creation());
    const privateGame = creation();
    privateGame.channel_id = nextId();
    const description = privateGame.data?.options?.find(
      (o) => o.name === "description",
    );
    if (description) description.value = "Private team practice";
    await workshop().handle(privateGame);
    const privateId = await runInDurableObject(
      workshop(),
      (_i, state) =>
        state.storage.sql
          .exec<{ id: string }>(
            "SELECT id FROM sessions WHERE json_extract(config, '$.description') = 'Private team practice'",
          )
          .one().id,
    );
    let hidden = true;
    outbound.mockImplementation(async (url) =>
      Response.json(
        String(url).endsWith("/roles")
          ? [{ id: guildId, permissions: "1024" }]
          : [
              { id: channelId, permission_overwrites: [] },
              {
                id: privateGame.channel_id,
                permission_overwrites: hidden
                  ? [{ id: guildId, type: 0, allow: "0", deny: "1024" }]
                  : [],
              },
            ],
      ),
    );
    for (const action of ["view", "reserve", "change", "cancel"])
      expect(
        JSON.stringify(
          await workshop().handle(
            interaction({
              type: 3,
              data: { custom_id: `sharpen:${action}:${privateId}` },
            }),
          ),
        ),
      ).toContain("no longer available");
    hidden = false;
    expect(
      JSON.stringify(
        await workshop().handle(
          interaction({
            type: 3,
            data: { custom_id: `sharpen:view:${privateId}` },
          }),
        ),
      ),
    ).not.toContain("no longer available");
  });
});

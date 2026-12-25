import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { HOLLOW_CHANGE_NEEDS } from "../src/copy";
import { COMPONENTS_V2 } from "../src/discord-layout";
import { profileMessage } from "../src/discord-profiles";
import { newLabelCode, type Profile, validCode } from "../src/profiles";
import {
  TEAM_EDIT_CHANGED,
  TEAM_EDIT_REMOVED,
  teamSnapshot,
} from "../src/team-edit";
import {
  action,
  admin,
  creation,
  guildId,
  interaction,
  nextId,
  registerPlayer,
  reservations,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

async function safely<T>(
  operation: (instance: import("../src/workshop").Workshop) => Promise<T>,
): Promise<T> {
  const result = await runInDurableObject(workshop(), async (instance) => {
    try {
      return { value: await operation(instance), error: null };
    } catch (error) {
      return {
        value: undefined,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
  if (result.error) throw new Error(result.error);
  return result.value as T;
}
const mutation = (payload: Record<string, unknown>, actor = admin) =>
  safely((instance) =>
    instance.profileMutation(actor, {
      requestId: crypto.randomUUID(),
      ...payload,
    }),
  );
const register = (fields: Record<string, unknown> = {}) =>
  mutation({
    action: "profile-save",
    name: "Alex Skater",
    number: "00",
    team: "Ice Owls",
    preferredHollow: "radius-1_2",
    ...fields,
  });
async function batch(count = 2) {
  const payload = {
    requestId: crypto.randomUUID(),
    action: "label-create",
    count,
  };
  await workshop().bootstrap(guildId);
  const result = await workshop().profileMutation(admin, payload);
  return {
    payload,
    result,
    inventory: await workshop().labelInventory(admin, "", "", result.batchId),
  };
}
describe("profiles and team registration", () => {
  it.each(["profile"])(
    "opens /%s privately without displaying the Discord username",
    async (name) => {
      await register({ number: "8" });
      const result = await workshop().handle(interaction({ data: { name } }));
      expect(result).toMatchObject({
        type: 4,
        data: { flags: COMPONENTS_V2 | 64 },
      });
      const json = JSON.stringify(result);
      expect(json).toContain("You wear number 8 for the Ice Owls");
      expect(json).not.toContain(`<@${userId}>`);
      expect(json).toContain('"value":"profile:activity"');
      expect(json).not.toContain("Discord Profile");
      expect(json).not.toContain("https://sharpen.here/profile");
    },
  );
  it("discovers installed servers and schedules their member profiles without an operator login", async () => {
    const directory = env.WORKSHOPS.getByName(
      "member-directory",
    ) as DurableObjectStub<import("../src/workshop").Workshop>;
    await directory.bootstrapGuildDirectory();
    outbound.mockImplementation(async (input) =>
      String(input).endsWith("/applications/@me")
        ? Response.json({ id: "100000000000000001" })
        : String(input).includes("/users/@me/guilds")
          ? Response.json([{ id: guildId }])
          : Response.json([
              { user: { id: userId, username: "Skater" }, roles: [] },
            ]),
    );
    await runDurableObjectAlarm(directory);
    await runDurableObjectAlarm(workshop());
    expect((await workshop().profileDirectory(admin)).total).toBe(1);
    expect((await workshop().profile(admin)).registered_at).toBeNull();
  });
  it("requires registration on first request without reserving a slot", async () => {
    const create = creation();
    await workshop().handle(create);
    expect(await workshop().handle(action(create.id, "reserve"))).toMatchObject(
      { type: 9, data: { custom_id: `profile:register:reserve:${create.id}` } },
    );
    expect(await reservations(create.id)).toHaveLength(0);
    expect(
      await workshop().handle(
        interaction({ type: 3, data: { custom_id: "hollows:request" } }),
      ),
    ).toMatchObject({
      type: 9,
      data: { custom_id: "profile:register:request" },
    });
    const form = interaction({
      type: 5,
      data: {
        custom_id: `profile:register:reserve:${create.id}`,
        components: [
          ...[
            ["name", "Alex"],
            ["number", "87"],
            ["team", "Ice Owls"],
          ].map(([custom_id, value]) => ({
            type: 18,
            component: { type: 4, custom_id, value },
          })),
          {
            type: 18,
            component: {
              type: 3,
              custom_id: "preferred_hollow",
              values: ["radius-1_2"],
            },
          },
        ],
      },
    });
    await workshop().handle(form);
    await workshop().handle(form);
    const profile = await workshop().profile(admin);
    expect(profile.person.name).toBe("Alex");
    expect(profile.codes).toEqual([]);
    expect(await reservations(create.id)).toHaveLength(0);
    const hollow = await workshop().handle(action(create.id, "reserve"));
    expect(JSON.stringify(hollow)).toContain('"default":true');
  });
  it("suggests only unambiguous mapped teams, keeps overrides, and separates person and Discord names", async () => {
    const role = nextId();
    await mutation({
      action: "team-save",
      name: "Ice Owls",
      logoEmojiId: nextId(),
      logoEmojiName: "owls",
    });
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) SELECT id, ?, 'test', 0 FROM teams WHERE name = 'Ice Owls'",
        role,
      ),
    );
    const actor = { ...admin, name: "Discord Name", roles: [role] };
    const draft = await workshop().profile(actor);
    expect(draft.team_name).toBe("Ice Owls");
    expect(draft.person.name).toBe("");
    await register({ team: "Other Club" });
    const registered = await workshop().profile({
      ...actor,
      name: "New Discord Name",
      roles: [],
    });
    expect(registered.discord_name).toBe("New Discord Name");
    expect(registered.person.id).toBe(draft.person.id);
    expect(registered.person.name).toBe("Alex Skater");
    expect(registered.person.number).toBe("00");
    expect(registered.team_name).toBe("Other Club");
    await expect(
      mutation({ action: "team-save", name: "ice owls" }),
    ).rejects.toThrow("already assigned");
  });
  it("refuses competing team edits and never recreates a team deleted during an edit", async () => {
    const initial = await mutation({ action: "team-save", name: "Ice Owls" });
    const id = initial.teamId;
    if (!id) throw new Error("Expected a saved team");
    const read = async () => {
      const row = (await workshop().teams(admin)).find(
        (team) => team.id === id,
      );
      const state = await workshop().logoState(admin, id);
      if (!row || !state) throw new Error("Missing team");
      return teamSnapshot(row, state);
    };
    const expectedTeam = await read();
    const open = (name: string) => ({
      action: "team-save",
      id,
      name,
      expectedTeam,
      requestId: crypto.randomUUID(),
    });
    const editors = [open("North Shore"), open("Fog Hawks")];
    // Both editors saw the same values. Only the first transaction can win.
    const results = await Promise.all(
      editors.map((editor) => workshop().submitProfile(admin, editor)),
    );
    const accepted = results.findIndex((result) => "result" in result);
    expect(accepted).toBeGreaterThan(-1);
    expect(results[1 - accepted]).toEqual({ error: TEAM_EDIT_CHANGED });
    const winner = editors[accepted];
    if (!winner) throw new Error("Missing saved edit");
    await evictDurableObject(workshop());
    expect(await workshop().submitProfile(admin, winner)).toEqual(
      results[accepted],
    );
    const latest = await read();
    expect(latest.name).toBe(winner.name);
    await mutation({ ...open("Renamed"), expectedTeam: latest });
    const after = await read();
    expect(after.name).toBe("Renamed");
    await mutation({ action: "team-delete", id });
    await evictDurableObject(workshop());
    await expect(
      mutation({ ...open("Outdated"), expectedTeam: after }),
    ).rejects.toThrow(TEAM_EDIT_REMOVED);
    expect((await workshop().teams(admin)).some((t) => t.id === id)).toBe(
      false,
    );
  });
  it("saves one team's jersey colors atomically, rejects stale edits and clears only on request", async () => {
    const id = crypto.randomUUID();
    const base = {
      action: "team-save",
      id,
      name: "Ice Owls",
      labelColor: "#123456",
    };
    const home = { primary: "#123664", secondary: "#ff941a" };
    const away = { primary: "#ffffff", secondary: "#14d6ff" };
    const edit = { ...base, jerseyColors: { home, away }, loginJersey: "next" };
    const read = async () =>
      (await workshop().teams(admin)).find((t) => t.id === id);
    await mutation(base);
    const before = await read();
    const state = await workshop().logoState(admin, id);
    if (!before || !state) throw new Error("Missing team");
    const expectedTeam = teamSnapshot(before, state);
    const save = { ...edit, expectedTeam, requestId: crypto.randomUUID() };
    const accepted = await mutation(save);
    await evictDurableObject(workshop());
    expect(await mutation(save)).toEqual(accepted);
    await expect(
      mutation({ ...edit, expectedTeam, loginJersey: "random" }),
    ).rejects.toThrow(TEAM_EDIT_CHANGED);
    for (const invalid of [
      { jerseyColors: { home } },
      { jerseyColors: { home, away: { ...away, primary: "#fff" } } },
      { jerseyColors: { home: { ...home, secondary: "#112233; " }, away } },
      { jerseyColors: null },
      { loginJersey: "constructor" },
      { loginJersey: ["next"] },
    ])
      await expect(mutation({ ...edit, ...invalid })).rejects.toThrow(
        "four jersey colors",
      );
    await mutation({ ...base, name: "Renamed" });
    expect(await read()).toMatchObject({
      jerseyColors: { home, away },
      loginJersey: "next",
      label_color: base.labelColor,
    });
    await mutation({ ...base, jerseyColors: null });
    expect(await read()).toEqual(before);
  });
  it("checks every field an editor can replace and keeps omitted legacy baselines valid", async () => {
    const id = crypto.randomUUID();
    const legacy = {
      action: "team-save",
      id,
      name: "West",
      labelColor: "#123456",
      logoEmojiId: nextId(),
      logoEmojiName: "west",
    };
    await mutation(legacy);
    const team = (await workshop().teams(admin)).find((row) => row.id === id);
    const state = await workshop().logoState(admin, id);
    if (!team || !state) throw new Error("Missing team");
    const base = teamSnapshot(team, state);
    for (const expectedTeam of [
      null,
      [],
      {},
      "stale",
      { ...base, id: crypto.randomUUID() },
      { ...base, name: "East" },
      { ...base, labelColor: "#654321" },
      { ...base, logoEmojiId: nextId() },
      { ...base, logoEmojiName: "east" },
      { ...base, source: base.source === "upload" ? "league" : "upload" },
      { ...base, upload: "a".repeat(64) },
      { ...base, upload: undefined },
    ]) {
      await expect(
        mutation({ ...legacy, name: "Changed", expectedTeam }),
      ).rejects.toThrow(TEAM_EDIT_CHANGED);
    }
    expect(
      (await workshop().teams(admin)).find((row) => row.id === id),
    ).toEqual(team);
    expect(await workshop().logoState(admin, id)).toEqual(state);
    await mutation({ ...legacy, name: "Updated" });
    expect(
      (await workshop().teams(admin)).find((row) => row.id === id)?.name,
    ).toBe("Updated");
  });
  it("syncs every human, excludes bots, preserves registration, and resumes after eviction", async () => {
    await register();
    const other = nextId();
    await workshop().bootstrap(guildId);
    outbound.mockImplementation(async () =>
      Response.json([
        { user: { id: userId, username: "Renamed" }, roles: [] },
        { user: { id: other, username: "Another" }, roles: [] },
        { user: { id: nextId(), bot: true }, roles: [] },
      ]),
    );
    await evictDurableObject(workshop());
    await runDurableObjectAlarm(workshop());
    expect((await workshop().profileDirectory(admin)).total).toBe(2);
    expect((await workshop().profile(admin)).person.name).toBe("Alex Skater");
    expect(
      (await workshop().profile({ ...admin, id: other })).registered_at,
    ).toBeNull();
  });
  it("asks for and saves the existing cut on the first reservation", async () => {
    await register();
    const session = creation(3);
    await workshop().handle(session);
    const first = await workshop().handle(action(session.id, "reserve"));
    expect(JSON.stringify(first)).toContain("Hollow on your skates");
    const booking = action(session.id, "book");
    booking.data?.components?.push({
      type: 18,
      component: { type: 3, custom_id: "current_hollow", values: ["fire-3_8"] },
    });
    await workshop().handle(booking);
    expect(await reservations(session.id)).toHaveLength(0);
    await workshop().handle(
      interaction({
        type: 3,
        data: { custom_id: `sharpen:confirm-hollow:${booking.id}` },
      }),
    );
    const saved = await workshop().profile(admin);
    expect(saved.current_hollow).toBe("fire-3_8");
    expect(saved.reservations[0]?.hollow_change).toBe(1);
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(0);
  });
  it("keeps the session's controls on a refused confirmation", async () => {
    await register();
    const session = creation(3);
    await workshop().handle(session);
    await workshop().handle(action(session.id, "reserve"));
    const booking = action(session.id, "book");
    booking.data?.components?.push({
      type: 18,
      component: { type: 3, custom_id: "current_hollow", values: ["fire-3_8"] },
    });
    await workshop().handle(booking);
    const refused = await workshop().handle(
      interaction({
        type: 3,
        member: {
          user: { id: "100000000000000099", username: "Other" },
          roles: [],
          permissions: "0",
        },
        data: { custom_id: `sharpen:confirm-hollow:${booking.id}` },
      }),
    );
    expect(JSON.stringify(refused)).toContain("expired");
    expect(JSON.stringify(refused)).toContain(`sharpen:view:${session.id}`);
  });
  it("lets only an operator correct both hollows and rejects stale corrections", async () => {
    await registerPlayer();
    const session = creation();
    await workshop().handle(session);
    await workshop().handle(action(session.id, "book"));
    const edit = {
      action: "profile-hollows",
      profileId: userId,
      currentHollow: "fire-1_2",
      preferredHollow: "radius-5_8",
      expectedCurrentHollow: "radius-1_2",
      expectedPreferredHollow: "radius-1_2",
      requestId: crypto.randomUUID(),
    };
    await expect(
      mutation(edit, { ...admin, permissions: "0" }),
    ).rejects.toThrow();
    await mutation(edit);
    await evictDurableObject(workshop());
    await mutation(edit);
    await expect(
      mutation({ ...edit, requestId: crypto.randomUUID() }),
    ).rejects.toThrow("Hollows changed");
    const profile = await workshop().profile(admin);
    expect(profile).toMatchObject({
      current_hollow: "fire-1_2",
      preferred_hollow: "radius-5_8",
      history: [],
    });
    expect(profile.reservations[0]?.hollow_change).toBe(1);
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(0);
    await expect(
      mutation({
        ...edit,
        currentHollow: null,
        expectedCurrentHollow: "fire-1_2",
        expectedPreferredHollow: "radius-5_8",
        requestId: crypto.randomUUID(),
      }),
    ).rejects.toThrow("Choose the preferred and current hollows");
  });
  it("keeps ad-hoc work independent of reservations and counts unreserved event work once across retries", async () => {
    await registerPlayer();
    const reserved = creation();
    const event = creation();
    await workshop().handle(reserved);
    await workshop().handle(event);
    await workshop().handle(action(reserved.id, "book"));
    const roster = await workshop().eventRoster(admin, reserved.id);
    expect(roster.reservations).toHaveLength(1);
    expect(roster.reservations[0]?.user_id).toBe(userId);
    expect(
      (await workshop().eventRoster(admin, event.id)).reservations,
    ).toHaveLength(0);
    await expect(
      safely((instance) =>
        instance.eventRoster(
          { ...admin, permissions: "0", roles: [] },
          reserved.id,
        ),
      ),
    ).rejects.toThrow();
    const work = {
      action: "profile-sharpen",
      profileId: userId,
      hollow: "radius-1_2",
      cyclesPerBlade: 5,
    };
    await mutation(work);
    expect((await reservations(reserved.id))[0]?.completed_at).toBeNull();
    await Promise.all([
      mutation({ ...work, eventId: event.id }),
      mutation({ ...work, eventId: event.id }),
    ]);
    await evictDurableObject(workshop());
    await mutation({ ...work, eventId: event.id });
    const data = await workshop().dashboard(admin);
    expect(data.stats.ringUses).toBe(2);
    expect(
      data.sessions.find((s) => s.id === event.id)?.unreservedWork,
    ).toMatchObject([{ user_id: userId, cycles: 10 }]);
    expect(await reservations(event.id)).toHaveLength(0);
    expect((await reservations(reserved.id))[0]?.completed_at).toBeNull();
    expect(
      (await workshop().profile(admin, userId)).history
        .map((r) => r.description)
        .sort(),
    ).toEqual(["Friday game", "Walk-in"]);
    expect(
      (await workshop().sharpeningSessions(admin, userId)).map((e) => e.id),
    ).not.toContain(event.id);
    await expect(mutation({ ...work, eventId: "missing" })).rejects.toThrow(
      "Choose an upcoming event",
    );
    await expect(mutation({ ...work, eventId: reserved.id })).rejects.toThrow(
      "has a reservation",
    );
  });
  it("records a first walk-in and both hollow fields in one transaction", async () => {
    await register({ preferredHollow: null });
    const service = {
      action: "profile-sharpen",
      profileId: userId,
      confirmProfileHollows: true,
      expectedCurrentHollow: null,
      expectedPreferredHollow: null,
      currentHollow: "radius-1_2",
      preferredHollow: "radius-5_8",
      hollow: "radius-5_8",
      hollowChangeConfirmed: true,
      cyclesPerBlade: 10,
      requestId: crypto.randomUUID(),
    };
    await expect(mutation({ ...service, preferredHollow: "" })).rejects.toThrow(
      "Choose the preferred",
    );
    await expect(mutation({ ...service, cyclesPerBlade: 4 })).rejects.toThrow(
      HOLLOW_CHANGE_NEEDS,
    );
    expect(await workshop().profile(admin)).toMatchObject({
      preferred_hollow: null,
      current_hollow: null,
      history: [],
    });
    await mutation(service);
    await mutation(service);
    const saved = await workshop().profile(admin);
    expect(saved).toMatchObject({
      preferred_hollow: "radius-5_8",
      current_hollow: "radius-5_8",
    });
    expect(saved.history).toHaveLength(1);
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(1);
  });
  it("confirms unknown/current hollow changes before booking and keeps them at the back", async () => {
    await register();
    const create = creation(3);
    await workshop().handle(create);
    const changing = action(create.id, "book");
    changing.data?.components?.push({
      type: 18,
      component: { type: 3, custom_id: "current_hollow", values: ["change"] },
    });
    await workshop().handle(changing);
    expect(await reservations(create.id)).toHaveLength(0);
    const queued = await runInDurableObject(
      workshop(),
      (_i, s) =>
        s.storage.sql
          .exec<{ response: string }>(
            "SELECT response FROM replies WHERE id=?",
            changing.id,
          )
          .one().response,
    );
    expect(queued).toContain("10 passes");
    expect(queued).toContain("revise-hollow");
    const back = interaction({
      type: 3,
      data: { custom_id: `sharpen:revise-hollow:${changing.id}` },
    });
    expect(await workshop().handle(back)).toMatchObject({ type: 9 });
    expect(await reservations(create.id)).toHaveLength(0);
    const revised = action(create.id, "book");
    revised.data?.components?.push({
      type: 18,
      component: { type: 3, custom_id: "current_hollow", values: ["change"] },
    });
    await workshop().handle(revised);
    const confirm = interaction({
      type: 3,
      data: { custom_id: `sharpen:confirm-hollow:${revised.id}` },
    });
    await evictDurableObject(workshop());
    await workshop().handle(confirm);
    await workshop().handle(confirm);
    const regular = nextId();
    await registerPlayer(regular);
    await workshop().handle(action(create.id, "book", regular));
    expect(
      (await reservations(create.id)).map((r) => [r.slot, r.user_id]),
    ).toEqual([
      [0, regular],
      [2, userId],
    ]);
    await expect(
      mutation({
        action: "profile-complete",
        profileId: userId,
        sessionId: create.id,
        slot: 2,
        hollow: "radius-1_2",
        cyclesPerBlade: 4,
      }),
    ).rejects.toThrow("10 passes");
    await mutation({
      action: "profile-complete",
      profileId: userId,
      sessionId: create.id,
      slot: 2,
      hollow: "radius-1_2",
      cyclesPerBlade: 10,
    });
    expect((await workshop().profile(admin)).history[0]?.cycles).toBe(20);
  });
  it("uses actual completed hollows for history, updates current hollow, and charges 10 passes exactly once", async () => {
    await registerPlayer();
    const create = creation();
    await workshop().handle(create);
    await workshop().handle(action(create.id, "book"));
    const payload = {
      requestId: crypto.randomUUID(),
      action: "profile-complete",
      profileId: userId,
      sessionId: create.id,
      slot: 0,
      hollow: "radius-5_8",
      cyclesPerBlade: 10,
    };
    await expect(mutation(payload)).rejects.toThrow(HOLLOW_CHANGE_NEEDS);
    await workshop().profileMutation(admin, {
      ...payload,
      hollowChangeConfirmed: true,
    });
    await evictDurableObject(workshop());
    await workshop().profileMutation(admin, {
      ...payload,
      hollowChangeConfirmed: true,
    });
    const profile = await workshop().profile(admin);
    expect(profile.history).toHaveLength(1);
    expect(profile.history[0]).toMatchObject({
      hollow_id: "radius-5_8",
      cycles: 20,
    });
    expect(profile.used_hollows[0]?.completed).toBe(1);
    expect(profile.preferred_hollow).toBe("radius-1_2");
    expect(profile.current_hollow).toBe("radius-5_8");
    expect((await workshop().dashboard(admin)).stats.ringUses).toBe(1);
    const card = await workshop().handle(
      interaction({ data: { name: "profile" } }),
    );
    expect(card).toMatchObject({
      type: 4,
      data: { flags: COMPONENTS_V2 | 64 },
    });
    expect(JSON.stringify(card)).not.toContain("QR");
  });
});
describe("the player's own page from the private profile", () => {
  it("opens through Something else, with no address in the message", async () => {
    await register({ number: "8" });
    const card = JSON.stringify(
      await workshop().handle(interaction({ data: { name: "profile" } })),
    );
    expect(card).toContain('"value":"profile:activity"');
    expect(card).toContain('"value":"profile:history:0"');
    expect(card).not.toContain("apps/player");
    expect(
      await workshop().handle(
        interaction({
          type: 3,
          data: { custom_id: "profile:else", values: ["profile:activity"] },
          message: { flags: 64 } as never,
        }),
      ),
    ).toMatchObject({ type: 12 });
  });
});
describe("separate label inventory", () => {
  it("creates unassigned batches once, survives eviction, and associates two skates with one profile", async () => {
    await registerPlayer();
    const { payload, result, inventory } = await batch();
    expect(inventory.labels).toHaveLength(2);
    expect(
      inventory.labels.every((l) => l.profile_id === null && validCode(l.code)),
    ).toBe(true);
    await workshop().profileMutation(admin, payload);
    await evictDurableObject(workshop());
    expect((await workshop().labelInventory(admin)).labels).toHaveLength(2);
    for (const [i, label] of inventory.labels.entries())
      await mutation({
        action: "label-assign",
        code: label.code,
        profileId: userId,
        label: i ? "Right skate" : "Left skate",
        expectedProfileId: null,
      });
    expect((await workshop().profile(admin)).codes).toHaveLength(2);
    expect(result.batchId).toBe(payload.requestId);
    await expect(
      safely((instance) =>
        instance.labelInventory({ ...admin, permissions: "0" }),
      ),
    ).rejects.toThrow("Only server");
    await expect(
      safely((instance) =>
        instance.labelDetails(
          { ...admin, permissions: "0" },
          inventory.labels[0]?.code ?? "",
        ),
      ),
    ).rejects.toThrow("Only server");
  });
  it("rejects colliding codes globally and returns stable allocations after restart", async () => {
    const registry = env.WORKSHOPS.getByName(
      "label-directory",
    ) as DurableObjectStub<import("../src/workshop").Workshop>;
    const code = newLabelCode();
    const id = crypto.randomUUID();
    const result = await Promise.all([
      registry.claimLabel(code, guildId, id),
      registry.claimLabel(code, nextId(), crypto.randomUUID()),
    ]);
    expect(result.filter(Boolean)).toEqual([code]);
    await evictDurableObject(registry);
    expect(await registry.claimLabel(newLabelCode(), guildId, id)).toBe(code);
    expect(await registry.resolveLabel(code)).toBe(guildId);
  });
  it("keeps labels on the reviewed assignment, name and printed identity", async () => {
    await register();
    const { inventory } = await batch(1);
    const code = inventory.labels[0]?.code ?? "";
    const read = () => workshop().labelDetails(admin, code);
    const initial = await read();
    const assign = {
      action: "label-assign",
      code,
      profileId: userId,
      label: "Left",
      expectedProfileId: null,
      expectedLabelRevision: initial.revision,
      requestId: crypto.randomUUID(),
    };
    const result = await workshop().submitProfile(admin, assign);
    expect(result).toHaveProperty("result");
    const assigned = await read();
    expect(assigned.revision).not.toBe(initial.revision);
    await mutation({
      action: "profile-preference",
      preferredHollow: "radius-5_8",
    });
    expect((await read()).revision).toBe(assigned.revision);
    await mutation({
      ...assign,
      requestId: crypto.randomUUID(),
      label: "Right",
      expectedProfileId: userId,
      expectedLabelRevision: assigned.revision,
    });
    const renamed = await read();
    expect(renamed.revision).not.toBe(assigned.revision);
    await register({ number: "0" });
    const current = await read();
    expect(current.revision).not.toBe(renamed.revision);
    await evictDurableObject(workshop());
    expect(await workshop().submitProfile(admin, assign)).toEqual(result);
    for (const expectedLabelRevision of [
      initial.revision,
      assigned.revision,
      renamed.revision,
      null,
    ]) {
      for (const action of ["label-assign", "label-revoke"]) {
        expect(
          await workshop().submitProfile(admin, {
            requestId: crypto.randomUUID(),
            action,
            code,
            expectedProfileId: userId,
            expectedLabelRevision,
            profileId: null,
            label: "Outdated",
          }),
        ).toMatchObject({ staleLabel: true });
      }
    }
    expect(await read()).toMatchObject({
      revision: current.revision,
      label: { code, label: "Right", profile_id: userId, revoked_at: null },
    });
    const revoke = {
      requestId: crypto.randomUUID(),
      action: "label-revoke",
      code,
      expectedLabelRevision: current.revision,
    };
    const saved = await workshop().submitProfile(admin, revoke);
    expect(saved).toHaveProperty("result");
    await evictDurableObject(workshop());
    expect(await workshop().submitProfile(admin, revoke)).toEqual(saved);
    await expect(
      safely((instance) => instance.labelDetails(admin, code)),
    ).rejects.toThrow("revoked");
  });
  it("guards concurrent assignments and permanently revokes a sticker", async () => {
    await registerPlayer();
    const other = nextId();
    await registerPlayer(other);
    const { inventory } = await batch(1);
    const code = inventory.labels[0]?.code ?? "";
    const results = await Promise.allSettled([
      mutation({
        action: "label-assign",
        code,
        profileId: userId,
        label: "Left",
        expectedProfileId: null,
      }),
      mutation({
        action: "label-assign",
        code,
        profileId: other,
        label: "Right",
        expectedProfileId: null,
      }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await mutation({ action: "label-revoke", code });
    await expect(
      safely((instance) => instance.labelDetails(admin, code)),
    ).rejects.toThrow("revoked");
    await expect(
      mutation({
        action: "label-assign",
        code,
        profileId: userId,
        label: "Left",
      }),
    ).rejects.toThrow("revoked");
    expect((await workshop().profile(admin)).codes).toEqual([]);
  });
  it("filters labels within one full print batch and counts only matching inventory rows", async () => {
    await registerPlayer();
    const { result, inventory } = await batch(101);
    const batchId = result.batchId;
    const [used, gone] = inventory.labels.map((l) => l.code);
    expect(inventory.labels).toHaveLength(101);
    expect(inventory.total).toBe(101);
    await mutation({
      action: "label-assign",
      code: used,
      profileId: userId,
      label: "Left",
      expectedProfileId: null,
    });
    await mutation({ action: "label-revoke", code: gone });
    await batch(1);
    const assigned = await workshop().labelInventory(
      admin,
      "skater",
      "assigned",
      batchId,
    );
    expect(assigned.total).toBe(1);
    expect(assigned.labels).toMatchObject([
      {
        code: used,
        player_name: `Skater ${userId.slice(-3)}`,
        player_number: "87",
      },
    ]);
    expect(
      (await workshop().labelInventory(admin, "left", "revoked", batchId))
        .total,
    ).toBe(0);
    expect(
      (await workshop().labelInventory(admin, "", "unassigned", batchId)).total,
    ).toBe(99);
    expect(
      (await workshop().labelInventory(admin, "", "revoked", batchId)).labels,
    ).toMatchObject([{ code: gone }]);
    expect((await workshop().labelInventory(admin, "left")).total).toBe(1);
    const page = await workshop().labelInventory(admin);
    expect(page.total).toBe(102);
    expect(page.labels).toHaveLength(100);
    expect(
      (await workshop().labelInventory(admin, "", "", "", 100)).labels,
    ).toHaveLength(2);
    const complete = await workshop().labelInventory(admin, "", "", batchId);
    expect(complete.labels).toHaveLength(101);
    expect(complete.labels.filter((l) => !l.revoked_at)).toHaveLength(100);
  });
  it("filters the inventory by each status the page offers", async () => {
    await registerPlayer();
    const { result, inventory } = await batch(3);
    const [free, used, gone] = inventory.labels.map((l) => l.code);
    await mutation({
      action: "label-assign",
      code: used,
      profileId: userId,
      label: "Left",
      expectedProfileId: null,
    });
    await mutation({ action: "label-revoke", code: gone });
    const codes = async (state: string) =>
      (await workshop().labelInventory(admin, "", state)).labels
        .filter((l) => l.batch_id === result.batchId)
        .map((l) => l.code);
    expect(await codes("unassigned")).toEqual([free]);
    expect(await codes("assigned")).toEqual([used]);
    expect(await codes("revoked")).toEqual([gone]);
  });
});
describe("profile card team line", () => {
  const profile = (name: string, number: string): Profile => ({
    discord_id: "100000000000000004",
    discord_name: "jamie",
    name,
    person: {
      id: "p1",
      name: "Jamie Park",
      number,
      team_id: null,
      team_override: "",
    } as Profile["person"],
    registered_at: 1,
    preferred_hollow: null,
    current_hollow: null,
    team: null,
    team_name: name,
    codes: [],
    reservations: [],
    history: [],
    used_hollows: [],
  });
  const lines = (p: Profile) => JSON.stringify(profileMessage(p));
  it("says the number and the team, or whichever there is", () => {
    expect(lines(profile("Ice Owls", "17"))).toContain(
      "### You wear number 17 for the Ice Owls",
    );
    expect(lines(profile("", "17"))).toContain('### You wear number 17"');
    expect(lines(profile("Ice Owls", ""))).toContain(
      "### You play for the Ice Owls",
    );
    expect(lines(profile("", ""))).toContain("### Jamie Park");
  });
});

it("keeps a teammate's number theirs and saves the rest", async () => {
  await register({ number: "8" });
  await runInDurableObject(workshop(), (_, state) => {
    state.storage.sql.exec(
      "INSERT INTO teams (id, name) VALUES ('owls', 'Owls')",
    );
    state.storage.sql.exec(
      "UPDATE people SET team_id = 'owls', team_override = '' WHERE number = '8'",
    );
    state.storage.sql.exec(
      "INSERT INTO people (id, name, number, team_id) VALUES ('tay', 'Tay', '17', 'owls')",
    );
  });
  const submit = async (number: string) =>
    JSON.stringify(
      await workshop().handle(
        interaction({
          member: { user: { id: admin.id }, roles: [], permissions: "0" },
          type: 5,
          data: {
            custom_id: "profile:register",
            components: [
              ["name", "Alex Skater"],
              ["number", number],
              ["team", "owls"],
            ].map(([custom_id, value]) => ({
              type: 18,
              component: { type: 4, custom_id, value },
            })),
          },
          message: { flags: 64 } as never,
        }),
      ),
    );
  await submit("17");
  const worn = () =>
    runInDurableObject(workshop(), (_, state) =>
      state.storage.sql
        .exec<{ number: string }>(
          "SELECT number FROM people WHERE name = 'Alex Skater'",
        )
        .toArray()
        .map((row) => row.number),
    );
  expect(await worn()).toEqual(["8"]);
  await submit("18");
  expect(await worn()).toEqual(["18"]);
});

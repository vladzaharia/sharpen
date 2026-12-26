import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  EDITOR_REFUSED,
  MODULE_OFF,
  SECTION_NAMES,
  SETTING_GROUP_NAMES,
  SETTINGS_STALE,
  TEAMS_ON_DASHBOARD,
} from "../src/copy";
import { computeAccess } from "../src/core/access";
import { ROLE_REGISTRY, SLOT_REGISTRY } from "../src/core/module-registry";
import {
  type GroupId,
  groupFields,
  mayEdit,
  SECTIONS,
  type SectionField,
  type SectionId,
  valueAt,
  viewableFields,
} from "../src/core/sections";
import { says } from "../src/discord/refusals";
import type { Interaction, ModalComponent } from "../src/protocol";
import {
  type Actor,
  DEFAULT_SETTINGS,
  type Settings,
  validateSettings,
} from "../src/settings";
import { stickPuckModule } from "../src/stick-puck/module";
import { teamModule } from "../src/team/module";
import {
  admin,
  channelId,
  guildId,
  interaction,
  namespace,
  nextId,
  workshop,
} from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  const undo = [useTeamModule(teamModule), useTeamModule(stickPuckModule)];
  restore = () => {
    for (const run of undo.reverse()) run();
  };
});
afterAll(() => restore());

const managerRole = "100000000000000943";
const sharpenerRole = "100000000000000944";
const captainRole = "100000000000000945";
const person = (id: string, roles: string[], permissions = "0"): Actor => ({
  id,
  name: "Person",
  roles,
  permissions,
});
const manager = person("100000000000000301", [managerRole]);
const sharpener = person("100000000000000302", [sharpenerRole]);
const captain = person("100000000000000303", [captainRole]);
const player = person("100000000000000304", []);
const role = nextId();
/** A distinct role per field, so Captain and Alternate never share one. */
const roleFor = (field: SectionField) =>
  field.id === "alternateRoleId" ? `${role.slice(0, -1)}9` : role;

type Stub = ReturnType<typeof workshop>;
async function server(stub: Stub, teams = true) {
  await stub.bootstrap(guildId);
  await runInDurableObject(stub, (_, state) => {
    state.storage.kv.put("settings", {
      ...state.storage.kv.get<Settings>("settings"),
      managerRoleIds: [managerRole],
      operatorRoleId: sharpenerRole,
      captainRoleId: captainRole,
    });
    state.storage.kv.put("modules", {
      team: { on: teams, at: 0, by: "test" },
      sharpening: { on: true, at: 0, by: "test" },
    });
    // The Fetch choice only means something while a team follows a league.
    state.storage.sql.exec(
      "INSERT OR IGNORE INTO teams (id, name) VALUES ('fetcher', 'Fetcher')",
    );
    state.storage.sql.exec(
      "INSERT OR REPLACE INTO team_league_sources (team_id, source, set_by, set_at) VALUES ('fetcher', 'khl', 'test', 0)",
    );
  });
}
const stored = (stub: Stub) =>
  runInDurableObject(stub, (_, state) => ({
    ...DEFAULT_SETTINGS,
    ...state.storage.kv.get<Settings>("settings"),
  }));
const web = async (
  stub: Stub,
  who: Actor,
  section: SectionId,
  values: Record<string, unknown>,
  requestId: string = crypto.randomUUID(),
  base?: Record<string, unknown>,
) => {
  const outcome = await stub.submitSettings(
    who,
    guildId,
    { action: "settings-section", requestId, section, values, base },
    [channelId],
  );
  return "error" in outcome ? outcome.error : "";
};
const member = (who: Actor) => ({
  user: { id: who.id, username: who.name },
  roles: who.roles,
  permissions: who.permissions === "0" ? "0" : "32",
});
const asDiscord = (who: Actor, overrides: Partial<Interaction>) => {
  const result = interaction({ id: nextId(), ...overrides });
  result.member = member(who) as never;
  return result;
};
const _modal = (
  who: Actor,
  custom: string,
  components: [string, ModalComponent["component"]][],
) =>
  asDiscord(who, {
    type: 5,
    data: {
      custom_id: custom,
      components: components.map(([, component]) => ({
        type: 18,
        component,
      })),
      // Discord resolves each picked role; the web asks Discord for the same.
      resolved: {
        roles: Object.fromEntries(
          components
            .flatMap(([, component]) =>
              component?.type === 6 ? (component.values ?? []) : [],
            )
            .map((id) => [id, { id }]),
        ),
      },
    },
  });
const _press = (who: Actor, custom: string) =>
  asDiscord(who, { type: 3, data: { custom_id: custom } });

/** A valid value per field, as the web sends it. */
const GOOD: Record<string, unknown> = {
  slotMinutes: 7,
  maxSlots: 9,
  bookingCloseMinutes: 15,
  cancellationCloseMinutes: 30,
  everyoneCanSchedule: true,
  announcementDaysBefore: 2,
  cyclesPerBlade: 6,
  lowRingPercent: 25,
  offerHoldDays: 10,
  offerExtra: 1,
  offerSweepHours: 12,
  timeZone: "America/New_York",
  quietStart: "23:00",
  quietEnd: "07:00",
  fetchScope: "schedule",
  autoRollover: true,
  area: "seattle",
  groups: ["stick-puck:female", "drop-in:youth"],
  postDay: 5,
  postHour: 20,
};
const good = (field: SectionField) =>
  field.kind === "channel"
    ? channelId
    : field.kind === "role"
      ? roleFor(field)
      : field.kind === "roles"
        ? [role]
        : GOOD[field.id];
/** A refused value per field, where Discord can send one. */
const _bad = (field: SectionField) =>
  field.kind === "role"
    ? guildId
    : field.kind === "roles"
      ? [guildId]
      : field.kind === "integer"
        ? -1
        : field.kind === "text"
          ? "25:99"
          : undefined;
/** The same value as the Discord component that carries it. */
const _component = (
  field: SectionField,
  discord: string,
  value: unknown,
): ModalComponent["component"] =>
  field.kind === "channel"
    ? { type: 8, custom_id: discord, values: [String(value)] }
    : field.kind === "role" || field.kind === "roles"
      ? { type: 6, custom_id: discord, values: [value].flat() as string[] }
      : field.kind === "boolean"
        ? { type: 3, custom_id: discord, values: [value ? "on" : "off"] }
        : field.kind === "choice"
          ? { type: 3, custom_id: discord, values: [String(value)] }
          : { type: 4, custom_id: discord, value: String(value) };
const own = (group: GroupId) =>
  groupFields(group).filter(({ field }) => field.group === group);
const _discordName = (field: SectionField) =>
  own(field.group).find((entry) => entry.field === field)?.discord ?? "";

describe("who may edit", () => {
  it("refuses each field to a rank below its editor, on both surfaces", async () => {
    await server(workshop());
    expect(await web(workshop(), manager, "sharpening", { maxSlots: 3 })).toBe(
      EDITOR_REFUSED.admin,
    );
    expect(
      await web(workshop(), manager, "roles", { managerRoleIds: [role] }),
    ).toBe(EDITOR_REFUSED.admin);
    expect(
      await web(workshop(), sharpener, "sharpening", { maxSlots: 3 }),
    ).toBe(EDITOR_REFUSED.admin);
    expect(
      await web(workshop(), sharpener, "sharpening", {
        announcementDaysBefore: 1,
      }),
    ).toBe("");
    expect(
      await web(workshop(), captain, "time", { quietStart: "23:00" }),
    ).toBe(EDITOR_REFUSED.manager);
    expect(
      await web(workshop(), manager, "time", {
        quietStart: "23:00",
        quietEnd: "07:00",
      }),
    ).toBe("");
    // A field a rank cannot see is refused the same whatever value is guessed, so no stored value leaks.
    const { maxSlots } = (await stored(workshop())) as Settings;
    for (const guess of [maxSlots, maxSlots + 1])
      expect(
        await web(workshop(), sharpener, "sharpening", {
          maxSlots: guess,
          announcementDaysBefore: 4,
        }),
      ).toBe(EDITOR_REFUSED.admin);
    expect((await stored(workshop()))?.maxSlots).toBe(maxSlots);
  });
});

describe("administrator roles", () => {
  const adminRole = "100000000000000946";
  const other = "100000000000000947";
  const holder = person("100000000000000305", [adminRole]);
  const owner = person("100000000000000306", [], "8");
  const saved = async () =>
    ((await stored(workshop())) as Settings).administratorRoleIds;

  it("lets an administrator name them and refuses a manager", async () => {
    await server(workshop());
    expect(
      await web(workshop(), manager, "roles", { administratorRoleIds: [role] }),
    ).toBe(EDITOR_REFUSED.admin);
    expect(await saved()).toEqual([]);
    expect(
      await web(workshop(), owner, "roles", {
        administratorRoleIds: [adminRole],
      }),
    ).toBe("");
    expect(await saved()).toEqual([adminRole]);
  });
  it("makes a role holder an administrator who may name more", async () => {
    await server(workshop());
    await web(workshop(), owner, "roles", {
      administratorRoleIds: [adminRole],
    });
    expect(
      await web(workshop(), holder, "roles", {
        administratorRoleIds: [adminRole, other],
      }),
    ).toBe("");
    expect(await saved()).toEqual([adminRole, other]);
  });
  it("refuses a save that removes the only role an administrator holds", async () => {
    await server(workshop());
    await web(workshop(), owner, "roles", {
      administratorRoleIds: [adminRole, other],
    });
    expect(
      await web(workshop(), holder, "roles", { administratorRoleIds: [other] }),
    ).toBe("Keep a role you hold.");
    expect(await saved()).toEqual([adminRole, other]);
    // A Discord administrator may remove any of them.
    expect(
      await web(workshop(), owner, "roles", { administratorRoleIds: [] }),
    ).toBe("");
    expect(await saved()).toEqual([]);
  });
  it("keeps them when a save does not name them", async () => {
    await server(workshop());
    await web(workshop(), owner, "roles", {
      administratorRoleIds: [adminRole],
    });
    await web(workshop(), manager, "roles", { managerRoleIds: [role] });
    await web(workshop(), owner, "roles", { organizerRoleId: role });
    expect(await saved()).toEqual([adminRole]);
    const before = (await stored(workshop())) as Settings;
    const { administratorRoleIds: _omitted, ...older } = before;
    expect(
      validateSettings(older, guildId, new Map(), before).administratorRoleIds,
    ).toEqual([adminRole]);
  });
  it("refuses more than five, duplicates, everyone and a team's role", () => {
    const refuse = (administratorRoleIds: string[], linked = new Map()) =>
      expect(() =>
        validateSettings(
          { ...DEFAULT_SETTINGS, administratorRoleIds },
          guildId,
          linked,
          DEFAULT_SETTINGS,
        ),
      );
    const ids = Array.from({ length: 6 }, (_, i) => `10000000000001000${i}`);
    refuse(ids).toThrow("Choose up to 5 roles from the list.");
    refuse([adminRole, adminRole]).toThrow(
      "Choose up to 5 roles from the list.",
    );
    refuse([guildId]).toThrow("Choose up to 5 roles from the list.");
    refuse([adminRole], new Map([[adminRole, "Blue Team"]])).toThrow(
      "Linked to Blue Team.",
    );
  });
});

describe("a module's section while it is off", () => {
  it("refuses the Teams section and team fields", async () => {
    await server(workshop(), false);
    expect(await web(workshop(), admin, "teams", { autoRollover: true })).toBe(
      MODULE_OFF.team,
    );
    expect(await web(workshop(), admin, "time", { quietStart: "23:00" })).toBe(
      MODULE_OFF.team,
    );
    // Core fields still save.
    expect(
      await web(workshop(), admin, "time", { timeZone: "America/Denver" }),
    ).toBe("");
  });
});

describe("persisted custom ids", () => {
  const DASHBOARD = "/settings";
  const ids: [number, string][] = [
    ...[
      "access",
      "ranks",
      "booking",
      "announcements",
      "equipment",
      "channels",
      "time",
      "teams",
      "modules",
      "section",
      "module:team:off",
      "module:team:off-confirm",
      "module:team:on",
      "module:sharpening:off-confirm",
      "stick-puck",
      "stick-puck:edit",
    ].map((id): [number, string] => [3, `sharpen:settings:${id}`]),
    [3, "sharpen:settings"],
    [5, "sharpen:settings-submit"],
    [5, "sharpen:settings-submit:booking"],
    [5, "sharpen:settings-submit:booking:1a2b"],
    [5, "sharpen:settings-submit:access"],
    [5, "sharpen:settings-submit:stick-puck"],
  ];
  for (const who of [admin, manager, sharpener, captain, player])
    it(`answer ${who.id} with the dashboard link and store nothing`, async () => {
      await server(workshop());
      const before = JSON.stringify([
        await stored(workshop()),
        await runInDurableObject(workshop(), (_, state) =>
          state.storage.kv.get("modules"),
        ),
      ]);
      for (const [type, custom] of ids) {
        const reply = (await workshop().handle(
          asDiscord(who, {
            type: type as 3 | 5,
            data: {
              custom_id: custom,
              values: ["teams"],
              components:
                type === 5
                  ? [
                      {
                        type: 18,
                        component: {
                          type: 4,
                          custom_id: "maxSlots",
                          value: "3",
                        },
                      },
                    ]
                  : undefined,
            },
          }),
        )) as unknown as { type: number; data: { flags: number } };
        const text = JSON.stringify(reply);
        expect(reply.type, custom).toBe(4);
        expect(reply.data.flags & 64, custom).toBe(64);
        expect(text, custom).toContain(says("settings", {}));
        // Whoever may edit a section: an administrator, a manager, or a sharpener (Sharpening posts).
        const mayChange = who !== captain && who !== player;
        expect(text.includes(DASHBOARD), custom).toBe(mayChange);
        expect(text.includes("profile:view"), custom).toBe(!mayChange);
        expect(text, custom).not.toContain("sharpen:settings");
      }
      expect(
        JSON.stringify([
          await stored(workshop()),
          await runInDurableObject(workshop(), (_, state) =>
            state.storage.kv.get("modules"),
          ),
        ]),
      ).toBe(before);
    });
});

describe("team and game controls that left Discord", () => {
  const ids: [number, string, string, string][] = [
    [3, "teams:list", TEAMS_ON_DASHBOARD, "/teams"],
    [3, "teams:new", TEAMS_ON_DASHBOARD, "/teams"],
    [3, "teams:edit", TEAMS_ON_DASHBOARD, "/teams"],
    [5, "teams:save:new", TEAMS_ON_DASHBOARD, "/teams"],
    [5, "teams:save:t1", TEAMS_ON_DASHBOARD, "/teams"],
    [
      3,
      "tm:game:g1:settings",
      "Settings are on the dashboard. Nothing changed",
      "/teams",
    ],
    [
      5,
      "tm:game:g1:settings-submit",
      "Settings are on the dashboard. Nothing changed",
      "/teams",
    ],
  ];
  for (const who of [admin, manager, captain, player])
    it(`answer ${who.id} with the link only for a manager and store nothing`, async () => {
      await server(workshop());
      const snapshot = () =>
        runInDurableObject(workshop(), (_, state) =>
          JSON.stringify([
            state.storage.kv.get("settings"),
            state.storage.sql.exec("SELECT * FROM teams").toArray(),
          ]),
        );
      const before = await snapshot();
      for (const [type, custom, title, path] of ids) {
        const reply = (await workshop().handle(
          asDiscord(who, {
            type: type as 3 | 5,
            data: {
              custom_id: custom,
              values: ["t1"],
              components:
                type === 5
                  ? [
                      {
                        type: 18,
                        component: { type: 4, custom_id: "name", value: "X" },
                      },
                    ]
                  : undefined,
            },
          }),
        )) as unknown as { type: number; data: { flags: number } };
        const text = JSON.stringify(reply);
        expect(reply.type, custom).toBe(4);
        expect(reply.data.flags & 64, custom).toBe(64);
        expect(text, custom).toContain(title);
        expect(text.includes(path), custom).toBe(
          who === admin || who === manager,
        );
        expect(text, custom).not.toContain("teams:");
      }
      expect(await snapshot()).toBe(before);
    });
});

describe("duplicate delivery", () => {
  it("saves a web section once per request id, across a restart", async () => {
    await server(workshop());
    const id = crypto.randomUUID();
    expect(
      await web(workshop(), admin, "sharpening", { maxSlots: 11 }, id),
    ).toBe("");
    // A later save, then the first request delivered again: it does not undo the later one.
    expect(await web(workshop(), admin, "sharpening", { maxSlots: 12 })).toBe(
      "",
    );
    await evictDurableObject(workshop());
    expect(
      await web(workshop(), admin, "sharpening", { maxSlots: 11 }, id),
    ).toBe("");
    expect((await stored(workshop()))?.maxSlots).toBe(12);
  });
});

/** The older whole-settings save, as the web route sends it. */
const old = async (who: Actor, settings: Record<string, unknown>) => {
  const outcome = await workshop().submit(who, guildId, {
    requestId: crypto.randomUUID(),
    action: "settings",
    settings,
  });
  return "error" in outcome ? outcome.error : "";
};
describe("one set of rules", () => {
  it("runs the old settings action through the section rules", async () => {
    await server(workshop(), false);
    expect(await old(admin, { team: { quietStart: "21:30" } })).toBe(
      MODULE_OFF.team,
    );
    expect(await old(manager, { maxSlots: 3 })).toBe(EDITOR_REFUSED.admin);
    expect(await old(admin, { maxSlots: -1 })).not.toBe("");
    await server(workshop());
    expect(
      await old(manager, { team: { quietStart: "22:00", quietEnd: "06:00" } }),
    ).toBe("");
    expect(
      await old(admin, { maxSlots: 5, team: { fetchScope: "schedule" } }),
    ).toBe("");
    expect(await stored(workshop())).toMatchObject({
      maxSlots: 5,
      team: { quietStart: "22:00", fetchScope: "schedule" },
    });
  });
  it("gives each slot field its slot's editor", () => {
    for (const section of SECTIONS)
      for (const field of section.fields)
        if (field.slot)
          expect(field.editor, field.id).toBe(
            (
              SLOT_REGISTRY[field.slot as keyof typeof SLOT_REGISTRY] ??
              ROLE_REGISTRY[field.slot as keyof typeof ROLE_REGISTRY]
            ).editor,
          );
  });
  // One server per rank, put back as seeded before each field: an earlier save may move a rank's role or set the value. A server per field started over a hundred of them.
  for (const who of [admin, manager, sharpener, captain])
    it(`lets ${who.id} change exactly the fields its editor allows`, async () => {
      const stub = namespace().getByName(`rank-${who.id}`);
      await server(stub);
      const seeded = (await stored(stub)) as Settings;
      const access = computeAccess(who, seeded, true);
      let checked = 0;
      for (const section of SECTIONS)
        for (const field of section.fields) {
          if (field.kind === "messages" || good(field) === undefined) continue;
          await runInDurableObject(stub, (_, state) => {
            state.storage.kv.put("settings", seeded);
          });
          const answer = await web(stub, who, section.id, {
            [field.id]: good(field),
          });
          const visible = viewableFields(access).some(
            (entry) => entry.field === field,
          );
          expect(
            answer === "",
            `${who.id} ${section.id}.${field.id}: ${answer}`,
          ).toBe(visible && mayEdit(field.editor, access));
          checked++;
        }
      expect(checked).toBeGreaterThan(10);
    });
});

describe("what a rank sees", () => {
  it("reads a sharpener exactly the fields viewableFields gives them", async () => {
    await server(workshop());
    const read = await workshop().settingsRead(sharpener, guildId);
    const settings = await stored(workshop());
    const access = computeAccess(sharpener, settings as Settings, true);
    expect(Object.keys(read.settings).sort()).toEqual(
      viewableFields(access)
        .map(({ field }) => field.id)
        .sort(),
    );
  });
  it("includes the schedule clock only for operators and organizers who can schedule", async () => {
    await server(workshop());
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("settings", {
        ...state.storage.kv.get<Settings>("settings"),
        organizerRoleId: role,
        slotMinutes: 9,
        bookingCloseMinutes: 35,
      });
    });
    const clock = { slotMinutes: 9, bookingCloseMinutes: 35 };
    const both = await workshop().sharpenerDashboard({
      ...sharpener,
      roles: [sharpenerRole, role],
    });
    const organizer = await workshop().schedulingView({
      ...player,
      roles: [role],
    });
    for (const { settings } of [both, organizer]) {
      expect(settings).toMatchObject(clock);
      expect(settings).not.toHaveProperty("organizerRoleId");
      expect(settings).not.toHaveProperty("managerRoleIds");
    }
    expect(organizer.sessions).toEqual([]);
    expect(organizer.hollows).toEqual([]);
  });

  it("reads a sharpener no stored value outside viewableFields and the operating numbers", async () => {
    await server(workshop());
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.kv.put("settings", {
        ...state.storage.kv.get<Settings>("settings"),
        organizerRoleId: role,
        bookingRoleId: role,
        announcementsChannelId: channelId,
        slotMinutes: 9,
        offerHoldDays: 21,
      });
    });
    const read = await workshop().sharpenerDashboard(sharpener, guildId);
    const own = read.settings as unknown as Record<string, unknown>;
    for (const key of [
      "managerRoleIds",
      "captainRoleId",
      "alternateRoleId",
      "organizerRoleId",
      "bookingRoleId",
      "announcementsChannelId",
      "slotMinutes",
      "bookingCloseMinutes",
      "team",
      "offerHoldDays",
    ])
      expect(own).not.toHaveProperty(key);
    expect(Object.keys(own).sort()).toEqual(
      [
        "announcementChannelId",
        "announcementDaysBefore",
        "cyclesPerBlade",
        "lowRingPercent",
        "maxSlots",
        "priorityRoleId",
        "timeZone",
      ].sort(),
    );
    // Nothing of the manager's reads comes with it; the pages' own data does.
    for (const key of [
      "messageDefaults",
      "teamModule",
      "own",
      "actor",
      "panels",
    ])
      expect(read).not.toHaveProperty(key);
    expect(read.equipment).toEqual({ epoch: expect.any(Number) });
    for (const key of [
      "hollows",
      "sessions",
      "requests",
      "ringHistory",
      "people",
      "stats",
      "enabledModules",
    ])
      expect(read).toHaveProperty(key);
    const settings = await stored(workshop());
    const access = computeAccess(sharpener, settings as Settings, true);
    for (const { field } of viewableFields(access)) {
      const value = valueAt(settings, field.path ?? field.id);
      if (value !== undefined) expect(own[field.id]).toEqual(value);
    }
    const managed = await workshop().dashboard(admin, guildId);
    expect(managed.settings.managerRoleIds).toEqual([managerRole]);
    expect(managed.settings.bookingRoleId).toBe(role);
  });
});

describe("a stale save", () => {
  it("is refused on both surfaces when another editor saved first", async () => {
    await server(workshop());
    const maxSlots = 6;
    expect(await web(workshop(), admin, "sharpening", { maxSlots })).toBe("");
    // A second editor saves while the first still has the form open.
    expect(
      await web(workshop(), manager, "time", {
        quietStart: "21:00",
        quietEnd: "05:00",
      }),
    ).toBe("");
    expect(
      await web(workshop(), admin, "sharpening", { maxSlots: maxSlots + 2 }),
    ).toBe("");
    expect(
      await web(workshop(), admin, "sharpening", { maxSlots: 4 }, undefined, {
        maxSlots,
      }),
    ).toBe(SETTINGS_STALE);
    expect((await stored(workshop()))?.maxSlots).toBe(maxSlots + 2);
    // A save based on what is stored goes through.
    expect(
      await web(workshop(), admin, "sharpening", { maxSlots: 4 }, undefined, {
        maxSlots: maxSlots + 2,
      }),
    ).toBe("");
  });
  it("covers a section's own values the same way", async () => {
    await server(workshop());
    expect(await web(workshop(), admin, "ice-times", { postHour: 20 })).toBe(
      "",
    );
    expect(
      await web(workshop(), admin, "ice-times", { postHour: 22 }, undefined, {
        postHour: 18,
      }),
    ).toBe(SETTINGS_STALE);
    expect(
      await web(workshop(), admin, "ice-times", { postHour: 22 }, undefined, {
        postHour: 20,
      }),
    ).toBe("");
  });
});

describe("an Ice times save from the web", () => {
  it("is read back as saved, in the same read that says what people receive", async () => {
    await server(workshop());
    const values = {
      area: "seattle",
      channelId,
      groups: ["drop-in:youth", "stick-puck:female"],
      postDay: 5,
      postHour: 9,
    };
    expect(await web(workshop(), admin, "ice-times", values)).toBe("");
    const read = await workshop().settingsRead(admin, guildId);
    const own = (read as { own: Record<string, Record<string, unknown>> }).own[
      "ice-times"
    ];
    expect(own).toMatchObject({ ...values, groups: expect.any(Array) });
    expect([...((own?.groups ?? []) as string[])].sort()).toEqual(
      [...values.groups].sort(),
    );
    expect(own?.receives).toEqual(expect.any(Array));
    expect(own?.postTimeLabel).toEqual(expect.any(String));
    // Clearing an optional field saves it as unset.
    expect(await web(workshop(), admin, "ice-times", { channelId: "" })).toBe(
      "",
    );
    const after = await workshop().settingsRead(admin, guildId);
    expect(
      (after as { own: Record<string, Record<string, unknown>> }).own[
        "ice-times"
      ]?.channelId,
    ).toBeNull();
  });
});

describe("a page save", () => {
  const across = { maxSlots: 8, announcementDaysBefore: 5, cyclesPerBlade: 7 };
  it("writes the fields of every group of the page in one request", async () => {
    await server(workshop());
    const opened = (await workshop().storedSettings()) as Record<
      string,
      unknown
    >;
    expect(
      await web(
        workshop(),
        admin,
        "sharpening",
        across,
        undefined,
        Object.fromEntries(Object.keys(across).map((id) => [id, opened[id]])),
      ),
    ).toBe("");
    expect(await stored(workshop())).toMatchObject(across);
  });
  it("writes none of it when one value is refused or one base is stale", async () => {
    await server(workshop());
    const opened = (await workshop().storedSettings()) as Record<
      string,
      unknown
    >;
    const before = await stored(workshop());
    expect(
      await web(workshop(), admin, "sharpening", {
        ...across,
        cyclesPerBlade: -1,
      }),
    ).not.toBe("");
    expect(await stored(workshop())).toEqual(before);
    expect(
      await web(workshop(), admin, "sharpening", across, undefined, {
        maxSlots: Number(opened.maxSlots) + 1,
        announcementDaysBefore: opened.announcementDaysBefore,
      }),
    ).toBe(SETTINGS_STALE);
    expect(await stored(workshop())).toEqual(before);
  });
});

describe("a sharpener's page save", () => {
  it("writes their own field and refuses the whole save when one is not theirs", async () => {
    await server(workshop());
    expect(
      await web(workshop(), sharpener, "sharpening", {
        announcementDaysBefore: 4,
      }),
    ).toBe("");
    expect(await stored(workshop())).toMatchObject({
      announcementDaysBefore: 4,
    });
    const before = await stored(workshop());
    expect(
      await web(workshop(), sharpener, "sharpening", {
        announcementDaysBefore: 6,
        cyclesPerBlade: 9,
      }),
    ).not.toBe("");
    expect(await stored(workshop())).toEqual(before);
  });
});

describe("Section order", () => {
  it("lists Teams before Sharpening", async () => {
    const at = (list: string[], name: string) => list.indexOf(name);
    const sections = SECTIONS.map(({ id }) => id);
    expect(at(sections, "teams")).toBeLessThan(at(sections, "sharpening"));
    const names = Object.values(SECTION_NAMES);
    expect(at(names, SECTION_NAMES.teams)).toBeLessThan(
      at(names, SECTION_NAMES.sharpening),
    );
    const groups = Object.keys(SETTING_GROUP_NAMES);
    expect(at(groups, "teams")).toBeLessThan(at(groups, "booking"));
  });
});

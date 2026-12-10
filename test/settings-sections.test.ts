import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  EDITOR_REFUSED,
  MODULE_OFF,
  ROLE_SLOT_COPY,
  SECTION_NAMES,
  SETTING_GROUP_NAMES,
  SETTINGS_STALE,
  SLOT_COPY,
  SLOT_ROLE_REFUSED,
} from "../src/copy";
import { computeAccess } from "../src/core/access";
import { ROLE_REGISTRY, SLOT_REGISTRY } from "../src/core/module-registry";
import {
  GROUP_IDS,
  type GroupId,
  groupFields,
  mayEdit,
  SECTIONS,
  type SectionField,
  type SectionId,
  viewableFields,
  WEB_ONLY,
} from "../src/core/sections";
import type { Interaction, ModalComponent } from "../src/protocol";
import type { Actor, Settings } from "../src/settings";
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
  restore = useTeamModule(teamModule);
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
  });
}
const stored = (stub: Stub) =>
  runInDurableObject(stub, (_, state) =>
    state.storage.kv.get<Settings>("settings"),
  );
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
const modal = (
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
const press = (who: Actor, custom: string) =>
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
const bad = (field: SectionField) =>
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
const component = (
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
const discordName = (field: SectionField) =>
  own(field.group).find((entry) => entry.field === field)?.discord ?? "";

describe("each section saves the same from the web and from Discord", () => {
  // Iterates the registry: a new group or field cannot skip parity.
  for (const group of GROUP_IDS)
    it(`the ${group} group`, async () => {
      const fields = own(group);
      expect(fields.length).toBeGreaterThan(0);
      const viaWeb = namespace().getByName(`parity-${group}`);
      await server(viaWeb);
      await server(workshop());
      const { section } = fields[0] as (typeof fields)[number];
      const values = Object.fromEntries(
        fields.map(({ field }) => [field.id, good(field)]),
      );
      expect(await web(viaWeb, admin, section, values)).toBe("");
      const reply = await workshop().handle(
        modal(
          admin,
          `sharpen:settings-submit:${group}`,
          fields.map(({ field, discord }) => [
            discord,
            component(field, discord, good(field)),
          ]),
        ),
      );
      expect(JSON.stringify(reply)).not.toContain("error");
      const [fromWeb, fromDiscord] = [
        await stored(viaWeb),
        await stored(workshop()),
      ];
      expect(fromDiscord).toEqual(fromWeb);
      for (const { field } of fields)
        expect(JSON.stringify(fromWeb), `${group}.${field.id} saved`).toContain(
          JSON.stringify(good(field)).replace(/^\[|\]$/g, ""),
        );
      // The same refusal for the same bad input.
      for (const { field } of fields) {
        const value = bad(field);
        if (value === undefined) continue;
        const refusal = await web(viaWeb, admin, section, {
          [field.id]: value,
        });
        expect(refusal, `${group}.${field.id} refused`).not.toBe("");
        const answer = await workshop().handle(
          modal(admin, `sharpen:settings-submit:${group}`, [
            [discordName(field), component(field, discordName(field), value)],
          ]),
        );
        expect(JSON.stringify(answer)).toContain(
          JSON.stringify(refusal).slice(1, -1).replace(/\.$/, ""),
        );
      }
      expect(await stored(workshop())).toEqual(await stored(viaWeb));
    });
});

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
    // Discord: the same rule on the modal submit, and no modal of fields the reader may not change.
    const answer = await workshop().handle(
      modal(manager, "sharpen:settings-submit:booking", [
        ["maxSlots", { type: 4, custom_id: "maxSlots", value: "3" }],
      ]),
    );
    expect(JSON.stringify(answer)).toContain(EDITOR_REFUSED.admin.slice(0, -1));
    expect(
      JSON.stringify(
        await workshop().handle(press(sharpener, "sharpen:settings:booking")),
      ),
    ).toContain(EDITOR_REFUSED.admin.slice(0, -1));
    expect(
      await workshop().handle(
        press(sharpener, "sharpen:settings:announcements"),
      ),
    ).toMatchObject({
      type: 9,
      data: {
        custom_id: expect.stringMatching(
          /^sharpen:settings-submit:announcements:/,
        ),
      },
    });
    expect((await stored(workshop()))?.maxSlots).toBe(maxSlots);
  });
});

describe("a module's section while it is off", () => {
  it("refuses the Teams section and team fields, with a control to open settings", async () => {
    await server(workshop(), false);
    expect(await web(workshop(), admin, "teams", { autoRollover: true })).toBe(
      MODULE_OFF.team,
    );
    expect(await web(workshop(), admin, "time", { quietStart: "23:00" })).toBe(
      MODULE_OFF.team,
    );
    const answer = JSON.stringify(
      await workshop().handle(press(admin, "sharpen:settings:teams")),
    );
    expect(answer).toContain(MODULE_OFF.team);
    expect(answer).toContain("sharpen:settings:modules");
    // Core fields still save.
    expect(
      await web(workshop(), admin, "time", { timeZone: "America/Denver" }),
    ).toBe("");
  });
});

describe("persisted custom ids", () => {
  it("open and save the old access, ranks, booking, announcements and equipment forms", async () => {
    await server(workshop());
    for (const group of [
      "access",
      "ranks",
      "booking",
      "announcements",
      "equipment",
    ])
      expect(
        await workshop().handle(press(admin, `sharpen:settings:${group}`)),
      ).toMatchObject({
        type: 9,
        data: {
          custom_id: expect.stringMatching(
            new RegExp(`^sharpen:settings-submit:${group}:[0-9a-z]+$`),
          ),
        },
      });
    // An old Booking form carried the time zone; an old Announcements form the sessions channel.
    await workshop().handle(
      modal(admin, "sharpen:settings-submit:booking", [
        [
          "timeZone",
          { type: 4, custom_id: "timeZone", value: "America/Denver" },
        ],
        ["slotMinutes", { type: 4, custom_id: "slotMinutes", value: "8" }],
      ]),
    );
    await workshop().handle(
      modal(admin, "sharpen:settings-submit:announcements", [
        ["channel", { type: 8, custom_id: "channel", values: [channelId] }],
        ["days", { type: 3, custom_id: "days", values: ["1"] }],
      ]),
    );
    expect(await stored(workshop())).toMatchObject({
      timeZone: "America/Denver",
      slotMinutes: 8,
      announcementChannelId: channelId,
      announcementDaysBefore: 1,
    });
  });
  it("moves between sections with the select, starting with Modules", async () => {
    await server(workshop());
    const card = JSON.stringify(
      await workshop().handle(
        asDiscord(admin, { type: 2, data: { name: "sharpen-settings" } }),
      ),
    );
    expect(card).toContain('"value":"switches"');
    expect(card).toContain("sharpen:settings:ranks");
    const sharpening = await workshop().handle(
      asDiscord(admin, {
        type: 3,
        data: {
          custom_id: "sharpen:settings:section",
          values: ["sharpening"],
        },
      }),
    );
    expect(sharpening).toMatchObject({ type: 7 });
    expect(JSON.stringify(sharpening)).toContain("sharpen:settings:booking");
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
  it("saves a Discord modal once per interaction", async () => {
    await server(workshop());
    const submit = modal(admin, "sharpen:settings-submit:booking", [
      ["maxSlots", { type: 4, custom_id: "maxSlots", value: "13" }],
    ]);
    const first = await workshop().handle(submit);
    await web(workshop(), admin, "sharpening", { maxSlots: 14 });
    expect(await workshop().handle(submit)).toEqual(first);
    expect((await stored(workshop()))?.maxSlots).toBe(14);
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
const select = (who: Actor, value: string) =>
  asDiscord(who, {
    type: 3,
    data: { custom_id: "sharpen:settings:section", values: [value] },
  });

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
  it("puts every field on Discord, or names it web-only", () => {
    const onDiscord = new Set(
      GROUP_IDS.flatMap((group) =>
        groupFields(group)
          .filter((entry) => entry.discord)
          .map(({ field }) => field.id),
      ),
    );
    for (const section of SECTIONS)
      for (const field of section.fields)
        expect(
          onDiscord.has(field.id) || WEB_ONLY.includes(field.id),
          field.id,
        ).toBe(true);
  });
  it("lets each rank change exactly the fields its editor allows", async () => {
    for (const who of [admin, manager, sharpener, captain])
      for (const section of SECTIONS)
        for (const field of section.fields) {
          if (field.kind === "messages" || good(field) === undefined) continue;
          // A fresh server per field: an earlier save may move a rank's role or set the value.
          const stub = namespace().getByName(`rank-${who.id}-${field.id}`);
          await server(stub);
          const access = computeAccess(
            who,
            (await stored(stub)) as Settings,
            true,
          );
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
        }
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
  it("shows tools and the dashboard only to sharpeners, and Stick and Puck only to its editor", async () => {
    await server(workshop());
    await runInDurableObject(workshop(), (_, state) =>
      state.storage.kv.put("modules", {
        team: { on: true, at: 0, by: "test" },
        sharpening: { on: true, at: 0, by: "test" },
        "stick-puck": { on: true, at: 0, by: "test" },
      }),
    );
    const asManager = JSON.stringify(
      await workshop().handle(select(manager, "sharpening")),
    );
    expect(asManager).toContain("sharpen:settings:section");
    expect(asManager).not.toContain("hollows:manage");
    expect(asManager).not.toContain("Open dashboard");
    expect(asManager).not.toContain("sharpen:equipment");
    expect(
      JSON.stringify(await workshop().handle(select(manager, "channels"))),
    ).not.toContain("sharpen:settings:stick-puck");
    expect(
      JSON.stringify(await workshop().handle(select(admin, "channels"))),
    ).toContain("sharpen:settings:stick-puck");
    const asSharpener = JSON.stringify(
      await workshop().handle(select(sharpener, "sharpening")),
    );
    expect(asSharpener).toContain("hollows:manage");
    expect(asSharpener).toContain("Open dashboard");
    expect(asSharpener).not.toContain("sharpen:equipment");
  });
  it("refuses a section to someone who may not open it", async () => {
    await server(workshop());
    expect(
      JSON.stringify(await workshop().handle(select(captain, "roles"))),
    ).toContain("Only a manager can open this");
  });
});

describe("a stale save", () => {
  it("is refused on both surfaces when another editor saved first", async () => {
    await server(workshop());
    const maxSlots = 6;
    expect(await web(workshop(), admin, "sharpening", { maxSlots })).toBe("");
    const form = (await workshop().handle(
      press(admin, "sharpen:settings:booking"),
    )) as unknown as { data: { custom_id: string } };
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
    const answer = JSON.stringify(
      await workshop().handle(
        modal(admin, form.data.custom_id, [
          ["maxSlots", { type: 4, custom_id: "maxSlots", value: "3" }],
        ]),
      ),
    );
    expect(answer).toContain(SETTINGS_STALE.slice(0, -1));
    expect(answer).toContain('"custom_id":"sharpen:settings:booking"');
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
});

describe("Discord cards", () => {
  it("carries the section select on Modules, Stick and Puck and every section", async () => {
    await server(workshop());
    for (const value of ["switches", ...SECTIONS.map(({ id }) => id)])
      expect(
        JSON.stringify(await workshop().handle(select(admin, value))),
        value,
      ).toContain("sharpen:settings:section");
    expect(
      JSON.stringify(
        await workshop().handle(press(admin, "sharpen:settings:stick-puck")),
      ),
    ).toContain("sharpen:settings:section");
  });
  it("answers a refused submit with Edit for its section and the select", async () => {
    await server(workshop());
    const answer = JSON.stringify(
      await workshop().handle(
        modal(admin, "sharpen:settings-submit:booking", [
          ["maxSlots", { type: 4, custom_id: "maxSlots", value: "-1" }],
        ]),
      ),
    );
    expect(answer).toContain('"custom_id":"sharpen:settings:booking"');
    expect(answer).toContain("sharpen:settings:section");
  });
  it("refuses a managed role picked in a modal", async () => {
    await server(workshop());
    const bot = nextId();
    const answer = await workshop().handle(
      asDiscord(admin, {
        type: 5,
        data: {
          custom_id: "sharpen:settings-submit:access",
          components: [
            {
              type: 18,
              component: { type: 6, custom_id: "operator", values: [bot] },
            },
          ],
          resolved: { roles: { [bot]: { id: bot, managed: true } } },
        },
      }),
    );
    expect(JSON.stringify(answer)).toContain(SLOT_ROLE_REFUSED.slice(0, -1));
    expect((await stored(workshop()))?.operatorRoleId).toBe(sharpenerRole);
  });
  it("says in each slot's modal field what it receives or grants", async () => {
    await server(workshop());
    for (const group of ["channels", "ranks", "access"]) {
      const form = JSON.stringify(
        await workshop().handle(press(admin, `sharpen:settings:${group}`)),
      );
      for (const { field } of own(group as GroupId))
        if (field.kind === "channel")
          expect(form).toContain(
            SLOT_COPY[field.slot as keyof typeof SLOT_COPY].receives,
          );
        else if (field.kind === "role" || field.kind === "roles")
          expect(form).toContain(
            ROLE_SLOT_COPY[field.slot as keyof typeof ROLE_SLOT_COPY].grants,
          );
    }
    const booking = (await workshop().handle(
      press(admin, "sharpen:settings:booking"),
    )) as unknown as { data: { components: { description?: string }[] } };
    expect(booking.data.components.every((c) => !c.description)).toBe(true);
  });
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
    await server(workshop());
    const modules = JSON.stringify(
      await workshop().handle(select(admin, "switches")),
    );
    expect(modules.indexOf("Team management")).toBeLessThan(
      modules.indexOf("Sharpening"),
    );
  });
});

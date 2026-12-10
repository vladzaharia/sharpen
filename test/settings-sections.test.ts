import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EDITOR_REFUSED, MODULE_OFF } from "../src/copy";
import {
  GROUP_IDS,
  type GroupId,
  groupFields,
  type SectionField,
  type SectionId,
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
) => {
  const outcome = await stub.submitSettings(
    who,
    guildId,
    { action: "settings-section", requestId, section, values },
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
    // A sharpener may save a panel that carries an administrator's field as it stands.
    const { maxSlots } = (await stored(workshop())) as Settings;
    expect(
      await web(workshop(), sharpener, "sharpening", {
        maxSlots,
        announcementDaysBefore: 4,
      }),
    ).toBe("");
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
      data: { custom_id: "sharpen:settings-submit:announcements" },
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
        data: { custom_id: `sharpen:settings-submit:${group}` },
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

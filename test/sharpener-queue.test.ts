import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  action,
  admin,
  creation,
  guildId,
  interaction,
  nextId,
  registeredHandle,
  registerPlayer,
  userId,
  workshop,
} from "./helpers";
import { outbound } from "./setup";

beforeEach(() => {
  vi.setSystemTime(new Date("2030-01-01T20:00:00Z"));
  outbound.mockImplementation(async () =>
    Response.json({ id: nextId(), guild_id: guildId, type: 0 }),
  );
});

const operator = {
  ...admin,
  id: nextId(),
  permissions: "0",
  roles: [nextId()],
};
const stored = <T extends Record<string, SqlStorageValue>>(query: string) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.sql.exec<T>(query).toArray(),
  );
const ring = async (id: string) =>
  (
    await stored<{ cycles_used: number }>(
      `SELECT cycles_used FROM hollows WHERE id = '${id}'`,
    )
  )[0]?.cycles_used ?? 0;
const usage = () => stored("SELECT id FROM usage_log");

async function club(...hollows: string[]) {
  const event = creation(8);
  await registeredHandle(event);
  await workshop().mutate(admin, guildId, {
    action: "settings",
    requestId: crypto.randomUUID(),
    settings: { operatorRoleId: operator.roles[0] },
  });
  const players: string[] = [];
  for (const [at, hollow] of hollows.entries()) {
    const id = at ? nextId() : userId;
    await registerPlayer(id, hollow);
    await registeredHandle(action(event.id, "book", id, hollow));
    players.push(id);
  }
  return { session: event.id, players };
}
/** Presses as the sharpener and returns what they were shown. */
async function press(custom_id: string, data: Record<string, unknown> = {}) {
  const input = interaction({
    type: 3,
    member: {
      user: { id: operator.id, username: "Sharpener" },
      roles: operator.roles,
      permissions: "0",
    },
    data: { custom_id, ...data },
  });
  await registeredHandle(input);
  const [reply] = await stored<{ response: string }>(
    `SELECT response FROM replies WHERE id = '${input.id}'`,
  );
  return reply?.response ?? "";
}

describe("the sharpener's queue", () => {
  it("counts no ring use for a reservation", async () => {
    await club("radius-1_2", "radius-1_2");
    expect(await usage()).toEqual([]);
    expect(await ring("radius-1_2")).toBe(0);
  });

  it("counts a pair once when it is confirmed twice at once", async () => {
    const { session, players } = await club("radius-1_2", "radius-1_2");
    const done = `sharpen:done:${session}:${players[0]}`;
    await Promise.all([press(done), press(done)]);
    expect(await usage()).toHaveLength(1);
    expect(await ring("radius-1_2")).toBe(8);
  });

  it("refuses a pair confirmed by somebody who is no sharpener", async () => {
    const { session, players } = await club("radius-1_2");
    const answer = await registeredHandle(
      interaction({
        type: 3,
        data: { custom_id: `sharpen:done:${session}:${players[0]}` },
      }),
    );
    expect(JSON.stringify(answer)).toContain(
      "Only sharpeners can confirm a pair. Nothing was saved",
    );
    expect(await usage()).toEqual([]);
  });

  it("puts the ring's count back on Undo", async () => {
    const { session, players } = await club("radius-1_2");
    await press(`sharpen:done:${session}:${players[0]}`);
    const [row] = await stored<{ completed_at: number }>(
      "SELECT completed_at FROM reservations",
    );
    const shown = await press(
      `sharpen:undo:${session}:${players[0]}:${row?.completed_at}`,
    );
    expect(await ring("radius-1_2")).toBe(0);
    expect(shown).toContain("is back on the list");
  });

  it("says a ring change before the pair that needs it", async () => {
    const { session, players } = await club("radius-1_2", "radius-5_8");
    const after = await press(`sharpen:done:${session}:${players[0]}`);
    expect(after).toContain("Change to 5/8″");
    expect(after).toContain(`sharpen:ringon:${session}:radius-5_8`);
    expect(after).not.toContain(`sharpen:done:${session}:${players[1]}`);
    const changed = await press(`sharpen:ringon:${session}:radius-5_8`);
    expect(changed).toContain(`sharpen:done:${session}:${players[1]}`);
    expect(await usage()).toHaveLength(1);
  });

  it("puts a Walk-in beside the pairs on its hollow and keeps booked order", async () => {
    const { session, players } = await club("radius-1_2", "radius-5_8");
    const guest = nextId();
    await registerPlayer(guest, "radius-1_2");
    await workshop().submitProfile(operator, {
      requestId: crypto.randomUUID(),
      action: "walkin-add",
      sessionId: session,
      profileId: guest,
      hollow: "radius-1_2",
    });
    const roster = await workshop().eventRoster(operator, session);
    expect(roster?.order).toEqual([players[0], guest, players[1]]);
  });

  it("asks whose slot when several wait, then asks about that one", async () => {
    const { session, players } = await club("radius-1_2", "radius-1_2");
    const asked = interaction({
      type: 3,
      member: {
        user: { id: operator.id, username: "Sharpener" },
        roles: operator.roles,
        permissions: "0",
      },
      data: {
        custom_id: `sharpen:bench-more:${session}`,
        values: ["drop"],
      },
    });
    expect(JSON.stringify(await registeredHandle(asked))).toContain(
      "Whose slot",
    );
    const input = interaction({
      type: 5,
      member: {
        user: { id: operator.id, username: "Sharpener" },
        roles: operator.roles,
        permissions: "0",
      },
      data: {
        custom_id: `sharpen:drop:${session}`,
        components: [
          {
            type: 18,
            component: {
              type: 3,
              custom_id: "player",
              values: [players[1] as string],
            },
          },
        ],
      },
    });
    await registeredHandle(input);
    const [reply] = await stored<{ response: string }>(
      `SELECT response FROM replies WHERE id = '${input.id}'`,
    );
    expect(reply?.response).toContain(
      `sharpen:confirm-drop:${session}:${players[1]}:1`,
    );
  });

  it("asks at once when one slot waits", async () => {
    const { session, players } = await club("radius-1_2");
    const asked = await press(`sharpen:bench-more:${session}`, {
      values: ["drop"],
    });
    expect(asked).toContain(`sharpen:confirm-drop:${session}:${players[0]}:0`);
  });

  it("answers a hollow request once and tells its player", async () => {
    const { players } = await club("radius-1_2");
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO requests (user_id, hollow_id, note, created_at) VALUES (?, 'radius-5_16', 'Only for the tournament', 7)",
        players[0],
      );
    });
    const list = await registeredHandle(
      interaction({
        type: 3,
        member: {
          user: { id: operator.id, username: "Sharpener" },
          roles: operator.roles,
          permissions: "0",
        },
        data: { custom_id: "hollows:requests" },
      }),
    );
    expect(JSON.stringify(list)).toContain("1 person wants 5/16″");
    const done = `hollows:done:${players[0]}:radius-5_16:7`;
    expect(await press(done)).toContain("No hollow requests");
    expect(await press(done)).toContain("No hollow requests");
    expect(await stored("SELECT * FROM requests")).toEqual([]);
    expect(
      await stored("SELECT id FROM notices WHERE id LIKE 'request-resolved:%'"),
    ).toHaveLength(1);
  });

  it("asks why before a request is dismissed, and the player reads it", async () => {
    const { players } = await club("radius-1_2");
    const player = players[0] as string;
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO requests VALUES (?, 'radius-5_16', '', 7)",
        player,
      );
    });
    const dismiss = `hollows:dismiss:${player}:radius-5_16:7`;
    const as = (roles: string[], type: 3 | 5, reason?: string) =>
      registeredHandle(
        interaction({
          type,
          member: {
            user: { id: operator.id, username: "Sharpener" },
            roles,
            permissions: "0",
          },
          data: {
            custom_id: dismiss,
            ...(reason !== undefined && {
              components: [
                {
                  type: 18,
                  component: { type: 4, custom_id: "reason", value: reason },
                },
              ],
            }),
          },
        }),
      );
    const waiting = () => stored("SELECT * FROM requests");
    // The form alone answers nothing, and it is the sharpener's only.
    expect(await as(operator.roles, 3)).toMatchObject({
      type: 9,
      data: { custom_id: dismiss },
    });
    await as([], 3);
    await as([], 5, "No");
    await as(operator.roles, 5, "x".repeat(201));
    expect(await waiting()).toHaveLength(1);
    await as(operator.roles, 5, "Worn out, *new* in <@&1> January");
    expect(await waiting()).toEqual([]);
    const notices = () =>
      stored<{ message: string }>(
        "SELECT message FROM notices WHERE id LIKE 'request-dismissed:%'",
      );
    const [notice] = await notices();
    expect(notice?.message).toContain("Worn out");
    expect(notice?.message).not.toContain("*new*");
    expect(notice?.message).not.toContain("<@&1>");
    expect(notice?.message).toContain(`sharpen:dm:${guildId}:-:request`);
    // Pressed again on an old list, it is gone: no form, and nothing is sent twice.
    expect(await as(operator.roles, 3)).not.toMatchObject({ type: 9 });
    expect(await notices()).toHaveLength(1);
  });

  it("says once that a requested hollow is here when it is done and on a ring", async () => {
    const { players } = await club("radius-1_2");
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "INSERT INTO requests VALUES (?, 'radius-1_2', '', 7)",
        players[0] as string,
      );
    });
    await press(`hollows:done:${players[0]}:radius-1_2:7`);
    const told = await stored<{ message: string }>(
      "SELECT message FROM notices WHERE id LIKE 'request%'",
    );
    expect(told).toHaveLength(1);
    expect(told[0]?.message).toContain("1/2″ is here");
  });

  it("offers the hollows on rings first to a Walk-in", async () => {
    const { session } = await club("radius-1_2");
    const form = await registeredHandle(
      interaction({
        type: 3,
        member: {
          user: { id: operator.id, username: "Sharpener" },
          roles: operator.roles,
          permissions: "0",
        },
        data: { custom_id: `sharpen:walkin:${session}` },
      }),
    );
    const offered = [
      ...JSON.stringify(form).matchAll(
        /"value":"((?:radius|fire)-[^"]+)"[^}]*?(On a ring)?[^}]*\}/g,
      ),
    ].map((one) => one[0].includes("On a ring"));
    expect(offered.length).toBeGreaterThan(10);
    expect(offered[0]).toBe(true);
    expect(offered.lastIndexOf(true)).toBeLessThan(offered.indexOf(false));
  });

  it("reads a day and a time as typed, and refuses a day there is none of", async () => {
    await club();
    const sharpener = {
      user: { id: operator.id, username: "Sharpener" },
      roles: operator.roles,
      permissions: "8",
    };
    const submit = async (date: string, time: string) => {
      await registeredHandle(
        interaction({
          type: 3,
          member: sharpener,
          data: { custom_id: "sharpen:new" },
        }),
      );
      return JSON.stringify(
        await registeredHandle(
          interaction({
            type: 5,
            member: sharpener,
            data: {
              custom_id: "sharpen:create",
              components: Object.entries({
                date,
                time,
                description: "Ice Owls vs Wolves",
                slots: "8",
                post_days_before: "2",
              }).map(([custom_id, value]) => ({
                type: 18,
                component:
                  custom_id === "post_days_before"
                    ? { type: 3, custom_id, values: [value] }
                    : { type: 4, custom_id, value },
              })),
            },
          }),
        ),
      );
    };
    await submit("Dec 31, 2030", "7:00 PM");
    expect(
      await stored(
        "SELECT json_extract(config, '$.startsAt') AS at FROM sessions ORDER BY at DESC LIMIT 1",
      ),
    ).toEqual([{ at: Date.parse("2031-01-01T03:00:00Z") / 1000 }]);
    const made = await stored("SELECT id FROM sessions");
    expect(await submit("Dec 32", "7:00 PM")).toContain(
      "Dec 32, 7:00 PM” is not a date and time",
    );
    expect(await submit("Nov 3, 2030", "1:30 AM")).toContain("ambiguous");
    expect(await stored("SELECT id FROM sessions")).toEqual(made);
  });

  it("counts the statistics from the work on record", async () => {
    const { session, players } = await club("radius-1_2", "radius-1_2");
    const see = async (custom_id: string, values?: string[]) =>
      JSON.stringify(
        await registeredHandle(
          interaction({
            type: 3,
            member: {
              user: { id: operator.id, username: "Sharpener" },
              roles: operator.roles,
              permissions: "0",
            },
            data: { custom_id, values },
          }),
        ),
      );
    expect(await see("sharpen:stats:overview")).toContain("No sharpenings yet");
    for (const [slot, profileId] of players.entries())
      await workshop().mutate(admin, guildId, {
        action: "complete",
        requestId: crypto.randomUUID(),
        sessionId: session,
        slot,
        profileId,
        actualHollow: "radius-1_2",
        pairs: 1,
        cyclesPerBlade: 4,
      });
    const overview = await see("sharpen:stats:overview");
    expect(overview).toContain("2 pairs sharpened");
    expect(overview).toContain("Since January");
    expect(overview).toContain("**Cycles:** 16");
    expect(overview).toContain("**Skaters:** 2");
    expect(await see("sharpen:stats:hollows")).toContain(
      "1/2″ does most of the work",
    );
    expect(await see("sharpen:stats:people")).toContain("had the most, 1 pair");
    expect(await see("sharpen:stats:member", [players[0] ?? ""])).toContain(
      "**Reserved:** 1",
    );
  });

  it("shows sweater numbers and what became of the settled pairs", async () => {
    const { session, players } = await club("radius-1_2", "radius-1_2");
    await stored(
      `UPDATE people SET number = '17' WHERE id IN (SELECT person_id FROM profiles WHERE discord_id = '${players[1]}')`,
    );
    const after = await press(`sharpen:done:${session}:${players[0]}`);
    expect(after).toContain(" #17");
    expect(after).not.toContain(" #<");
    // The pair just done is said once, with its Undo; the rest waits behind a press.
    expect(after).not.toContain("1/2″, sharpened");
    expect(after).toContain('"settled"');
  });

  it("keeps a long run of settled pairs behind a press", async () => {
    const { session, players } = await club(
      ...Array<string>(8).fill("radius-1_2"),
    );
    let after = "";
    for (const player of players.slice(0, 6))
      after = await press(`sharpen:done:${session}:${player}`);
    expect(after).not.toContain("″, sharpened");
    expect(after).toContain('"settled"');
    const shown = await press(`sharpen:bench-more:${session}`, {
      values: ["settled"],
    });
    expect(shown.match(/″, sharpened/g)).toHaveLength(6);
  });

  it("marks only the pair that Not sharpened named", async () => {
    const { session, players } = await club("radius-1_2", "radius-1_2");
    const list = `sharpen:bench-more:${session}`;
    const shown = await press(`sharpen:unskip:${session}:${players[0]}`);
    expect(shown).toContain(`no:${players[0]}`);
    await press(`sharpen:done:${session}:${players[0]}`);
    const after = await press(list, { values: [`no:${players[0]}`] });
    expect(after).toContain("is already done");
    const [second] = await stored<{ completed_at: number | null }>(
      `SELECT completed_at FROM reservations WHERE user_id = '${players[1]}'`,
    );
    expect(second?.completed_at).toBeNull();
    await press(list, { values: [`no:${players[1]}`] });
    expect(
      await stored(
        "SELECT user_id FROM reservations WHERE outcome = 'not-sharpened'",
      ),
    ).toEqual([{ user_id: players[1] }]);
  });

  it("draws the list again when the hollow changed since it was drawn", async () => {
    const { session, players } = await club("radius-1_2");
    const drawn = `sharpen:done:${session}:${players[0]}:radius-1_2`;
    const list = await press(`sharpen:unskip:${session}:${players[0]}`);
    expect(list).toContain(drawn);
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE reservations SET hollow_id = 'radius-5_8' WHERE user_id = ?",
        players[0],
      );
    });
    const after = await press(drawn);
    expect(after).toContain("changed to 5/8″");
    expect(await usage()).toEqual([]);
    await press(`sharpen:done:${session}:${players[0]}:radius-5_8`);
    expect(await ring("radius-5_8")).toBe(8);
  });

  it("never says that a Walk-in booked what is on the skates", async () => {
    const { session } = await club();
    const guest = nextId();
    await registerPlayer(guest, "radius-1_2");
    await workshop().submitProfile(operator, {
      requestId: crypto.randomUUID(),
      action: "walkin-add",
      sessionId: session,
      profileId: guest,
      hollow: "radius-1_2",
    });
    const form = await registeredHandle(
      interaction({
        type: 3,
        member: {
          user: { id: operator.id, username: "Sharpener" },
          roles: operator.roles,
          permissions: "0",
        },
        data: { custom_id: `sharpen:complete:${session}`, values: [guest] },
      }),
    );
    expect(JSON.stringify(form)).not.toContain("As booked");
    const asked = interaction({
      type: 5,
      member: {
        user: { id: operator.id, username: "Sharpener" },
        roles: operator.roles,
        permissions: "0",
      },
      data: {
        custom_id: `sharpen:finish:${session}:${guest}`,
        components: (
          [
            ["pairs", "1"],
            ["actual_hollow", "radius-5_8"],
            ["cycles", "10"],
          ] as const
        ).map(([custom_id, value]) => ({
          type: 18,
          component: { type: 3, custom_id, values: [value] },
        })),
      },
    });
    await registeredHandle(asked);
    const [reply] = await stored<{ response: string }>(
      `SELECT response FROM replies WHERE id = '${asked.id}'`,
    );
    expect(reply?.response).toContain("On the skates: 1/2″");
    expect(reply?.response).not.toContain("booked");
  });

  it("gives a creator who is no sharpener no list and no way to it", async () => {
    const { session } = await club("radius-1_2");
    const creator = (custom_id: string) =>
      registeredHandle(interaction({ type: 3, data: { custom_id } }));
    expect(
      JSON.stringify(await creator(`sharpen:view:${session}`)),
    ).not.toContain("sharpen:manage:");
    expect(
      JSON.stringify(await creator(`sharpen:manage:${session}`)),
    ).not.toContain("sharpen:done:");
  });

  it("offers a session's creator who is no sharpener only the cancel", async () => {
    await club();
    const role = nextId();
    await workshop().mutate(admin, guildId, {
      action: "settings",
      requestId: crypto.randomUUID(),
      settings: { operatorRoleId: operator.roles[0], managerRoleIds: [role] },
    });
    const input = interaction({
      member: {
        user: { id: nextId(), username: "Manager" },
        roles: [role],
        permissions: "0",
      },
      data: {
        name: "sharpen",
        options: [
          { name: "date", type: 3, value: "2030-01-09" },
          { name: "time", type: 3, value: "18:00" },
          { name: "description", type: 3, value: "Game night" },
          { name: "slots", type: 4, value: 3 },
          { name: "post_days_before", type: 4, value: 0 },
        ],
      },
    });
    await registeredHandle(input);
    const [reply] = await stored<{ response: string }>(
      `SELECT response FROM replies WHERE id = '${input.id}'`,
    );
    expect(reply?.response).toContain("sharpen:close:");
    expect(reply?.response).not.toContain("sharpen:manage:");
  });

  it("shows no live list for a cancelled session", async () => {
    const { session } = await club("radius-1_2");
    await press(`sharpen:confirm-close:${session}`);
    const shown = JSON.stringify(
      await registeredHandle(
        interaction({
          type: 3,
          member: {
            user: { id: operator.id, username: "Sharpener" },
            roles: operator.roles,
            permissions: "0",
          },
          data: { custom_id: `sharpen:manage:${session}` },
        }),
      ),
    );
    expect(shown).toContain("sharpening is cancelled");
    expect(shown).not.toContain("sharpen:walkin:");
    expect(shown).not.toContain("sharpen:done:");
  });

  it("takes a ring out of use once, however often it is chosen", async () => {
    await club("radius-1_2");
    const enabled = async () =>
      (
        await stored<{ enabled: number }>(
          "SELECT enabled FROM hollows WHERE id = 'radius-1_2'",
        )
      )[0]?.enabled;
    const shown = await press("hollows:ring:radius-1_2");
    const more = /hollows:more:[a-z0-9_:-]+/.exec(shown)?.[0] ?? "";
    const value = /\\?"value\\?":\\?"(off|toggle)\\?"/.exec(shown)?.[1] ?? "";
    await press(more, { values: [value] });
    await press(more, { values: [value] });
    expect(await enabled()).toBe(0);
  });

  it("says that a skipped pair is already done", async () => {
    const { session, players } = await club("radius-1_2", "radius-1_2");
    await press(`sharpen:done:${session}:${players[0]}`);
    const after = await press(`sharpen:skip:${session}:${players[0]}`);
    expect(after).toContain("is already done");
    expect(after).not.toContain("comes again");
  });

  it("gives a skipped pair back as to do when Undo reopens it", async () => {
    const { session, players } = await club("radius-1_2", "radius-1_2");
    await press(`sharpen:skip:${session}:${players[0]}`);
    await press(`sharpen:done:${session}:${players[0]}`);
    const [row] = await stored<{ completed_at: number }>(
      "SELECT completed_at FROM reservations WHERE completed_at IS NOT NULL",
    );
    const after = await press(
      `sharpen:undo:${session}:${players[0]}:${row?.completed_at}`,
    );
    expect(after).toContain("is back on the list");
    const list = await press(`sharpen:unskip:${session}:${players[1]}`);
    expect(list).toContain(`sharpen:done:${session}:${players[0]}`);
  });

  it("says Empty for a ring with nothing left", async () => {
    await club("radius-1_2");
    await runInDurableObject(workshop(), (_, state) => {
      state.storage.sql.exec(
        "UPDATE hollows SET cycles_used = cycle_capacity WHERE id = 'radius-1_2'",
      );
    });
    const rings = await press("hollows:rings:all");
    expect(rings).toContain("Empty");
    expect(rings).not.toContain("Low, ");
  });
});

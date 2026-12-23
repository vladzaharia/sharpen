import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  action,
  admin,
  creation,
  guildId,
  namespace,
  nextId,
  registeredHandle,
  registerPlayer,
  userId,
  workshop,
} from "./helpers";

const operator = {
  ...admin,
  id: nextId(),
  permissions: "0",
  roles: [nextId()],
};
const captainRole = nextId();
const teamRole = nextId();
const outsider = { ...admin, id: nextId(), permissions: "0", roles: [] };
const otherServer = "100000000000000999";
const request = () => crypto.randomUUID();
const sql = (run: (storage: SqlStorage) => void) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));

/** A session with one reservation by a captain, who also asked for a ring. */
async function setup() {
  const event = creation();
  await registeredHandle(event);
  await workshop().mutate(admin, guildId, {
    action: "settings",
    requestId: request(),
    settings: {
      operatorRoleId: operator.roles[0],
      captainRoleId: captainRole,
    },
  });
  await registeredHandle(action(event.id, "book"));
  await sql((db) => {
    db.exec("INSERT INTO teams (id, name) VALUES ('t', 'Blue Team')");
    db.exec(
      "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES ('t', ?, 'test', 0)",
      teamRole,
    );
    db.exec(
      "UPDATE profiles SET roles = ? WHERE discord_id = ?",
      JSON.stringify([teamRole, captainRole]),
      userId,
    );
  });
  return event.id;
}
async function asks(id: string, roles: string[] = []) {
  const hollow = (await workshop().sharpenerDashboard(operator)).hollows.find(
    (item) => !item.enabled,
  )?.id;
  const done = await workshop().playerAction(
    { ...admin, id, name: "Asker", permissions: "0", roles },
    { requestId: request(), action: "request-hollow", hollow },
  );
  expect(done).not.toHaveProperty("error");
}

describe("the facts Grind shows", () => {
  afterEach(() => vi.useRealTimers());

  it("gives operators the number and letter of who asks and who is booked", async () => {
    const id = await setup();
    await asks(userId, [teamRole, captainRole]);
    const seen = await workshop().sharpenerDashboard(operator);
    expect(seen.requests).toMatchObject([{ number: "87", letter: "C" }]);
    expect(
      seen.sessions.find((session) => session.id === id)?.reservations,
    ).toMatchObject([{ user_id: userId, letter: "C" }]);
    expect(await workshop().eventRoster(operator, id)).toMatchObject({
      reservations: [{ letter: "C" }],
    });
  });

  it("gives a person with no profile neither, also once a profile is gone", async () => {
    await setup();
    const guest = nextId();
    await registerPlayer(guest);
    await asks(guest);
    await sql((db) =>
      db.exec("DELETE FROM profiles WHERE discord_id = ?", guest),
    );
    const [asked] = (await workshop().sharpenerDashboard(operator)).requests;
    expect(asked?.number).toBeFalsy();
    expect(asked).not.toHaveProperty("letter", "C");
  });

  it("counts for the menu, and a reservation leaves ring use unchanged", async () => {
    await setup();
    await asks(userId, [teamRole, captainRole]);
    const { hollows } = await workshop().sharpenerDashboard(operator);
    const ring = hollows.find((item) => item.id === "radius-1_2");
    expect(ring?.cycles_used).toBe(0);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2030-01-08T12:00:00-08:00"));
    expect(await workshop().sharpeningCounts(operator)).toMatchObject({
      toGo: 1,
      requests: 1,
      ahead: 1,
      ring: { id: "radius-1_2", left: ring?.cycle_capacity },
    });
  });

  it("refuses a player, and a sharpener of another server", async () => {
    await setup();
    for (const read of [
      () => workshop().sharpeningCounts(outsider),
      () => workshop().sharpenerDashboard(outsider),
      () => workshop().eventRoster(outsider, "any"),
      () => namespace().getByName(otherServer).sharpeningCounts(operator),
      () => namespace().getByName(otherServer).sharpenerDashboard(operator),
    ])
      await expect(async () => await read()).rejects.toThrow();
  });
});

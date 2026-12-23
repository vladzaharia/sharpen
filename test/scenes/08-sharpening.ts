import { vi } from "vitest";
import { setModule } from "../../src/core/module-registry";
import { workshop } from "../helpers";
import { type Bench, clock, stored } from "./bench";
import {
  CHANNELS,
  CLUB,
  club,
  game,
  PEOPLE,
  type Person,
  sharpening,
  skates,
} from "./club";
import type { Scene } from "./scene";

const night = "2026-12-17T10:06";
/** A ring of 3/8″ on the bench. */
const ring = (b: Bench) =>
  b.inServer((_, sql) =>
    sql.exec(
      "INSERT OR REPLACE INTO hollows (id, enabled) VALUES ('radius-3_8', 1)",
    ),
  );
const reserve = async (b: Bench, hollow = "radius-1_2") => {
  await b.press("sharpen:reserve");
  return b.submit({ hollow });
};
const at = (
  title: string,
  act: Parameters<typeof stored>[1],
  facts = club(night, game(), sharpening(), skates("Bo")),
): Scene => ({ page: "04", title, ...stored(facts, act) });

const named = (b: Bench) =>
  b.inServer(({ storage }) =>
    storage.kv.put("server-brand", { name: "Ice Owls", icon: null }),
  );
/** What the sharpener does on the dashboard, and the message that comes of it. */
const jo = async (b: Bench, says: string, change: Record<string, unknown>) => {
  await named(b);
  const answer = await workshop().submitProfile(
    {
      id: PEOPLE.Kim.id,
      name: "Kim",
      roles: PEOPLE.Kim.roles,
      permissions: "32",
    },
    {
      requestId: crypto.randomUUID(),
      sessionId: await session(b),
      profileId: PEOPLE.Bo.id,
      ...change,
    },
  );
  if ("error" in answer) throw new Error(String(answer.error));
  // A finished pair can be taken back for a moment before the player hears of it.
  vi.setSystemTime(Date.now() + 60_000);
  await b.alarm();
  const told = b.out.findLast(
    (one) => one.message && JSON.stringify(one.message).includes(says),
  );
  if (!told) throw new Error(`Nobody was told: ${says}`);
  return told;
};
const session = (b: Bench) =>
  b.inServer((_, sql) => String(sql.exec("SELECT id FROM sessions").one().id));
/** The shop calls the night off. */
const callOff = async (b: Bench) => {
  await named(b);
  const answer = await workshop().submit(
    {
      id: PEOPLE.Kim.id,
      name: "Kim",
      roles: PEOPLE.Kim.roles,
      permissions: "32",
    },
    String(await b.inServer(({ storage }) => storage.kv.get("guild-id"))),
    {
      requestId: crypto.randomUUID(),
      action: "cancel-session",
      sessionId: await session(b),
    },
  );
  if ("error" in answer) throw new Error(String(answer.error));
  await b.alarm();
};
/** The session as the sharpener set it up. */
const set = (b: Bench, facts: Record<string, unknown>) =>
  b.inServer((_, sql) =>
    sql.exec(
      "UPDATE sessions SET config = json_patch(config, ?)",
      JSON.stringify(facts),
    ),
  );
const full: Partial<Record<Person, string>> = {
  Kim: "radius-1_2",
  Rae: "radius-5_8",
  Tay: "radius-1_2",
  Nik: "radius-1_2",
  Sam: "radius-1_2",
};
const [teamRole = "", captains = ""] = Object.keys(CLUB.roles);
/** The session's post in the channel, as it stands now. */
const post = (b: Bench) =>
  b.out.findLast(
    (one) => one.channel === CHANNELS.sharpening && !one.reader && one.message,
  );
const posted = (
  title: string,
  given: Parameters<typeof sharpening>[0] = {},
  act?: (b: Bench) => Promise<unknown>,
) =>
  at(
    title,
    async (b) => {
      await named(b);
      await act?.(b);
      await b.alarm();
      return post(b);
    },
    club(night, game(), sharpening(given), skates("Bo")),
  );
const five: Partial<Record<Person, string>> = {
  Kim: "radius-1_2",
  Rae: "radius-5_8",
  Tay: "radius-7_16",
  Nik: "radius-1_2",
  Bo: "radius-1_2",
};
/** The sharpener works down the list. */
const done = async (b: Bench, slots: number, not?: number) => {
  const booked = await b.inServer((_, sql) =>
    sql
      .exec<{ slot: number; user_id: string }>(
        "SELECT slot, user_id FROM reservations ORDER BY slot LIMIT ?",
        slots,
      )
      .toArray(),
  );
  for (const { slot, user_id } of booked)
    await jo(b, "", {
      profileId: user_id,
      action: "profile-complete",
      slot,
      hollow: "radius-1_2",
      hollowChangeConfirmed: true,
      cyclesPerBlade: 10,
      ...(slot === not && { pairs: 0 }),
    });
};
/** The card goes up and he answers there; the offer is under the answer. */
const inFor = async (b: Bench) => {
  await b.alarm();
  return b.press("tm:game:northshore:in");
};
const nextView = (b: Bench) => b.press("Next");
/** The offer's own button, and its form. */
const takeOffer = async (b: Bench) => {
  await b.press("Reserve a slot");
  return b.submit({ hollow: "radius-1_2" });
};

const scenes: Scene[] = [
  at(
    "The last slot went first",
    (b) => b.press("sharpen:reserve"),
    club(night, game(), sharpening({ reserved: full }), skates("Bo")),
  ),
  at("Not his turn yet", async (b) => {
    const now = Math.floor(Date.now() / 1000);
    await set(b, { priorityRoleId: captains, publicAt: now + 7200 });
    return b.press("sharpen:reserve");
  }),
  at("When it can't be saved: For one role only", async (b) => {
    await set(b, { bookingRoleId: captains });
    return b.press("sharpen:reserve");
  }),
  at("When it can't be saved: Reservations closed", async (b) => {
    await set(b, { bookingCloseAt: clock("2026-12-17T19:30") });
    b.at("2026-12-17T19:45");
    return b.press("sharpen:reserve");
  }),
  at("Cancelled by the shop", async (b) => {
    await reserve(b);
    b.at("2026-12-17T16:11");
    return jo(b, "cancelled your", { action: "reservation-cancel", slot: 2 });
  }),
  at("Sharpened", async (b) => {
    await reserve(b);
    b.at("2026-12-17T20:13");
    return jo(b, "skates are done", {
      action: "profile-complete",
      slot: 2,
      hollow: "radius-1_2",
      cyclesPerBlade: 4,
    });
  }),
  at("His requests", async (b) => {
    await b.press("hollows:browse");
    await b.press("hollows:request");
    return b.submit({ hollow: "radius-5_16" });
  }),
  at("The rare ones", async (b) => {
    await b.press("hollows:browse");
    return b.press("hollows:catalog:radius");
  }),
  {
    ...at("Sharpening is off here", async (b) => {
      await named(b);
      await b.inServer(({ storage }) => {
        setModule(storage, "sharpening", false, PEOPLE.Kim.id, Date.now());
      });
      return b.press("sharpen:reserve");
    }),
    page: "06",
  },
  posted("A night with free slots"),
  posted("One role books first", {
    reserved: {},
    config: {
      priorityRoleId: teamRole,
      publicAt: clock("2026-12-16T18:00"),
    },
  }),
  posted("Full", { reserved: five }),
  posted("For one role only", {
    reserved: {},
    config: { bookingRoleId: teamRole },
  }),
  posted(
    "Reservations closed",
    { config: { bookingCloseAt: clock("2026-12-17T19:30") } },
    async (b) => b.at("2026-12-17T19:40"),
  ),
  posted("At the machine", { reserved: five }, async (b) => {
    b.at("2026-12-17T20:16");
    await done(b, 3);
  }),
  posted("After the last pair", { reserved: five }, async (b) => {
    b.at("2026-12-17T20:40");
    await done(b, 5, 4);
  }),
  posted("Cancelled", { reserved: five }, async (b) => {
    await callOff(b);
  }),
  at("Right after In", inFor),
  at("Not answered: it waits in Next", async (b) => {
    await inFor(b);
    return nextView(b);
  }),
  at("Reserved", async (b) => {
    await inFor(b);
    await takeOffer(b);
    return nextView(b);
  }),
  at("Full before he answered", async (b) => {
    await inFor(b);
    for (const name of ["Tay", "Nik", "Sam"] as const) {
      await skates(name)(b);
      await b.press("sharpen:reserve", name);
      await b.submit({ hollow: "radius-1_2" }, name);
    }
    await b.alarm();
    return b.out.findLast((one) => one.reader === "Bo" && one.message);
  }),
  at("The session is cancelled", async (b) => {
    await inFor(b);
    await callOff(b);
    return nextView(b);
  }),
  at("No thanks, or the time for it is over", async (b) => {
    await inFor(b);
    return b.out.at(-1);
  }),
  at("On the day it is the first line", async (b) => {
    await inFor(b);
    await reserve(b);
    b.at("2026-12-17T16:31");
    await b.alarm();
    return b.out.findLast((one) => one.reader === "Bo" && one.message);
  }),
  at("Not sharpened", async (b) => {
    await reserve(b);
    b.at("2026-12-17T20:15");
    return jo(b, "not sharpened", {
      action: "profile-complete",
      slot: 2,
      hollow: "radius-1_2",
      cyclesPerBlade: 4,
      pairs: 0,
    });
  }),
  at("Not done yet", async (b) => {
    await reserve(b);
    b.at("2026-12-17T20:13");
    const told = await jo(b, "skates are done", {
      action: "profile-complete",
      slot: 2,
      hollow: "radius-1_2",
      cyclesPerBlade: 4,
    });
    const completedAt = await b.inServer((_, sql) =>
      Number(
        sql
          .exec(
            "SELECT completed_at FROM reservations WHERE user_id = ?",
            PEOPLE.Bo.id,
          )
          .one().completed_at,
      ),
    );
    await jo(b, "", { action: "profile-undo", completedAt });
    return b.out.findLast((one) => one.id === told.id);
  }),
  at("Every pair he had done", async (b) => {
    await reserve(b);
    b.at("2026-12-17T20:13");
    await jo(b, "skates are done", {
      action: "profile-complete",
      slot: 2,
      hollow: "radius-1_2",
      cyclesPerBlade: 4,
    });
    return b.press("Sharpening history");
  }),
  at("No pair yet", async (b) => {
    await b.press("hollows:browse");
    await b.press("sharpen:upcoming");
    return b.press("profile:history:0");
  }),
  at("In and back", (b) => reserve(b)),
  at("A hollow he has never skated on", async (b) => {
    await ring(b);
    return reserve(b, "radius-3_8");
  }),
  at("A hollow change", async (b) => {
    await ring(b);
    await reserve(b, "radius-3_8");
    return b.press("Yes, reserve");
  }),
  at("Cancelled by him", async (b) => {
    await reserve(b);
    return b.press("sharpen:cancel");
  }),
  at("Too late to cancel", async (b) => {
    await reserve(b);
    b.at("2026-12-17T20:02");
    return b.press("sharpen:cancel");
  }),
  at("Browse hollows", (b) => b.press("hollows:browse")),
  at("Request a hollow", async (b) => {
    await b.press("hollows:browse");
    return b.press("hollows:request");
  }),
  at("No requests", async (b) => {
    await b.press("hollows:browse");
    return b.press("hollows:mine");
  }),
  at("What is coming", async (b) => {
    await b.press("hollows:browse");
    return b.press("sharpen:upcoming");
  }),
];
export default scenes;

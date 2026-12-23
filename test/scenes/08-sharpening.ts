import { vi } from "vitest";
import { setModule } from "../../src/core/module-registry";
import { workshop } from "../helpers";
import { type Bench, clock, stored } from "./bench";
import { club, game, PEOPLE, type Person, sharpening, skates } from "./club";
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
  const told = b.out.findLast((one) =>
    JSON.stringify(one.message)?.includes(says),
  );
  if (!told) throw new Error(`Nobody was told: ${says}`);
  return told;
};
const session = (b: Bench) =>
  b.inServer((_, sql) => String(sql.exec("SELECT id FROM sessions").one().id));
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
const someRole = "100000000000000777";

const scenes: Scene[] = [
  at(
    "The last slot went first",
    (b) => b.press("sharpen:reserve"),
    club(night, game(), sharpening({ reserved: full }), skates("Bo")),
  ),
  at("Not his turn yet", async (b) => {
    const now = Math.floor(Date.now() / 1000);
    await set(b, { priorityRoleId: someRole, publicAt: now + 7200 });
    return b.press("sharpen:reserve");
  }),
  at("When it can't be saved: For one role only", async (b) => {
    await set(b, { bookingRoleId: someRole });
    return b.press("sharpen:reserve");
  }),
  at("When it can't be saved: Reservations closed", async (b) => {
    await set(b, { bookingCloseAt: clock("2026-12-17T19:30") });
    b.at("2026-12-17T19:45");
    return b.press("sharpen:reserve");
  }),
  at("Cancelled by the shop", async (b) => {
    await reserve(b);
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
  at("A night with free slots", (b) => b.press("sharpen:view")),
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

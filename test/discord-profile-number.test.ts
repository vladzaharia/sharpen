import { describe, expect, it } from "vitest";
import { type Bench, stored } from "./scenes/bench";
import { CHANNELS, club } from "./scenes/club";

const NOON = "2026-12-18T12:00";

const run = (act: (bench: Bench) => Promise<void>) =>
  stored(club(NOON), act).build();

const last = (bench: Bench) => JSON.stringify(bench.out.at(-1)?.message);

/** The registration form as Discord would send it, with this number. */
async function register(bench: Bench, number: string) {
  bench.out.push({
    id: "form",
    channel: CHANNELS["ice-owls"],
    reader: "Bo",
    time: 0,
    files: {},
    form: {
      custom_id: "profile:register",
      title: "Profile",
      components: [
        ["name", "Bo"],
        ["number", number],
      ].map(([custom_id, value]) => ({
        type: 18,
        component: { type: 4, custom_id, value },
      })),
    },
  });
  await bench.submit();
  return last(bench);
}
const pick = async (bench: Bench, number: string) => {
  await bench.press("profile:number", "Bo", [number]);
  return last(bench);
};
const numberOf = (bench: Bench) =>
  bench.inServer(
    (_, sql) =>
      sql
        .exec<{ number: string }>("SELECT number FROM people WHERE id = 'Bo'")
        .one().number,
  );

describe("a jersey number chosen in Discord", () => {
  it("asks about a teammate's number also from someone who has none yet", async () => {
    await run(async (b) => {
      await b.inServer((_, sql) =>
        sql.exec("UPDATE people SET number = '' WHERE id = 'Bo'"),
      );
      const reply = await register(b, "9");
      expect(reply).toContain("Number 9 is Rae's");
      expect(reply).not.toContain("You still wear");
      expect(await numberOf(b)).toBe("");
      expect(await pick(b, "1")).toContain("Number 1 is yours");
      expect(await numberOf(b)).toBe("1");
    });
  });
});

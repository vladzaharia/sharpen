// "Is this you?" in Discord, from My shifts and back, on the made-up record kept as a scrimmage's.
import { env, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { counted } from "../src/copy";
import type { Env } from "../src/env";
import type { Interaction, Message } from "../src/protocol";
import { headKey, maxId, RATE } from "../src/team/coaching/record/form";
import {
  filmOf,
  putTap,
  writeNumbers,
} from "../src/team/coaching/record/numbers";
import type { Taps } from "../src/team/coaching/record/tap-types";
import { historyPrefix } from "../src/team/coaching/replays";
import { parseTeamId } from "../src/team/discord";
import { filmClock } from "../src/team/film-facts";
import { teamModule } from "../src/team/module";
import type { Workshop } from "../src/workshop";
import {
  guildId,
  interaction,
  nextId,
  shown,
  userId,
  workshop,
} from "./helpers";
import { partsOf } from "./message-aggregate";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { putMadeUpFilm, unread } from "./support/made-up-film";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  vi.restoreAllMocks();
  expect(outbound).not.toHaveBeenCalled();
});

const team = "t";
const date = "2029-12-23";
const peer = nextId();
const report = scrimmageFixture(date);
const [nine] = report.skaters;
expect.assert(nine);
// 22 is the only one of the others whose number was read on a shift.
report.skaters = [9, 17, 22].map((number) => ({ ...nine, number }));
const db = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => run(ctx.storage.sql));
const prefix = () => historyPrefix(guildId, team, report);
beforeEach(async () => {
  const record = await putMadeUpFilm(prefix());
  await runInDurableObject(workshop(), (_, ctx) => {
    const { sql, kv } = ctx.storage;
    kv.put("guild-id", guildId);
    seedTeam(sql, team);
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
      team,
    );
    sql.exec(
      "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES(?,?,?)",
      team,
      date,
      JSON.stringify(report),
    );
    for (const [id, person, number] of [
      [userId, "t-a", 9],
      [peer, "t-b", 17],
    ] as const) {
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,'[]')",
        id,
        person,
      );
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES(?,?,?,?)",
        team,
        date,
        number,
        person,
      );
      sql.exec(
        "INSERT INTO hone_scrimmage_colors VALUES(?,?,?,1)",
        team,
        date,
        number,
      );
    }
    // A third who only wears a number: 22, read on two paths.
    sql.exec(
      "INSERT INTO hone_scrimmage_links VALUES(?,?,22,'t-c')",
      team,
      date,
    );
    sql.exec("INSERT INTO hone_scrimmage_colors VALUES(?,?,22,1)", team, date);
    expect(writeNumbers(sql, team, filmOf(prefix()), unread, record)).toBe(
      true,
    );
  });
});

const press = (id: string, custom_id: string, value?: string): Interaction =>
  interaction({
    type: 3,
    member: { user: { id, username: "Skater" }, roles: [], permissions: "0" },
    message: { id: nextId(), flags: 64 },
    data: { custom_id, values: value === undefined ? undefined : [value] },
  });

type Page = {
  text: string;
  labels: string[];
  id: (label: string) => string;
  options: (label: string) => { label: string; description?: string }[];
  url: (label: string) => URL;
  click: (label: string, value?: string) => Promise<Page>;
};
async function send(request: Interaction, type = 7): Promise<Page> {
  const response = await shown(await workshop().handle(request));
  expect.assert("type" in response && "data" in response);
  expect(response.type).toBe(type);
  const data = response.data as Message;
  expect([32832, 32836]).toContain(data.flags);
  const { controls, lines } = partsOf(data);
  for (const c of controls)
    if (c.custom_id)
      expect(
        parseTeamId(String(c.custom_id)),
        String(c.custom_id),
      ).not.toBeNull();
  const get = (label: string) => {
    const found = controls.find(
      (c) => c.label === label || c.placeholder === label,
    );
    if (!found) throw Error(`Missing ${label} on ${lines.join(" / ")}`);
    return found;
  };
  const user = request.member?.user?.id ?? userId;
  return {
    text: lines.join("\n"),
    labels: controls.map((c) => String(c.label ?? c.placeholder)),
    id: (label) => String(get(label).custom_id),
    url: (label) => new URL(String(get(label).url)),
    options: (label) => get(label).options as ReturnType<Page["options"]>,
    click: (label, value) =>
      send(press(user, String(get(label).custom_id), value)),
  };
}
const myShifts = (id = userId) =>
  send(press(id, `tm:me:${team}:train-scrim-compare:mine.${date}`));
const question = async (id = userId) =>
  (await myShifts(id)).click("Is this you?");
const taps = () =>
  db((sql) =>
    sql
      .exec(
        "SELECT person_id,path,first,answer FROM hone_taps ORDER BY person_id,path",
      )
      .toArray(),
  );
const instance = <T>(run: (object: Workshop) => T) =>
  runInDurableObject(workshop(), (object) => run(object as Workshop));

describe("Is this you? in Discord", () => {
  it("goes from My shifts to the question and on through Me, Take back and My shifts", async () => {
    const page = await myShifts();
    expect(page.labels).toContain("Not my number");
    const asked = await page.click("Is this you?");
    expect(asked.text).toMatch(
      /^Is this you\?|Shift \d of \d, \d+:\d\d into the film\. Question 1 of 2\./,
    );
    expect(asked.text).toContain("Question 1 of 2.");
    expect(asked.labels).toEqual([
      "Me",
      "Not me",
      "Skip",
      "My shifts",
      expect.stringMatching(/^Watch \d+:\d\d$/),
    ]);
    expect(
      Number(asked.url(asked.labels.at(-1) ?? "").searchParams.get("replay")),
    ).toBeGreaterThanOrEqual(0);
    expect(
      asked.url(asked.labels.at(-1) ?? "").searchParams.get("detail"),
    ).toBe("9");

    const done = await asked.click("Me");
    expect(done.text).toContain("Added to My shifts");
    expect(done.text).toContain("Nothing left to check");
    const undo = done.labels.find((l) => l.startsWith("Take back"));
    expect(undo).toMatch(/^Take back me, \d+:\d\d$/);
    expect(await taps()).toMatchObject([{ person_id: "t-a", answer: "me" }]);

    const back = await done.click(undo as string);
    expect(back.text).toContain("Answer taken back");
    expect(back.labels).toContain("Me");
    expect(await taps()).toEqual([]);
    expect((await back.click("My shifts")).labels).toContain("Is this you?");
  });

  it("takes Not me, and Skip stores nothing and ends on My shifts", async () => {
    const first = await question();
    const second = await first.click("Skip");
    expect(second.text).toContain("Question 1 of 2.");
    expect(second.id("Me")).not.toBe(first.id("Me"));
    const gone = await second.click("Skip");
    expect(gone.labels).toContain("Not my number");
    expect(await taps()).toEqual([]);

    const next = await (await question()).click("Not me");
    expect(next.text).toContain("Left out of My shifts");
    expect(next.text).toContain("Question 2 of 2.");
    expect(await taps()).toMatchObject([{ person_id: "t-a", answer: "not" }]);
  });

  it("names a teammate on the ice with the shift only when the reader may see them", async () => {
    const lines: string[] = [];
    let page = await question();
    lines.push(page.text);
    page = await page.click("Skip");
    lines.push(page.text);
    const text = lines.join("\n");
    const named = /On the ice with (.+)/.exec(text)?.[1];
    expect(named).toBeDefined();
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('t-c',1)"),
    );
    let again = await question();
    let after = again.text;
    again = await again.click("Skip");
    after += again.text;
    expect(after).not.toContain("On the ice with");
  });

  it("saves once for a double press and a second delivery", async () => {
    const asked = await question();
    const request = press(userId, asked.id("Me"));
    const [one, two] = [await send(request), await send(request)];
    expect(two.text).toBe(one.text);
    const again = await send(press(userId, asked.id("Me")));
    expect(again.text).toContain("Added to My shifts");
    expect(await taps()).toHaveLength(1);
  });

  it("gives the shift to neither when two say Me at once, and tells neither who", async () => {
    const mine = await question();
    const theirs = await question(peer);
    expect(theirs.id("Me")).toBe(mine.id("Me"));
    const [a, b] = await Promise.all([mine.click("Me"), theirs.click("Me")]);
    expect(await taps()).toHaveLength(2);
    const last = [a, b].find((p) => p.text.includes("Answer saved"));
    expect(last).toBeDefined();
  });

  it("asks what is open now when the pressed shift is no longer there", async () => {
    const asked = await question();
    const stale = asked.id("Me").replace(/[0-9a-z]+_[0-9a-z]+$/, "99_0");
    const now = await send(press(userId, stale));
    expect(now.text).toContain("Film changed");
    expect(now.labels).toContain("Me");
    expect(await taps()).toEqual([]);
  });

  it("offers one list to take back from with three answers, and says when nothing is left", async () => {
    await db((sql) => {
      for (const [path, first] of [
        [3, 0],
        [4, 100],
        [7, 0],
      ] as const)
        putTap(sql, team, filmOf(prefix()), {
          ...{ person_id: "t-a", path, first, answer: "not", at: 1 },
        });
    });
    const page = await question();
    expect(page.text).toContain("Nothing left to check");
    expect(page.labels).toContain("Take back");
    expect(page.labels).not.toContain("Me");
    const value = "3_0";
    const back = await page.click("Take back", value);
    expect(back.text).toContain("Answer taken back");
    expect(await taps()).toHaveLength(2);
  });

  it("says a save failed and saves on Try again", async () => {
    const asked = await question();
    await instance((object) => {
      vi.spyOn(object, "honeTaps").mockRejectedValueOnce(new Error("storage"));
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await asked.click("Me");
    expect(failed.text).toContain("Couldn’t save");
    expect(await taps()).toEqual([]);
    expect((await failed.click("Try again")).text).toContain(
      "Added to My shifts",
    );

    await instance((object) => {
      vi.spyOn(object, "honeTaps").mockResolvedValueOnce({ result: "busy" });
    });
    const busy = await send(
      press(userId, `tm:me:${team}:train-scrim-you:${date}`),
    );
    expect(busy.text).toContain("Couldn’t load shifts");
    expect(busy.labels).toEqual(["Try again", "My shifts"]);
  });

  /** What the server told the last press that asked it. */
  const spyTaps = async () => {
    let spy!: { mock: { results: { value: unknown }[] } };
    await instance((object) => {
      spy = vi.spyOn(object, "honeTaps");
    });
    return async () => {
      const reply = (await spy.mock.results.at(-1)?.value) as { result: Taps };
      return reply.result;
    };
  };

  it("says and opens the very moment that is asked about", async () => {
    const told = await spyTaps();
    const asked = await question();
    const [first] = (await told()).ask;
    expect.assert(first);
    const moment = Math.floor(first.clip.from);
    // Not where the shift starts: the clip lies inside it.
    expect(moment).not.toBe(Math.floor(first.from));
    expect(asked.text).toContain(`, ${filmClock(moment)} into the film.`);
    expect(
      Number(asked.url(asked.labels.at(-1) ?? "").searchParams.get("replay")),
    ).toBe(moment);
  });

  it.each([
    "Overlaps another of your shifts",
    "Another number was read there",
    "Shift can no longer change",
  ])("says why a press saved nothing, in place: %s", async (words) => {
    const asked = await question();
    await instance((object) => {
      vi.spyOn(object, "honeTaps").mockResolvedValueOnce({
        error: words,
        denied: false,
      });
    });
    const page = await asked.click("Me");
    expect(page.text).toContain(words);
    expect(page.text).not.toContain("Film changed");
    expect(page.labels).toEqual(asked.labels);
    expect(await taps()).toEqual([]);
  });

  it("lists and counts the shifts of the film's record, with the answer in them", async () => {
    const told = await spyTaps();
    const asked = await question();
    const before = (await told()).mine;
    const done = await asked.click("Me");
    const { mine } = await told();
    expect(mine).toHaveLength(before.length + 1);
    const page = await done.click("My shifts");
    expect(page.text).toContain(counted(mine.length, "shift"));
    expect(page.text).toContain(
      `**Shift 1 of ${mine.length}, ${filmClock(Math.floor(mine[0] ?? -1))} from faceoff**`,
    );
    expect(page.text).toContain("on the ice");
  });

  it("says the shifts could not be read, and reads them on Try again", async () => {
    await instance((object) => {
      vi.spyOn(
        object as unknown as { discordShifts: () => Promise<string> },
        "discordShifts",
      ).mockResolvedValueOnce("failed");
    });
    const page = await myShifts();
    expect(page.text).toContain("Couldn’t load shifts");
    expect((await page.click("Try again")).labels).toContain("Not my number");
  });

  it("takes a press with the longest ids there can be, after two skips", async () => {
    const ask = [0, 1, 2].map((i) => ({
      shift: `${maxId - i}.${240 * 60 * RATE - 1 - i}`,
      ...{ number: i + 1, of: 3, from: 1, to: 20, path: 1, with: [] },
      clip: { from: 2, to: 8 },
    }));
    let spy!: ReturnType<typeof vi.fn>;
    await instance((object) => {
      spy = vi.spyOn(object, "honeTaps").mockResolvedValue({
        result: { questions: 3, ask, answered: [], mine: [] },
      }) as unknown as typeof spy;
    });
    let page = await question();
    page = await (await page.click("Skip")).click("Skip");
    await page.click("Me");
    expect(spy.mock.calls.at(-1)?.[4]).toEqual({
      shift: ask[2]?.shift,
      answer: "me",
    });
  });

  it("names what to take back by the moment that was asked about", async () => {
    const asked = await question();
    const moment = asked
      .url(asked.labels.at(-1) ?? "")
      .searchParams.get("replay");
    const label = `Take back me, ${filmClock(Number(moment))}`;
    expect((await asked.click("Me")).labels).toContain(label);
  });

  it.each(["refused", "saved"])(
    "keeps what came of a press where only skipped questions are left: %s",
    async (came) => {
      const told = await spyTaps();
      const second = await (await question()).click("Skip");
      const read = await told();
      const [first, other] = read.ask;
      expect.assert(first && other);
      const left = {
        ...read,
        ask: [first],
        answered: came === "saved" ? [{ ...other, answer: "me" as const }] : [],
      };
      await instance((object) => {
        const spy = vi.spyOn(object, "honeTaps");
        if (came === "refused")
          spy.mockResolvedValueOnce({
            error: "Another number was read there",
            denied: false,
          });
        spy.mockResolvedValueOnce({ result: left });
      });
      const page = await second.click("Me");
      expect(page.text).toContain(
        came === "refused" ? "Another number was read there" : "Answer saved",
      );
      expect(page.labels).toContain("My shifts");
      expect(page.labels).not.toContain("Me");
    },
  );

  it("counts the player's own number alike on the page and in the jersey menu", async () => {
    const page = await (await (await question()).click("Me")).click(
      "My shifts",
    );
    const ice = /(\d+:\d\d on the ice, \d+ shifts?)/.exec(page.text)?.[1];
    expect.assert(ice);
    expect(page.options("Pick a jersey")[0]?.description).toBe(ice);
  });

  it("reads the film for the player's own pages alone", async () => {
    const mine = await myShifts();
    let taps!: ReturnType<typeof vi.fn>;
    await instance((object) => {
      taps = vi.spyOn(object, "honeTaps") as unknown as typeof taps;
    });
    const theirs = await mine.click("Pick a jersey", "17");
    expect(theirs.text).toContain("Skater #17");
    // Not read here, so the report's count is not given as the player's own.
    expect(theirs.options("Pick a jersey")[0]).toMatchObject({
      label: "Skater #9, you",
    });
    expect(theirs.options("Pick a jersey")[0]?.description).toBeUndefined();
    expect(taps).not.toHaveBeenCalled();
    await theirs.click("Pick a jersey", "9");
    expect(taps).toHaveBeenCalled();
  });

  it("answers before Discord gives up on a slow film, and saves nothing after", async () => {
    const asked = await question();
    // The two seconds a press waits pass for real.
    const now = new Date();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
    let release = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const held = await instance((object) => {
      const film = (object as unknown as { env: Env }).env.HONE_FILM;
      const get = film.get.bind(film);
      return vi.spyOn(film, "get").mockImplementation((async (key: string) => {
        await gate;
        return get(key);
      }) as typeof film.get);
    });
    const slow = await asked.click("Me");
    expect(slow.text).toContain("Couldn’t save");
    expect(slow.labels).toContain("Try again");
    const load = await myShifts();
    expect(load.text).toContain("Couldn’t load shifts");
    expect(load.labels).toContain("Try again");
    release();
    held.mockRestore();
    // Read behind the abandoned press, which has had its turn by now.
    await question();
    expect(await taps()).toEqual([]);
  });

  it("keeps My shifts without the button when there is nothing to ask", async () => {
    await (env as Env).HONE_FILM.delete(headKey(prefix()));
    const page = await myShifts();
    expect(page.labels).not.toContain("Is this you?");
    // No record: the report's shifts stand.
    expect(page.text).toContain(`${filmClock(nine.seconds)} on ice`);
    expect(page.text).toContain("**Shift 1, ");
    const old = await send(
      press(userId, `tm:me:${team}:train-scrim-you:${date}`),
    );
    expect(old.text).toContain("No shifts to check");
  });
});

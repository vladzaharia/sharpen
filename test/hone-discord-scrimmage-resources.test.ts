import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { messageSize } from "../src/discord-layout";
import { internalPath } from "../src/hosts";
import type { Interaction, Message } from "../src/protocol";
import type { StudyLessons } from "../src/team/coaching/study-index";
import { parseTeamId } from "../src/team/discord";
import { teamModule } from "../src/team/module";
import { setOverride } from "../src/team/ranks";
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
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const team = "t".repeat(40);
const date = "2029-12-23";
const earlier = "2029-12-16";
const menu = "Choose a team resource";
const captain = nextId(),
  alternate = nextId(),
  peer = nextId();
const db = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => run(ctx.storage.sql));
const play = {
  index: 0,
  step: 1,
  at: 31.625,
  start: 25,
  end: 36,
  drill: 1,
  count: 3,
  title: "Low outlet",
  cue: "Look low before pickup.",
  rep: "Pass to the open side.",
};
function insert(sql: SqlStorage, day: string, lessons?: StudyLessons) {
  sql.exec(
    "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES(?,?,?)",
    team,
    day,
    JSON.stringify(scrimmageFixture(day)),
  );
  if (lessons) publish(sql, day, lessons);
}
function publish(sql: SqlStorage, day: string, lessons: StudyLessons) {
  sql.exec(
    "UPDATE hone_studies SET status='ready',lessons=? WHERE team_id=? AND source=?",
    JSON.stringify(lessons),
    team,
    `scrimmage-${day}`,
  );
}
beforeEach(async () => {
  await runInDurableObject(workshop(), (_, ctx) => {
    const { sql, kv } = ctx.storage;
    kv.put("guild-id", guildId);
    seedTeam(sql, team);
    sql.exec("UPDATE teams SET name='Ice Owls'");
    for (const [i, id] of [userId, captain, alternate, peer].entries()) {
      const person = `${team}-${"abcd"[i]}`;
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,'[]')",
        id,
        person,
      );
      if (id === captain || id === alternate)
        setOverride(
          sql,
          { administrator: true },
          team,
          person,
          id === captain ? "captain" : "alternate",
          "test",
          undefined,
          { captainRoleId: "", alternateRoleId: "" },
        );
    }
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1)",
      team,
    );
    insert(sql, earlier, {
      plays: [{ ...play, title: "Other date" }],
      highlights: [],
    });
    insert(sql, date, {
      plays: [play],
      highlights: [119, 210].map((at) => ({
        kind: "goal",
        before: at - 1,
        at,
        after: at + 1,
      })),
    });
    sql.exec(
      "INSERT INTO hone_scrimmage_links VALUES(?,?,0,?)",
      team,
      date,
      `${team}-a`,
    );
  });
});

type Option = {
  value: string;
  label: string;
  description: string;
  default?: boolean;
};
const member = (id: string) => ({
  user: { id, username: "Skater" },
  roles: [],
  permissions: "0",
});
function press(id: string, custom_id: string, value?: string, flags = 64) {
  [custom_id = "", value = value] = custom_id.split("=");
  return interaction({
    type: 3,
    member: member(id),
    message: { id: nextId(), flags },
    data: { custom_id, values: value === undefined ? undefined : [value] },
  });
}
type Page = {
  type: number;
  text: string;
  has: (label: string) => boolean;
  id: (label: string) => string;
  options: (label?: string) => Option[];
  url: (label: string) => URL;
  click: (label: string, value?: string) => Promise<Page>;
  choose: (index: number, label?: string) => Promise<Page>;
};
async function handle(request: Interaction): Promise<Page> {
  const response = await shown(await workshop().handle(request));
  expect.assert("type" in response && "data" in response);
  const { type } = response;
  expect.assert(type === 4 || type === 7);
  const data = response.data as Message;
  const { controls, lines } = partsOf(data);
  // The same choice under the name the Hone+ home gives it.
  const now = (name: string) =>
    ({
      Coaching: "Team review",
      TrainAway: "Off the ice",
      Reviews: "My review",
      Training: "Hone+",
    })[name];
  const named = (label?: string) =>
    controls.find((b) => b.label === label || b.placeholder === label) ??
    controls
      .filter((b) => b.options)
      .flatMap((b) =>
        (b.options as { label: string; value: string }[])
          .filter(
            (o) =>
              o.label === label && String(b.custom_id).endsWith(":train-more"),
          )
          .map(
            (o) =>
              ({ ...b, custom_id: `${b.custom_id}=${o.value}` }) as typeof b,
          ),
      )[0];
  const find = (label: string) => {
    const other = now(label);
    return named(label) ?? (other ? named(other) : undefined);
  };
  const get = (label: string) => {
    const control = find(label);
    if (!control) throw Error(`Missing ${label} on ${lines.join(" ")}`);
    return control;
  };
  expect(data.flags).toBe(find("Watch replay") ? 32836 : 32832);
  expect(data.allowed_mentions).toEqual({ parse: [] });
  expect(messageSize(data).components).toBeLessThanOrEqual(40);
  expect(messageSize(data).text).toBeLessThanOrEqual(4000);
  for (const part of data.components ?? [])
    if (part.type === 17) {
      expect(part.components.length).toBeLessThanOrEqual(10);
      for (const row of part.components)
        if (row.type === 1)
          expect(row.components.length).toBeLessThanOrEqual(5);
    }
  const ids = controls.flatMap((x) =>
    x.custom_id ? [String(x.custom_id)] : [],
  );
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids)
    if (id.startsWith("tm:me:")) expect(parseTeamId(id), id).not.toBeNull();
  const options = (label = menu) => get(label).options as Option[];
  if (find(menu)) {
    const items = options();
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(25);
    expect(new Set(items.map((x) => x.value)).size).toBe(items.length);
    for (const x of items) {
      expect(x.label.length).toBeLessThanOrEqual(100);
      expect(x.description.length).toBeLessThanOrEqual(100);
      expect(x.value).toMatch(/^[0-9a-f]{16}$/);
    }
  }
  expect(JSON.stringify(data)).not.toMatch(
    /test-video|skyblue-hockey|\.mp4|\/api\/|Micros|hone_studies|personId/,
  );
  const id = (label: string) => String(get(label).custom_id);
  const user = request.member?.user?.id ?? userId;
  return {
    type,
    text: lines.join("\n"),
    has: (label: string) => !!find(label),
    id,
    options,
    url: (label: string) => new URL(String(get(label).url)),
    click: (label: string, value?: string) =>
      handle(press(user, id(label), value)),
    choose: (index: number, label = menu) =>
      handle(press(user, id(label), options(label)[index]?.value)),
  };
}
async function training(id = userId) {
  const staff = id === captain || id === alternate;
  const command = await handle(
    interaction({
      member: member(id),
      data: { name: staff ? "team" : "profile" },
    }),
  );
  // A player's profile card reaches Training by the tabs under Next.
  const tabs = staff ? command : await command.click("Next");
  const hub = await tabs.click("Training");
  return staff ? hub.click("Group ice") : hub;
}
async function film(id = userId) {
  return (await training(id)).click("Open ice and scrimmages");
}
async function archive(id = userId) {
  const hub = await training(id);
  const list = hub.has("More from Hone+") ? await film(id) : hub;
  return list.click("Scrimmages");
}
function link(
  page: Page,
  label: string,
  staff: boolean,
  params: Record<string, string>,
) {
  const url = page.url(label);
  expect(internalPath(url)).toBe(
    staff ? "/apps/gameday/team/hone" : "/apps/player/hone",
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({
    guild: guildId,
    sig: expect.any(String),
    team,
    ...params,
  });
}
function refused(page: Page) {
  expect(page.text).toMatch(/unavailable/);
  expect(page.has(menu)).toBe(false);
  expect(page.has("Practice drill")).toBe(false);
  expect(page.has("Watch replay")).toBe(false);
  expect(page.text).not.toMatch(
    /Look low|Low outlet|Practice ice|reported shift/,
  );
}

describe("Team resources from private Discord scrimmages", () => {
  it("pages team observations and limits measured positioning to the current, matched player", async () => {
    const name = "Choose an observation";
    await db((sql) => {
      publish(sql, date, {
        plays: [play],
        highlights: [],
        observations: {
          tag: "test",
          team: Array.from({ length: 26 }, (_, i) => ({
            kind: "wall",
            at: 3.4 + i * 8,
            read: "Blue meets purple at the boards.",
          })),
          positions: [
            {
              kind: "wide",
              number: 0,
              color: 14,
              at: 31.2,
              line: Array.from({ length: 8 }, (_, i) => [i * 24, 180]),
              peer: Array.from({ length: 8 }, (_, i) => [i * 24, -180]),
            },
          ],
        },
      });
      sql.exec(
        "UPDATE hone_studies SET motion=? WHERE team_id=? AND source=?",
        JSON.stringify({
          jerseys: [{ number: 0, color: 14, seconds: 42, at: 31 }],
          pairs: [],
        }),
        team,
        `scrimmage-${date}`,
      );
      sql.exec(
        "INSERT INTO hone_scrimmage_colors VALUES(?,?,0,14)",
        team,
        date,
      );
    });
    for (const id of [userId, peer, captain, alternate]) {
      const staff = id === captain || id === alternate;
      const notes = await (await archive(id)).click("Observations");
      expect(notes.text).toContain("Blue meets purple at the boards.");
      expect(notes.options(name)).toHaveLength(25);
      expect(
        notes
          .options(name)
          .some((o) => o.description.includes("Your positioning")),
      ).toBe(id === userId);
      link(notes, "Watch replay", staff, {
        section: "scrimmages",
        game: date,
        replay: "3.4",
      });
      const last = await notes.click("More observations");
      expect(last.options(name)).toHaveLength(id === userId ? 2 : 1);
      expect(
        (await last.click("Previous observations")).options(name),
      ).toHaveLength(25);
      const practice = await notes.click("Practice drill");
      expect(practice.text).toContain("Wall escape");
      expect((await practice.click("Back")).text).toBe(notes.text);
      expect(notes.has("TrainAway")).toBe(!staff);
    }
    const own = await (await (await training()).click("Reviews")).click(
      "Observations",
    );
    expect(own.text).toContain("Your positioning");
    expect(own.text).toContain("Separate lanes");
    link(own, "Watch replay", false, {
      section: "scrimmages",
      game: date,
      replay: "31.2",
      detail: "0",
    });
    const key = own.id("Practice drill");
    expect((await handle(press(peer, key))).text).toContain("unavailable");
    await db((sql) => sql.exec("DELETE FROM hone_scrimmage_colors"));
    expect((await own.click("Practice drill")).text).toContain("unavailable");
    expect((await own.choose(0, name)).text).toContain("unavailable");
    const chart = await (await archive()).click("Observations");
    await db((sql) => publish(sql, date, { plays: [play], highlights: [] }));
    expect((await chart.choose(0, name)).text).toContain("unavailable");
    expect((await archive()).has("Observations")).toBe(false);
  });
  it("shows a dated review and keeps team plays separate from the player's own shifts", async () => {
    const scene = {
      focus: "Check the middle",
      read: "There is an outlet below the puck.",
      limit: "The next pass is off camera.",
    };
    await db((sql) =>
      publish(sql, date, { plays: [{ ...play, scene }], highlights: [] }),
    );
    for (const id of [userId, captain, alternate]) {
      const staff = id !== userId;
      const hub = await training(id);
      const review = await hub.click(staff ? "Reviews" : "Reviews");
      expect(review.text).toContain(scene.read);
      expect(review.text).toContain(play.cue);
      expect(review.text).toContain("Team film · 1–0");
      expect(review.text).not.toMatch(/No clear observations|Other date/);
      expect(review.text.includes("During your reported shift 1")).toBe(!staff);
      link(review, "Team · 0:31", staff, {
        section: "scrimmages",
        game: date,
        replay: "31.625",
      });
      link(review, "Full review", staff, {
        section: staff ? "team" : "review",
        game: `scrimmage-${date}`,
      });
      if (staff) {
        const earlierReview = await review.choose(1, "Choose a game");
        expect(earlierReview.text).not.toContain(scene.read);
        expect(earlierReview.url("Watch replay").searchParams.get("game")).toBe(
          earlier,
        );
      }
    }
    const chart = await archive();
    const mine = await chart.choose(0, "Choose a jersey");
    expect((await mine.click("Reviews")).text).toContain(scene.read);
    expect((await training(peer)).has("Reviews")).toBe(false);
  });

  for (const [role, id] of [
    ["player", userId],
    ["captain", captain],
    ["alternate", alternate],
  ] as const)
    it(`opens the exact recording, drill and focus as a ${role}`, async () => {
      const staff = id !== userId;
      const page = await archive(id);
      expect(page.text).toContain("1 teaching play · 2 highlights");
      expect(page.options()).toHaveLength(3);
      expect(page.options()[0]).toMatchObject({
        label: play.title,
        description: "Teaching play · 0:31 from faceoff",
      });
      expect(JSON.stringify(page.options())).not.toMatch(
        /Player|#0|goalie|shift|report|Other date/i,
      );
      const example = await handle(
        press(id, page.id(menu), page.options()[0]?.value, 0),
      );
      expect(example.type).toBe(4);
      expect(example.text).toContain(play.cue);
      expect(example.text).toContain(play.rep);
      expect(example.text).toContain("3 skaters");
      expect(example.text.includes("During your reported shift 1")).toBe(
        !staff,
      );
      expect(example.text).not.toMatch(/#0|Player|Goalie|scored|assisted/);
      link(example, "Watch replay", staff, {
        section: "scrimmages",
        game: date,
        replay: "31.625",
      });
      const drill = await example.click("Practice drill");
      link(drill, "Open it", staff, { section: "1", detail: "3s" });
      const back = await drill.click("Back");
      expect(back.text).toBe(example.text);
      expect((await back.click("Back to scrimmage")).text).toBe(page.text);
      const focus = await example.click(staff ? "Game focus" : "My focus");
      expect(focus.text).toContain(play.cue);
      link(focus, "Animated lesson", staff, { section: "1", detail: "3s" });
      if (staff) {
        expect(example.has("TrainAway")).toBe(false);
        expect(example.text).not.toContain("TrainAway");
      } else {
        const movement = await example.click("TrainAway");
        expect(movement.url("Movement demo").href).toBe(
          focus.url("Movement demo").href,
        );
      }
      const moment = await example.choose(
        example.options().findIndex((x) => x.description.includes("3:30")),
      );
      expect(moment.text).toContain("Highlight · 3:30 from faceoff");
      expect(moment.text.includes("During your reported shift 2")).toBe(!staff);
      expect(moment.text).toContain("Shoot low from the catch");
      link(moment, "Watch replay", staff, {
        section: "scrimmages",
        game: date,
        replay: "210",
      });
      link(await moment.click("Practice drill"), "Open it", staff, {
        section: "6",
        detail: "2s",
      });
      const next = await moment.click(staff ? "Game focus" : "My focus");
      expect(next.text).toContain("3:30");
      link(next, "Animated lesson", staff, { section: "6", detail: "2s" });
      const goal = await page.choose(0, "Choose a goal");
      expect((await (await goal.choose(0)).click("Back to goal")).text).toBe(
        goal.text,
      );
    });

  it("keeps jersey zero and the exact shift on return without attributing a team example to the selected skater", async () => {
    for (const id of [userId, peer, captain]) {
      const page = await archive(id);
      for (const number of ["0", "8"]) {
        const shirt = await page.click("Choose a jersey", number);
        const shifted = await shirt.choose(1, "Choose a shift");
        const moment = await shifted.choose(
          shifted.options().findIndex((x) => x.description.includes("3:30")),
        );
        expect(moment.text.includes("During your reported shift 2")).toBe(
          id === userId && number === "0",
        );
        expect(moment.text).not.toMatch(/Player|#\d|goalie|scored|assisted/i);
        link(moment, "Watch replay", id === captain, {
          section: "scrimmages",
          game: date,
          replay: "210",
        });
        expect((await moment.click("Back to skater")).text).toBe(shifted.text);
      }
    }
  });

  it("uses the full recording's totals even when only some or none of its examples fit in the guide", async () => {
    await db((sql) => {
      publish(sql, date, {
        plays: [],
        highlights: Array.from({ length: 110 }, (_, i) => {
          const at = 1 + 3 * i;
          return { kind: "pass", before: at - 1, at, after: at + 1 };
        }),
      });
    });
    let page = await archive(captain);
    expect(page.text).toContain("110 highlights");
    const seen = new Set<string>();
    for (const size of [25, 25, 25, 25, 3]) {
      expect(page.options()).toHaveLength(size);
      for (const option of page.options()) seen.add(option.value);
      if (page.has("More examples")) page = await page.click("More examples");
    }
    expect(seen.size).toBe(103);
    expect(page.has("More examples")).toBe(false);
    link(await page.choose(2), "Watch replay", true, {
      section: "scrimmages",
      game: date,
      replay: "307",
    });
    expect(
      (await page.click("Previous examples")).options()[0]?.description,
    ).toContain("3:46");
    await db((sql) => {
      for (let d = 1; d <= 15; d++)
        insert(sql, `2029-11-${String(d).padStart(2, "0")}`);
      insert(sql, "2029-10-01", { plays: [play], highlights: [] });
    });
    const other = await (await archive()).click(
      "Choose a scrimmage",
      "2029-10-01",
    );
    expect(other.has(menu)).toBe(false);
    expect(other.text).toContain("1 teaching play");
    link(other, "Watch replay", false, {
      section: "scrimmages",
      game: "2029-10-01",
      replay: "0",
    });
    const empty = await other.click("Choose a scrimmage", "2029-11-01");
    expect(empty.has(menu)).toBe(false);
    expect(empty.text).not.toMatch(/teaching play|highlight/);
  });

  it("keeps an exact selection through reordering and a restart, including a zero timestamp", async () => {
    const zero = { ...play, index: 1, at: 0, start: 0, title: "Opening pass" };
    await db((sql) =>
      publish(sql, date, { plays: [play, zero], highlights: [] }),
    );
    const page = await archive();
    const request = press(userId, page.id(menu), page.options()[1]?.value);
    const first = await handle(request);
    expect(first.text).toContain("Teaching play · 0:00 from faceoff");
    link(first, "Watch replay", false, {
      section: "scrimmages",
      game: date,
      replay: "0",
    });
    await db((sql) =>
      publish(sql, date, { plays: [zero, play], highlights: [] }),
    );
    await evictDurableObject(workshop());
    const second = await handle(request);
    expect(second.text).toBe(first.text);
    expect(second.options()[0]?.default).toBe(true);
    await db((sql) => {
      for (const table of [
        "hone_jobs",
        "hone_budget_jobs",
        "hone_budget_staging",
        "hone_focus",
        "hone_game_focus",
        "hone_practice",
      ])
        expect(sql.exec(`SELECT * FROM ${table}`).toArray()).toEqual([]);
    });
  });

  it("fits simultaneous paging of dates, jerseys, shifts, goals and lessons on the longest team ID", async () => {
    await db((sql) => {
      for (let d = 1; d <= 24; d++)
        insert(sql, `2029-11-${String(d).padStart(2, "0")}`);
      const report = scrimmageFixture(date);
      const player = report.skaters[0];
      expect.assert(player);
      report.skaters = Array.from({ length: 26 }, (_, i) => ({
        ...player,
        number: i === 25 ? 99 : i,
        url: "",
        partners: [],
        seconds: 180,
        longest: 5,
        shifts: 36,
        shiftSeconds: Array(36).fill(5),
        shiftStarts: Array.from({ length: 36 }, (_, j) => 10 * j),
      }));
      report.goals = Array.from({ length: 26 }, (_, i) => ({
        at: 10 * i + 2,
        forTeam: i % 2 === 0,
      }));
      sql.exec(
        "UPDATE hone_scrimmages SET report=? WHERE local_date=?",
        JSON.stringify(report),
        date,
      );
      publish(sql, date, {
        plays: [],
        highlights: Array.from({ length: 26 }, (_, i) => ({
          kind: "shot",
          before: 10 * i + 1,
          at: 10 * i + 2,
          after: 10 * i + 3,
        })),
      });
    });
    const page = await archive(captain);
    const goal = await page.click("Later goals");
    const jersey = await goal.click("Higher numbers");
    const shift = await (await jersey.click("Later shifts")).choose(
      10,
      "Choose a shift",
    );
    expect(shift.text).toContain("Shift 36");
    for (const [report, back] of [
      [goal, "Back to goal"],
      [shift, "Back to skater"],
    ] as const) {
      const example = await report.click("More examples");
      const drill = await example.click("Practice drill");
      const restored = await drill.click("Back");
      expect(restored.text).toBe(example.text);
      expect((await restored.click(back)).text).toBe(report.text);
    }
  });

  it("rejects a changed setup at the same marker without substituting another drill", async () => {
    const page = await archive();
    const before = await page.choose(0);
    await db((sql) =>
      publish(sql, date, { plays: [{ ...play, count: 2 }], highlights: [] }),
    );
    refused(await page.choose(0));
    refused(await before.click("Practice drill"));
    const current = await (await archive()).choose(0);
    link(await current.click("Practice drill"), "Open it", false, {
      section: "1",
      detail: "2s",
    });
  });

  it("rejects an earlier edition even with an identical clock, lesson and return point", async () => {
    const page = await archive(captain);
    const example = await page.choose(0);
    const drill = await example.click("Practice drill");
    await db((sql) => {
      sql.exec(
        "UPDATE hone_scrimmages SET report=json_set(report,'$.video.rink.start',21) WHERE local_date=?",
        date,
      );
      publish(sql, date, { plays: [play], highlights: [] });
    });
    await evictDurableObject(workshop());
    refused(await page.choose(0));
    refused(await example.click("Practice drill"));
    refused(await example.click("Game focus"));
    refused(await drill.click("Back"));
    const refreshed = await archive(captain);
    expect(refreshed.options()).toHaveLength(1);
    const fresh = await refreshed.choose(0);
    expect(fresh.text).toBe(example.text);
    expect(fresh.has(menu)).toBe(false);
    expect(fresh.id("Game focus")).not.toBe(example.id("Game focus"));
  });

  it("rejects picks across dates, users, roles, report origins and malformed selections", async () => {
    const page = await archive();
    const old = await page.click("Choose a scrimmage", earlier);
    const jersey = await page.click("Choose a jersey", "8");
    const value = page.options()[0]?.value;
    expect.assert(value);
    expect((await old.choose(0)).text).toContain("Other date");
    refused(await old.click(menu, value));
    refused(await jersey.click(menu, value));
    refused(await handle(press(peer, page.id(menu), value)));
    const staff = await archive(captain);
    refused(
      await handle(
        press(
          captain,
          staff.id(menu).replace(":group-", ":train-"),
          staff.options()[0]?.value,
        ),
      ),
    );
    refused(await page.click(menu));
    refused(await page.click(menu, "1"));
    refused(await page.click(menu, "invalid.value"));
    const request = press(userId, page.id(menu), value);
    refused(
      await handle({
        ...request,
        data: { ...request.data, values: [value, value] },
      }),
    );
    const example = await page.choose(0);
    refused(await example.click("Practice drill", value));
    await db((sql) => {
      sql.exec("DELETE FROM hone_scrimmage_links");
    });
    refused(await page.choose(0));
    const current = await (await archive()).choose(0);
    expect(current.text).not.toContain("reported shift");
  });

  it("rejects stale choices after a goal or shift correction", async () => {
    const page = await archive(peer);
    const goal = await page.choose(0, "Choose a goal");
    const shirt = await page.click("Choose a jersey", "0");
    const shift = await shirt.choose(1, "Choose a shift");
    const example = await goal.choose(0);
    await db((sql) => {
      sql.exec(
        "UPDATE hone_scrimmages SET report=json_set(report,'$.goals[0].at',29) WHERE local_date=?",
        date,
      );
    });
    refused(await goal.choose(0));
    refused(await example.click("Back to goal"));
    expect((await page.choose(0)).text).toContain(play.cue);
    await db((sql) => {
      sql.exec(
        "UPDATE hone_scrimmages SET report=json_set(report,'$.skaters[0].shiftStarts[1]',209) WHERE local_date=?",
        date,
      );
      publish(sql, date, { plays: [play], highlights: [] });
    });
    refused(await shift.choose(0));
  });

  it("revalidates the grant and staff seat before every selection, drill and return", async () => {
    const page = await archive();
    const request = press(userId, page.id(menu), page.options()[0]?.value);
    const example = await handle(request);
    const staff = await archive(alternate);
    const teamExample = await staff.choose(0);
    await db((sql) =>
      setOverride(
        sql,
        { administrator: true },
        team,
        `${team}-c`,
        "player",
        "test",
        undefined,
        { captainRoleId: "", alternateRoleId: "" },
      ),
    );
    refused(await staff.choose(0));
    refused(await teamExample.click("Practice drill"));
    refused(await teamExample.click("Game focus"));
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    await evictDurableObject(workshop());
    refused(await handle(request));
    refused(await example.click("Practice drill"));
    refused(await example.click("My focus"));
    refused(await example.click("Back to scrimmage"));
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1");
      sql.exec("UPDATE hone_studies SET status='queued'");
    });
    refused(await page.choose(0));
    expect((await archive()).has(menu)).toBe(false);
  });
});

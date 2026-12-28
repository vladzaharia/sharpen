import { runInDurableObject } from "cloudflare:test";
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
import { messageSize } from "../src/discord-layout";
import type { Interaction, Message } from "../src/protocol";
import { keyOf } from "../src/team/coaching/discord-controls";
import { drillsFor } from "../src/team/coaching/next-step";
import { stepKey } from "../src/team/coaching/rating-types";
import { answersOf, rate, ratingsFor } from "../src/team/coaching/ratings";
import { stepList } from "../src/team/coaching/steps";
import { topics } from "../src/team/coaching/topics";
import { honeView } from "../src/team/coaching/view";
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
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const start = Date.UTC(2030, 0, 15, 20);
const personal = "tm:me:t:train",
  group = "tm:me:t:group";
const db = <T>(fn: (sql: SqlStorage, storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx.storage));
const actor = {
  guildId,
  userId,
  teamId: "t",
  staff: false,
  review: false,
  admin: false,
  personId: "t-a",
  now: start / 1000,
};
/** What is stored of the reader's ratings, by subject key. */
const stored = (staff = false) =>
  db((sql) => {
    const data = honeView(sql, { ...actor, staff, now: Date.now() / 1000 });
    return ratingsFor(sql, actor, answersOf(sql, actor, data)).mine;
  });

function read(sql: SqlStorage, at: number, metric: string, observed: number) {
  const id = `internal-past-${at}`;
  sql.exec(
    `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
    VALUES(?,'job-past',?,'rink',?,?,?,95,?)`,
    id,
    id,
    at - 2,
    at + 2,
    at,
    start / 1000 + 864000,
  );
  sql.exec(
    "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) VALUES(?,'home',?,?,0.95,0,?)",
    id,
    metric,
    observed,
    at,
  );
}

beforeEach(async () => {
  vi.setSystemTime(start);
  await db((sql, storage) => {
    storage.kv.put("guild-id", guildId);
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,'t-a','[]')",
      userId,
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    seedGame(sql, "t", "past", 1, {});
    sql.exec(`INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
      SELECT 'job-'||id,team_id,id,id,'own',kind,'staff','complete',ends_at,ends_at,starts_at,ends_at,
      team_id,json_array('name','wolves'),'Ice Owls','Wolves','home','{}','{}',1 FROM games WHERE id='past'`);
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('job-past',0,'t-a',0)",
    );
    read(sql, 5, "touch", 0);
    read(sql, 15, "touch", 1);
  });
});

type Part = Record<string, unknown> & { type: number };
function press(custom_id: string, value?: string, flags = 64) {
  return interaction({
    type: 3,
    member: {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: "0",
    },
    message: { id: nextId(), flags },
    data: { custom_id, values: value === undefined ? undefined : [value] },
  });
}
/** The sent comment form; without flags, from no private message. */
function submit(custom_id: string, text: string, flags: number | null = 64) {
  return interaction({
    type: 5,
    member: {
      user: { id: userId, username: "Skater" },
      roles: [],
      permissions: "0",
    },
    ...(flags !== null && { message: { id: nextId(), flags } }),
    data: {
      custom_id,
      components: [
        { type: 18, component: { type: 4, custom_id: "comment", value: text } },
      ],
    },
  });
}

async function send(i: Interaction) {
  const reply = (await shown(await workshop().handle(i))) as {
    type: number;
    data: Message;
  };
  const { data, type } = reply;
  if (type === 9) return { type, data, text: "", buttons: [], all: "" };
  // Only the reader's own private message ever shows a rating.
  expect(data.flags).toBe(32832);
  expect(messageSize(data).components).toBeLessThanOrEqual(40);
  const { lines, controls } = partsOf(data);
  for (const item of controls)
    if (item.custom_id) {
      expect(String(item.custom_id).length).toBeLessThanOrEqual(100);
      expect(parseTeamId(String(item.custom_id))).not.toBeNull();
      // This team's id has one letter; a real one has 36.
      if (String(item.custom_id).includes("-rate"))
        expect(String(item.custom_id).length + 35).toBeLessThanOrEqual(100);
    }
  const rows: Part[][] = [];
  const walk = (parts: Part[]) => {
    for (const part of parts)
      if (part.type === 1) rows.push(part.components as Part[]);
      else if (part.components) walk(part.components as Part[]);
  };
  walk((data.components ?? []) as unknown as Part[]);
  for (const found of rows) expect(found.length).toBeLessThanOrEqual(4);
  return {
    type,
    data,
    text: lines.join("\n"),
    buttons: rows
      .filter((found) => found[0]?.type === 2)
      .map((found) => found.map((b) => String(b.label))),
    all: JSON.stringify(data),
  };
}
type Page = Awaited<ReturnType<typeof send>>;
function button(page: Page, label: string) {
  const found = partsOf(page.data).controls.find((c) => c.label === label);
  expect.assert(found, `Missing ${label}: ${page.all}`);
  return { id: String(found.custom_id), style: found.style as number };
}
const click = (page: Page, label: string) =>
  send(press(button(page, label).id));
const clip = () => send(press(`${personal}-review`));
/** A pressed or marked button is primary. */
const marked = (page: Page, label: string) => button(page, label).style === 1;

/** The written review needs two games. */
const secondGame = () =>
  db((sql) => {
    seedGame(sql, "t", "early", 3, {});
    sql.exec(`INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
        home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
        SELECT 'job-'||id,team_id,id,id,'own',kind,'staff','complete',ends_at,ends_at,starts_at,ends_at,
        team_id,json_array('name','wolves'),'Ice Owls','Wolves','home','{}','{}',1 FROM games WHERE id='early'`);
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES('job-early',0,'t-a',0)",
    );
    sql.exec(
      "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) SELECT 'early-'||id,'job-early',source,angle,start,end,at,score,expires FROM hone_clips",
    );
    sql.exec(
      "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) SELECT 'early-'||clip,side,metric,observed,confidence,jersey,at FROM hone_reads",
    );
  });

describe("Thumbs under a play", () => {
  it("draws two unmarked buttons under the clip, and none without the reader's rating right", async () => {
    const page = await clip();
    expect(page.buttons).toContainEqual(["Helpful", "Not helpful"]);
    expect(marked(page, "Helpful")).toBe(false);
    expect(button(page, "Helpful").id).toContain("rate-up:");
    expect(button(page, "Not helpful").id).toContain("rate-down:");
  });

  it("saves the press, then asks what was off in the same message", async () => {
    const before = await clip();
    const page = await click(before, "Not helpful");
    expect(Object.values(await stored())).toEqual([{ verdict: "down" }]);
    expect(page.type).toBe(7);
    expect(page.text).toContain("What was off?");
    expect(page.text).toContain("### Your first touch got away from you");
    expect(page.buttons).toEqual([
      ["Not me", "Didn’t happen", "Not useful", "Comment"],
      ["Back"],
    ]);
  });

  it("marks a reason at its press and takes it back at the next", async () => {
    const asked = await click(await clip(), "Not helpful");
    const given = await click(asked, "Didn’t happen");
    expect(Object.values(await stored())).toEqual([
      { verdict: "down", reason: "didntHappen" },
    ]);
    expect(marked(given, "Didn’t happen")).toBe(true);
    expect(marked(given, "Not me")).toBe(false);
    // The same press again, from the message as it was before: nothing turns.
    await click(asked, "Didn’t happen");
    expect(Object.values(await stored())).toEqual([
      { verdict: "down", reason: "didntHappen" },
    ]);
    const taken = await click(given, "Didn’t happen");
    expect(Object.values(await stored())).toEqual([{ verdict: "down" }]);
    expect(marked(taken, "Didn’t happen")).toBe(false);
  });

  it("shows the message's own buttons again, the thumb marked, and takes it back", async () => {
    const before = await clip();
    const asked = await click(before, "Not helpful");
    const back = await click(asked, "Back");
    expect(back.text).not.toContain("What was off?");
    expect(back.buttons).toContainEqual(["Helpful", "Not helpful"]);
    expect(marked(back, "Not helpful")).toBe(true);
    expect((await clip()).all).toContain("rate-down-off:");
    const none = await click(back, "Not helpful");
    expect(await stored()).toEqual({});
    expect(marked(none, "Not helpful")).toBe(false);
  });

  it("saves helpful with no second step and offers a comment", async () => {
    const before = await clip();
    const page = await click(before, "Helpful");
    expect(Object.values(await stored())).toEqual([{ verdict: "up" }]);
    expect(page.buttons).toContainEqual(["Helpful", "Not helpful", "Comment"]);
    expect(marked(page, "Helpful")).toBe(true);
    // The first message's button says the same again: still up.
    await click(before, "Helpful");
    expect(Object.values(await stored())).toEqual([{ verdict: "up" }]);
  });

  it("never turns back a later press when a delivery arrives late", async () => {
    const before = await clip();
    const up = press(button(before, "Helpful").id);
    await send(up);
    await click(before, "Not helpful");
    await send(up);
    expect(Object.values(await stored())).toEqual([{ verdict: "down" }]);
  });

  it("takes a comment in a form of one text field and writes it nowhere", async () => {
    const asked = await click(await clip(), "Not helpful");
    const given = await click(asked, "Not useful");
    const opened = await send(press(button(given, "Comment").id));
    expect(opened.type).toBe(9);
    const modal = opened.data as unknown as {
      custom_id: string;
      title: string;
      components: {
        description: string;
        component: { type: number; max_length: number };
      }[];
    };
    expect(modal.title).toBe("What was off?");
    expect(modal.components).toHaveLength(1);
    expect(modal.components[0]).toMatchObject({
      description: "Your team never sees this.",
      component: { type: 4, max_length: 300 },
    });
    expect(modal.custom_id.length).toBeLessThanOrEqual(100);
    // Dismissed, nothing has been sent: what is stored stays.
    expect(Object.values(await stored())).toEqual([
      { verdict: "down", reason: "notUseful" },
    ]);
    const sent = await send(submit(modal.custom_id, "@everyone wrong shift"));
    expect(Object.values(await stored())).toEqual([
      { verdict: "down", reason: "notUseful", noted: true },
    ]);
    expect(sent.type).toBe(7);
    expect(sent.all).not.toContain("wrong shift");
    expect(marked(sent, "Not helpful")).toBe(true);
    expect((await clip()).all).not.toContain("wrong shift");
  });

  it("says the comment is saved when the form came from no private message", async () => {
    const asked = await click(await clip(), "Not helpful");
    const opened = await send(press(button(asked, "Comment").id));
    const id = (opened.data as unknown as { custom_id: string }).custom_id;
    const sent = await send(submit(id, "late", null));
    expect(sent.text).toContain("Comment saved");
    expect(sent.all).not.toContain("late");
  });

  it("says nothing changed for an empty form from no private message", async () => {
    const asked = await click(await clip(), "Not helpful");
    const opened = await send(press(button(asked, "Comment").id));
    const id = (opened.data as unknown as { custom_id: string }).custom_id;
    const sent = await send(submit(id, "  ", null));
    expect(sent.text).toContain("Nothing changed");
    expect(sent.text).not.toContain("saved");
    expect(Object.values(await stored())).toEqual([{ verdict: "down" }]);
  });

  it("says Saved, never a refusal, when the page cannot be drawn again", async () => {
    const id = button(await clip(), "Helpful").id;
    // A view the reader has no clips in: the save stands and the redraw refuses.
    const sent = await send(press(`${id.replace(/\.[sg]$/, "")}.g`));
    expect(Object.values(await stored())).toEqual([{ verdict: "up" }]);
    expect(sent.type).toBe(4);
    expect(sent.text).toContain("Saved");
    expect(sent.text).not.toContain("unavailable");
  });

  it("says how long to wait once an hour has had too many presses", async () => {
    const before = await clip();
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_rating_hours(discord_id,since,count) VALUES(?,?,120)",
        userId,
        Math.floor(Date.now() / 1000) - 600,
      );
    });
    const refused = await click(before, "Helpful");
    expect(refused.type).toBe(4);
    expect(refused.text).toContain("Too many tries. Try again in 50 min");
    expect(await stored()).toEqual({});
  });

  it("saves nothing for a clip that is gone and gives a way on", async () => {
    const page = await clip();
    await db((sql) => {
      sql.exec("DELETE FROM hone_reads");
    });
    const gone = await click(page, "Not helpful");
    expect(gone.text).toContain("This clip has changed.");
    expect(button(gone, "Reviews").id).toContain("-review");
    await db((sql) => {
      read(sql, 25, "touch", 0);
    });
    expect(await stored()).toEqual({});
  });

  it("is never shown in a channel: a press on a shared message answers privately", async () => {
    const page = await clip();
    const direct = (await workshop().handle(
      press(button(page, "Helpful").id, undefined, 0),
    )) as unknown as { type: number };
    // A new private reply, at once or after the picture: never an edit of the shared message.
    expect([4, 5]).toContain(direct.type);
  });
});

describe("Thumbs under a step and a written review", () => {
  it("offers only Not useful on a step", async () => {
    const step = await send(press(`${personal}-develop:skater`));
    const asked = await click(step, "Not helpful");
    expect(asked.buttons).toEqual([["Not useful", "Comment"], ["Back"]]);
    const [key] = Object.keys(await stored());
    // By the drill's own id: its place in the list moves when the list changes, under an old message.
    expect(
      stepList.steps.flatMap((s) =>
        drillsFor(s).map((drill) => stepKey(s.id, drill.id)),
      ),
    ).toContain(key);
    expect(marked(await click(asked, "Back"), "Not helpful")).toBe(true);
    expect(button(asked, "Back").id).toContain(keyOf(String(key)));
  });

  it("says of a step that is gone that this has changed, not a clip", async () => {
    const step = await send(press(`${personal}-develop:skater`));
    const id = button(step, "Not helpful").id;
    const gone = await send(
      press(id.replace(/[0-9a-f]{16}/, "0000000000000000")),
    );
    expect(gone.text).toContain("This has changed.");
    expect(gone.text).not.toContain("clip");
    expect(await stored()).toEqual({});
  });

  it("puts a topic found not useful after the others in the report", async () => {
    await db((sql) => {
      for (const at of [25, 35]) read(sql, at, "support", 1);
    });
    const order = async () => {
      const page = await send(press(`${personal}-report`));
      const select = partsOf(page.data).controls.find(
        (found) => found.placeholder === "Pick a finding",
      );
      expect.assert(select, `No findings list: ${page.all}`);
      return (select.options as { label: string }[]).map((o) => o.label);
    };
    expect(await order()).toEqual([topics.touch.name, topics.support.name]);
    await db((sql) => {
      const reader = { ...actor, now: Date.now() / 1000 };
      const data = honeView(sql, reader);
      const [key] = [...answersOf(sql, reader, data).keys()].filter(
        (found) => found.startsWith("play:") && found.endsWith(".touch"),
      );
      rate(sql, reader, data, String(key), {
        verdict: "down",
        reason: "notUseful",
      });
    });
    expect(await order()).toEqual([topics.support.name, topics.touch.name]);
  });

  it("keeps the thumbs on the written review through the press", async () => {
    await secondGame();
    const review = await send(press(`${personal}-review:skater.overall`));
    const up = await click(review, "Helpful");
    const [key] = Object.keys(await stored());
    expect(key).toMatch(/^review:all\.me\./);
    expect(marked(up, "Helpful")).toBe(true);
  });
});

/** The form "Comment" opens, filled in and sent. */
async function comment(page: Page) {
  const form = await send(press(button(page, "Comment").id));
  const { custom_id } = form.data as unknown as { custom_id: string };
  return send(submit(custom_id, "Not for me"));
}
/** "Not helpful", then "Not useful": what moves a piece after the others. */
const notUseful = async (page: Page) =>
  click(await click(page, "Not helpful"), "Not useful");
/** The names a list of the page offers, in their order. */
const offered = (page: Page, list: string) =>
  partsOf(page.data)
    .controls.filter((c) => String(c.custom_id).includes(`-${list}`))
    .flatMap((c) =>
      ((c.options as { label: string }[] | undefined) ?? []).map((o) =>
        o.label.replace(/^\d+ of \d+: /, ""),
      ),
    );

describe("The piece being answered", () => {
  it("is the written review that was pressed, until the page is opened afresh", async () => {
    await db((sql) => {
      read(sql, 25, "support", 0);
      read(sql, 35, "support", 0);
    });
    await secondGame();
    const open = () => send(press(`${personal}-review:skater.overall`));
    const [shownFirst, other] = ["passing lane", "first touch across"];
    const first = await open();
    expect(first.text).toContain(shownFirst);

    const off = await notUseful(first);
    expect(off.text).toContain(shownFirst);
    expect(off.text).not.toContain(other);
    expect(marked(off, "Not useful")).toBe(true);

    const sent = await comment(off);
    expect(sent.text).toContain(shownFirst);
    expect(sent.text).not.toContain(other);
    expect(marked(sent, "Not helpful")).toBe(true);

    expect((await click(off, "Back")).text).toContain(other);
    expect((await open()).text).toContain(other);
  });

  it("is the step and drill that were pressed", async () => {
    const suggested = await send(press(`${personal}-develop:skater`));
    const [goal] = partsOf(suggested.data).controls.filter((c) =>
      String(c.custom_id).includes("-goal:"),
    );
    const asked = await send(press(String(goal?.custom_id), "first-touch"));
    await click(asked, "Start here");
    const open = () => send(press(`${personal}-develop:skater`));
    const first = await open();
    const [onIce] = first.text.match(/\*\*On ice:\*\*.*/) ?? [];
    expect.assert(onIce);

    const off = await notUseful(first);
    expect(off.text).toContain(onIce);
    const sent = await comment(off);
    expect(sent.text).toContain(onIce);
    expect(marked(sent, "Not helpful")).toBe(true);

    expect((await click(off, "Back")).text).not.toContain(onIce);
    expect((await open()).text).not.toContain(onIce);
  });

  it("is what a clip was shown for, when it shows two things", async () => {
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at) SELECT clip,side,'support',observed,confidence,jersey,at FROM hone_reads",
      );
    });
    const heading = (page: Page) => page.text.match(/^### .*/m)?.[0];
    const first = await clip();

    const off = await notUseful(first);
    expect(heading(off)).toBe(heading(first));
    const sent = await comment(off);
    expect(heading(sent)).toBe(heading(first));
    expect(marked(sent, "Not helpful")).toBe(true);

    expect(heading(await clip())).not.toBe(heading(first));
  });
});

describe("Thumbs on the group's pages", () => {
  it("leaves a plain team page without them", async () => {
    const hub = await send(press(group));
    expect(hub.all).not.toContain("rate-up");
  });

  it("takes them on one opponent's habit, within a full page", async () => {
    await db((sql) => {
      setOverride(
        sql,
        { administrator: true },
        "t",
        "t-a",
        "captain",
        "test",
        undefined,
        { captainRoleId: "", alternateRoleId: "" },
      );
      seedGame(sql, "t", "next", -1, {});
      sql.exec("UPDATE games SET status='scheduled' WHERE id='next'");
      let at = 100;
      for (const metric of ["scout1", "scout2", "scout3", "scout4"])
        for (const observed of [1, 1, 0]) {
          at += 10;
          read(sql, at, metric, observed);
          sql.exec(
            "UPDATE hone_reads SET side='away',jersey=NULL WHERE clip=?",
            `internal-past-${at}`,
          );
        }
    });
    const page = await send(press(`${group}-scout`));
    const asked = await click(page, "Not helpful");
    expect(asked.buttons).toEqual([
      ["Wrong team", "Didn’t happen", "Not useful", "Comment"],
      ["Back"],
    ]);
    const back = await click(asked, "Back");
    expect(marked(back, "Not helpful")).toBe(true);
    expect(Object.keys(await stored(true))[0]).toMatch(/^habit:.+\.scout/);
    const order = offered(back, "scout:");
    const again = await click(await click(back, "Not helpful"), "Not helpful");
    const sent = await comment(await click(again, "Not useful"));
    expect(offered(sent, "scout:")).toEqual(order);
    expect(offered(await send(press(`${group}-scout`)), "scout:")).not.toEqual(
      order,
    );
  });
});

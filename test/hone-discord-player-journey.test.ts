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
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const captain = nextId();
const peer = nextId();
const latest = "2029-12-30";
const earlier = "2029-12-23";
const play = {
  index: 0,
  step: 1,
  at: 17.5,
  start: 10,
  end: 22,
  title: "Find the low outlet",
  drill: 1,
  count: 3,
  cue: "Look low before pickup.",
  rep: "Pass to the open side.",
};
const db = <T>(f: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, ctx) => f(ctx.storage.sql));
function report(sql: SqlStorage, date: string, study?: StudyLessons) {
  sql.exec(
    "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
    date,
    JSON.stringify(scrimmageFixture(date)),
  );
  if (study)
    sql.exec(
      "UPDATE hone_studies SET status='ready',lessons=? WHERE team_id='t' AND source=?",
      JSON.stringify(study),
      `scrimmage-${date}`,
    );
}
beforeEach(async () => {
  await runInDurableObject(workshop(), (_, { storage }) => {
    storage.kv.put("guild-id", guildId);
    const { sql } = storage;
    seedTeam(sql, "t");
    for (const [i, id] of [userId, captain, peer].entries())
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,'[]')",
        id,
        `t-${"abc"[i]}`,
      );
    setOverride(
      sql,
      { administrator: true },
      "t",
      "t-b",
      "captain",
      "test",
      undefined,
      { captainRoleId: "", alternateRoleId: "" },
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
  });
});

const member = (id: string) => ({
  user: { id, username: "Skater" },
  roles: [],
  permissions: "0",
});
type Choice = { label: string; value: string; default?: boolean };
async function handle(request: Interaction) {
  const response = await shown(await workshop().handle(request));
  expect.assert("type" in response && "data" in response);
  expect([4, 7]).toContain(response.type);
  const data = response.data as Message;
  if (request.data?.custom_id === "tm:me:-:link") {
    // The existing picker edits the private response in place.
    expect(request.message?.flags).toBe(64);
    expect(response.type).toBe(7);
    expect(data.flags).toBe(32832);
  } else expect(data.flags).toBeOneOf([32832, 32836]);
  expect(data.allowed_mentions).toEqual({ parse: [] });
  expect(messageSize(data).components).toBeLessThanOrEqual(40);
  expect(JSON.stringify(data)).not.toMatch(
    /test-video|\.mp4|\/api\/|skyblue-hockey/,
  );
  const { lines, controls } = partsOf(data);
  const ids = controls.flatMap((x) =>
    x.custom_id ? [String(x.custom_id)] : [],
  );
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids)
    if (id.startsWith("tm:me:")) expect(parseTeamId(id)).not.toBeNull();
  // The same choice under the name the Hone+ home gives it.
  const now = (name: string) =>
    ({
      Coaching: "Team review",
      TrainAway: "Off the ice",
      Training: "Hone+",
    })[name];
  const named = (name?: string) =>
    controls.find((b) => b.label === name || b.placeholder === name) ??
    controls
      .filter((b) => b.options)
      .flatMap((b) =>
        (b.options as { label: string; value: string }[])
          .filter(
            (o) =>
              o.label === name && String(b.custom_id).endsWith(":train-more"),
          )
          .map(
            (o) =>
              ({ ...b, custom_id: `${b.custom_id}=${o.value}` }) as typeof b,
          ),
      )[0];
  const find = (name: string) => {
    const other = now(name);
    return named(name) ?? (other ? named(other) : undefined);
  };
  const get = (name: string) => {
    const control = find(name);
    if (!control) throw Error(`Missing ${name} in ${lines.join(" ")}`);
    return control;
  };
  return {
    text: lines.join("\n"),
    has: (name: string) => !!find(name),
    id: (name: string) => String(get(name).custom_id),
    options: (name: string) => get(name).options as Choice[],
    url: (name: string) => new URL(String(get(name).url)),
  };
}
function click(custom_id: string, id = userId, value?: string) {
  [custom_id = "", value = value] = custom_id.split("=");
  return handle(
    interaction({
      type: 3,
      member: member(id),
      message: { id: nextId(), flags: 64 },
      data: { custom_id, values: value === undefined ? undefined : [value] },
    }),
  );
}
/** The two lists under "More from Hone+", or the page itself without them. */
const under =
  (label: string) =>
  (page: Awaited<ReturnType<typeof handle>>, who = userId) =>
    page.has("More from Hone+") ? click(page.id(label), who) : page;
const filmList = under("Open ice and scrimmages");
const drillsOf = under("Drills and my plan");
async function training(id = userId) {
  const profile = await handle(
    interaction({ member: member(id), data: { name: "profile" } }),
  );
  // Training is a tab under Next; Next itself answers late when it has a game to draw.
  profile.id("Next");
  return click("tm:me:-:train", id);
}

describe("Private scrimmage jerseys in Discord", () => {
  const unmatched = "2029-12-16";
  const jerseys = "Choose a jersey";
  const dates = "Choose a scrimmage";
  const compare = "Compare dates";
  const mismatch = "That's not me";
  const submit = "Remove it";

  beforeEach(async () => {
    await db((sql) => {
      report(sql, unmatched);
      report(sql, earlier);
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES('t',?,8,'t-a'),('t',?,0,'t-c'),('t',?,0,'t-c')",
        earlier,
        earlier,
        unmatched,
      );
      // The latest report matches the team sheet. The older chart was
      // confirmed separately, before the viewer changed jerseys.
      sql.exec(`INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,position,first_seen,last_seen)
        VALUES ('p','l','s','mine-t','ref-t-a','0','S',1,1),('p','l','s','mine-t','ref-t-c','8','S',1,1)`);
      report(sql, latest, { plays: [play], highlights: [] });
    });
  });

  async function archive() {
    return click((await filmList(await training())).id("Scrimmages"));
  }

  it("offers the player's existing league picker and leaves assignment to the confirmed link", async () => {
    await db((sql) => {
      sql.exec(`DELETE FROM player_league_links WHERE person_id='t-a';
        INSERT INTO link_suggestions(kind,subject_id,target_ref,confidence,evidence,source,created_at)
        VALUES ('player-league','t-a','p:l:ref-t-a',0.85,'{}','system',1)`);
    });
    const hub = await training();
    const picker = await click(
      (await filmList(hub)).id("Review my roster match"),
    );
    expect(picker.options("Pick your name").map((item) => item.value)).toEqual([
      "p:l:ref-t-a",
      "none",
    ]);
    expect(
      (await filmList(await training(peer), peer)).has(
        "Review my roster match",
      ),
    ).toBe(false);
    expect(
      await db((sql) =>
        sql
          .exec(
            "SELECT number FROM scrimmage_assignments WHERE team_id='t' AND local_date=? AND person_id='t-a'",
            latest,
          )
          .toArray(),
      ),
    ).toEqual([]);
  });

  it("follows my dated jersey in both directions and skips an unconfirmed date even when the number exists", async () => {
    const page = await archive();
    const zero = await click(page.id(jerseys), userId, "0");
    expect(zero.text).toContain("Your jersey");
    expect(zero.options(compare).map((o) => o.value)).toEqual([
      latest,
      earlier,
    ]);
    expect(zero.options(compare)[1]?.label).toContain("#8");
    const old = await click(zero.id(compare), userId, earlier);
    expect(old.text).toContain("Your jersey");
    expect(old.url("Full review").searchParams.get("detail")).toBe("8");
    expect(old.options(jerseys)[0]?.label).toBe("Skater #8 · you");
    const current = await click(old.id(compare), userId, latest);
    expect(current.url("Watch replay").searchParams.get("detail")).toBe("0");
    expect((await click(page.id(dates), userId, earlier)).text).toBe(old.text);
    expect((await click(page.id(dates), userId, latest)).text).toBe(zero.text);
    const team = await click(page.id(dates), userId, unmatched);
    expect(team.text).toContain("Video score");
    expect(team.options(jerseys).some((o) => o.label.includes("you"))).toBe(
      false,
    );
    expect(team.has(mismatch)).toBe(false);
    expect((await click(zero.id(compare), userId, unmatched)).text).toContain(
      "unavailable",
    );
    const other = await click(old.id(jerseys), userId, "0");
    expect(other.text).not.toContain("Your jersey");
    expect(other.has(mismatch)).toBe(false);
    expect(other.options(compare).map((o) => o.value)).toEqual([
      latest,
      earlier,
      unmatched,
    ]);
  });

  it("corrects just the selected automatic match and keeps the team report, examples and other dates", async () => {
    const page = await archive();
    const mine = await click(page.id(jerseys), userId, "0");
    const ask = await click(mine.id(mismatch));
    expect(ask.text).toContain("#0");
    expect(ask.text).toContain("Dec 30");
    expect((await click(ask.id("Keep it"))).text).toBe(mine.text);
    await evictDurableObject(workshop());
    const done = await click(ask.id(submit));
    expect(done.text).toContain("Removed from your reviews");
    expect(done.has("Reviews")).toBe(true);
    const team = await click(done.id("Back to scrimmage"));
    expect(team.text).toContain("Video score");
    expect(team.has("Choose a team resource")).toBe(true);
    expect((await click(team.id(jerseys), userId, "0")).has(mismatch)).toBe(
      false,
    );
    expect((await click(team.id(jerseys), peer, "8")).has(mismatch)).toBe(true);
    expect((await click(team.id(dates), userId, earlier)).has(mismatch)).toBe(
      true,
    );
    expect((await click(ask.id(submit))).text).toContain("unavailable");
    expect(
      await db((sql) =>
        sql
          .exec(
            "SELECT person_id, before FROM team_audit WHERE subject='scrimmage-link'",
          )
          .toArray(),
      ),
    ).toEqual([{ person_id: "t-a", before: JSON.stringify([latest, 0]) }]);
  });

  it("keeps a correction available beyond the recap and first menu page, without falling back to another skater", async () => {
    const oldest = "2029-11-01";
    await db((sql) => {
      for (let d = 1; d <= 24; d++)
        report(sql, `2029-11-${String(d).padStart(2, "0")}`);
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES('t',?,8,'t-a'),('t',?,0,'t-c')",
        oldest,
        oldest,
      );
    });
    const hub = await training();
    expect(
      (await click(hub.id("Reviews"))).options("Choose a game"),
    ).toHaveLength(10);
    const page = await click((await filmList(hub)).id("Scrimmages"));
    const zero = await click(page.id(jerseys), userId, "0");
    const old = await click(zero.id("Older dates"));
    expect(old.url("Full review").searchParams.get("game")).toBe(oldest);
    expect(old.url("Full review").searchParams.get("detail")).toBe("8");
    expect(old.options(compare)[0]).toMatchObject({
      value: oldest,
      default: true,
    });
    const ask = await click(old.id(mismatch));
    expect(ask.text).toContain("#8");
    expect((await click(ask.id(submit))).text).toContain(
      "Removed from your reviews",
    );
    expect((await click(zero.id("Older dates"))).text).toContain("unavailable");
    const links = await db((sql) =>
      sql
        .exec(
          "SELECT number,person_id FROM hone_scrimmage_links WHERE local_date=?",
          oldest,
        )
        .toArray(),
    );
    expect(links).toEqual([{ number: 0, person_id: "t-c" }]);
  });

  it("binds both correction paths to the observed sweater for that date", async () => {
    await db((sql) => {
      const jerseys = [9, 4].map((color) => ({
        number: 8,
        color,
        seconds: 90,
        at: 45,
      }));
      sql.exec(
        "UPDATE hone_studies SET status='ready',motion=? WHERE source=?",
        JSON.stringify({ jerseys, pairs: [] }),
        `scrimmage-${earlier}`,
      );
      sql.exec("INSERT INTO hone_scrimmage_colors VALUES('t',?,8,9)", earlier);
    });
    const page = await archive();
    const old = await click(page.id(dates), userId, earlier);
    expect(old.text).toContain("Your jersey · Blue");
    expect((await click(old.id(jerseys), userId, "0")).text).not.toContain(
      "Blue",
    );
    const ask = await click(old.id(mismatch));
    expect(ask.text).toContain("#8 · Blue");
    // Home opens the newest game; the games together are one press past it.
    const newest = await click((await training()).id("Reviews"));
    const reviews = await click(newest.id("Overall"));
    expect(reviews.text).toContain("Next shift");
    expect(reviews.url("Full review").searchParams.has("game")).toBe(false);
    expect(reviews.has("That's not me")).toBe(false);
    expect(reviews.has("Practice a drill")).toBe(true);
    const review = await click(
      reviews.id("Choose a game"),
      userId,
      reviews.options("Choose a game")[1]?.value,
    );
    expect(review.text).not.toContain("Next shift");
    expect((await click(review.id("Overall"))).text).toBe(reviews.text);
    const confirm = await click(review.id(mismatch));
    await db((sql) => {
      sql.exec(
        "UPDATE hone_scrimmage_colors SET color=4 WHERE local_date=?",
        earlier,
      );
    });
    for (const pending of [ask, confirm])
      expect((await click(pending.id(submit))).text).toContain(
        "Review changed",
      );
    const changed = await click(page.id(dates), userId, earlier);
    expect(changed.text).toContain("Your jersey · Red");
    expect((await click(changed.id(mismatch))).text).toContain("#8 · Red");
  });

  it("rejects mismatches from a peer, a group control, a changed chart or a withdrawn grant", async () => {
    const page = await archive();
    const mine = await click(page.id(jerseys), userId, "0");
    const ask = await click(mine.id(mismatch));
    const group = await click(
      (await training(captain)).id("Group ice"),
      captain,
    );
    const staff = await click(group.id("Scrimmages"), captain);
    expect((await click(staff.id(jerseys), captain, "0")).has(mismatch)).toBe(
      false,
    );
    for (const id of [mine.id(mismatch), ask.id(submit)]) {
      expect((await click(id, peer)).text).toContain("Review changed");
      expect(
        (await click(id.replace(":train-", ":group-"), captain)).text,
      ).toContain("unavailable");
    }
    await db((sql) => {
      sql.exec(
        "UPDATE hone_scrimmages SET revision=revision+1 WHERE local_date=?",
        latest,
      );
    });
    expect((await click(mine.id(mismatch))).text).toContain("Review changed");
    expect((await click(ask.id(submit))).text).toContain("Review changed");
    const next = await click(
      (await click(page.id(jerseys), userId, "0")).id(mismatch),
    );
    await db((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    await evictDurableObject(workshop());
    expect((await click(next.id(submit))).text).toContain("unavailable");
    expect(
      await db((sql) =>
        sql
          .exec("SELECT 1 FROM team_audit WHERE subject='scrimmage-link'")
          .toArray(),
      ),
    ).toEqual([]);
  });
});

describe("Player training from scrimmage reports in Discord", () => {
  it("opens the newest indexed date even when an older play ranks ahead of a highlight", async () => {
    await db((sql) => {
      report(sql, earlier, { plays: [play], highlights: [] });
      report(sql, latest, {
        plays: [],
        highlights: [{ kind: "goal", before: 80, at: 81.5, after: 83 }],
      });
      seedGame(sql, "t", "next", -1, {});
      sql.exec("UPDATE games SET status='scheduled' WHERE id='next'");
    });
    const hub = await training();
    const coaching = await click(hub.id("Coaching"));
    expect(coaching.text).toContain("Shoot low from the catch");
    expect(coaching.text).toContain("1:21");
    expect(coaching.text).not.toMatch(
      /No observations|Reviews|Official|Wolves|on ice|scored|shift|Goalie/i,
    );
    expect(hub.has("Reviews")).toBe(false);
    expect((await drillsOf(hub)).has("Game prep")).toBe(true);
    expect((await filmList(hub)).has("Game replays")).toBe(false);
    expect(hub.has("Group ice")).toBe(false);
    expect((await click(hub.id("My focus"))).text).toContain("1:21");
    const drill = await click(coaching.id("OnIce"));
    const demo = drill.url("Open it");
    expect(internalPath(demo)).toBe("/apps/player/hone");
    expect(demo.searchParams.get("section")).toBe("6");
    expect(demo.searchParams.get("detail")).toBe("2s");
    const exercise = await click(coaching.id("TrainAway"));
    expect(exercise.url("Movement demo").href).toBe(
      coaching.url("Movement demo").href,
    );
    const archive = await click((await filmList(coaching)).id("Scrimmages"));
    expect(archive.text).toContain("Video score");
    expect(archive.text).toContain("1 for · 0 against");
    expect(archive.url("Watch replay").searchParams.get("game")).toBe(latest);
    const other = coaching
      .options("Choose a focus")
      .find((o) => o.label === play.title);
    expect.assert(other);
    const previous = await click(
      coaching.id("Choose a focus"),
      userId,
      other.value,
    );
    expect(previous.text).toContain(play.cue);
    expect(
      (await click((await filmList(previous)).id("Scrimmages")))
        .url("Watch replay")
        .searchParams.get("game"),
    ).toBe(earlier);
    expect(
      (await click(previous.id("OnIce")))
        .url("Open it")
        .searchParams.get("detail"),
    ).toBe("3s");
  });

  it("skips a newer report with no usable example and preserves a private choice", async () => {
    await db((sql) => {
      report(sql, earlier, { plays: [play], highlights: [] });
      report(sql, latest, {
        plays: [{ ...play, at: 430, title: "Past the end" }],
        highlights: [],
      });
    });
    const hub = await training();
    const page = await click(hub.id("Coaching"));
    expect(page.text).toContain(play.cue);
    expect(page.text).toContain(play.rep);
    expect(page.text).not.toContain("Past the end");
    expect(page.has("Choose a focus")).toBe(false);
    expect(
      (await click((await filmList(page)).id("Scrimmages")))
        .url("Watch replay")
        .searchParams.get("game"),
    ).toBe(earlier);
    expect(
      (await click((await filmList(hub)).id("Scrimmages")))
        .url("Watch replay")
        .searchParams.get("game"),
    ).toBe(latest);
    const saved = await click(page.id("Set my focus"));
    expect(saved.has("Clear my focus")).toBe(true);
    await evictDurableObject(workshop());
    const again = await click(hub.id("Coaching"));
    expect(again.text).toContain(play.cue);
    expect(again.has("Clear my focus")).toBe(true);
    expect((await click(hub.id("Coaching"), peer)).has("Clear my focus")).toBe(
      false,
    );
  });

  it("keeps another skater's report, group actions and goalie coaching separate", async () => {
    await db((sql) => {
      report(sql, latest, { plays: [play], highlights: [] });
      sql.exec(
        "INSERT INTO hone_scrimmage_links VALUES('t',?,0,'t-c')",
        latest,
      );
    });
    const mine = await training();
    expect(mine.has("Reviews")).toBe(false);
    const lesson = await click(mine.id("Coaching"));
    expect(lesson.text).toContain(play.cue);
    expect(lesson.text).not.toMatch(
      /Player t-c|#0|shift|on ice|Official|My game/i,
    );
    expect(lesson.has("That's not me")).toBe(false);
    expect(lesson.has("Set game focus")).toBe(false);
    const net = await click((await drillsOf(mine)).id("Goalies"));
    const goalie = await click(net.id("Goalie coaching"));
    expect(goalie.text).toContain("No goalie footage reviewed");
    expect(goalie.text).not.toContain(play.cue);
    expect((await filmList(goalie, peer)).has("Scrimmages")).toBe(false);
    const linked = await training(peer);
    const personal = await click(linked.id("Coaching"), peer);
    expect(personal.text).toContain("My game");
    expect(personal.text).not.toContain(play.cue);
    const review = await click(linked.id("Reviews"), peer);
    expect(review.text).toContain("Skater #0");
    expect(review.text).not.toContain("Official");
    expect(review.has("That's not me")).toBe(true);
    const group = await click(
      (await training(captain)).id("Group ice"),
      captain,
    );
    expect(group.has("Reviews")).toBe(true);
    const staff = await click(group.id("Coaching"), captain);
    expect(staff.has("Choose a report")).toBe(true);
    expect(staff.has("Set my focus")).toBe(false);
    expect(staff.text).not.toMatch(
      /Player t-c|#0|My game|No team observations/,
    );
    const reports = await click(staff.id("Scrimmages"), captain);
    expect(reports.has("Choose a team resource")).toBe(true);
    expect((await click(group.id("Coaching"))).text).toContain(
      "Training unavailable",
    );
    const confirm = await click(review.id("That's not me"), peer);
    const removed = await click(confirm.id("Remove it"), peer);
    expect(removed.text).toContain("Removed from your reviews");
    expect(removed.has("Reviews")).toBe(false);
    const refreshed = await training(peer);
    expect(refreshed.has("Reviews")).toBe(false);
    const shared = await click(refreshed.id("Coaching"), peer);
    expect(shared.text).toContain(play.cue);
    expect(shared.text).not.toMatch(/#0|shift|My game/i);
  });

  it("keeps a reviewed team decision ahead of scrimmage examples without creating a personal review", async () => {
    await db((sql) => {
      report(sql, latest, { plays: [play], highlights: [] });
      seedGame(sql, "t", "past", 21, {});
      sql.exec(`INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
        home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
        SELECT 'j',team_id,id,id,'own',kind,'staff','complete',ends_at,ends_at,starts_at,ends_at,
        team_id,json_array('name','wolves'),'Team t','Wolves','home','{}','{}',1 FROM games WHERE id='past'`);
      sql.exec(
        `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
        VALUES('example','j','rink','rink',10,20,15,90,?)`,
        Math.floor(Date.now() / 1000) + 3600,
      );
      sql.exec(`INSERT INTO hone_reads(clip,side,metric,observed,confidence,at)
        VALUES('example','home','support',0,0.95,15)`);
    });
    const hub = await training();
    expect(hub.has("Reviews")).toBe(false);
    expect((await filmList(hub)).has("Reviewed clips")).toBe(true);
    expect((await filmList(hub)).has("Scrimmages")).toBe(true);
    const team = await click(hub.id("Coaching"));
    expect(team.text).toContain("Outlet support");
    expect(team.text).toContain("0 of 1");
    expect(team.text).not.toMatch(/My game|Look low before pickup/);
    expect(team.has("Practice a drill")).toBe(true);
  });

  it("keeps a report useful while indexing and does not invent an example without a report", async () => {
    const empty = await training();
    expect(empty.has("Reviews")).toBe(false);
    expect((await filmList(empty)).has("Scrimmages")).toBe(false);
    expect(empty.has("My focus")).toBe(false);
    const noReport = await click(empty.id("Coaching"));
    expect(noReport.text).toContain("No observations yet");
    expect(noReport.id("Back")).toContain("train-skills");
    await db((sql) => report(sql, latest));
    const home = await training();
    const pending = await click(home.id("Coaching"));
    expect(pending.text).toContain("Video score");
    expect(pending.text).not.toMatch(/No observations|Reviews|Official/);
    expect(pending.has("Choose a team resource")).toBe(false);
    expect(pending.has("Choose a jersey")).toBe(true);
    expect(pending.has("Watch replay")).toBe(true);
    expect(home.has("Reviews")).toBe(false);
    expect(home.has("My focus")).toBe(false);
  });

  it("rechecks access on every button and refuses a withdrawn example after eviction", async () => {
    await db((sql) => report(sql, latest, { plays: [play], highlights: [] }));
    const hub = await training();
    const page = await click(hub.id("Coaching"));
    const save = page.id("Set my focus");
    const date = (await filmList(hub)).id("Scrimmages");
    await db((sql) =>
      sql.exec("UPDATE team_hone SET plus_granted=0").toArray(),
    );
    await evictDurableObject(workshop());
    for (const key of [hub.id("Coaching"), hub.id("My focus"), date, save]) {
      const denied = await click(key);
      expect(denied.text).toMatch(/unavailable/);
      expect(denied.text).not.toMatch(/Look low|Video score|Scrimmage ·/);
      expect(denied.has("Watch replay")).toBe(false);
    }
    const ordinary = await training();
    expect(ordinary.has("Coaching")).toBe(false);
    expect((await filmList(ordinary)).has("Scrimmages")).toBe(false);
    expect(ordinary.has("More training")).toBe(true);
    expect(
      await db((sql) => sql.exec("SELECT * FROM hone_focus").toArray()),
    ).toEqual([]);
  });
});

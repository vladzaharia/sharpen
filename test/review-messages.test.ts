import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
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
import { emptyUsage } from "../src/team/coaching/budget-pricing";
import { saveEvidence } from "../src/team/coaching/evidence";
import { stillsPath } from "../src/team/coaching/resources";
import type { NumberLink, ReviewedClip } from "../src/team/coaching/video-api";
import { setMessages } from "../src/team/message";
import { teamModule } from "../src/team/module";
import {
  hasReviews,
  reviewNoticeReady,
  reviewWakes,
  setReviews,
  tellReviews,
} from "../src/team/review-told";
import { interaction, workshop } from "./helpers";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const guild = "300000000000000000";
/** Noon on a Tuesday in the club's zone; the game starts here. */
const now = Date.UTC(2030, 0, 15, 20) / 1000;
const morning = now + 21 * 3600;
const secondEvening = Date.UTC(2030, 0, 18, 1, 30) / 1000;
const rival = JSON.stringify(["p", "l", "s", "wolves"]);
const teamRole = "100000000000000038";
const ids = {
  "t-a": "200000000000000001",
  "t-b": "200000000000000002",
  "t-c": "200000000000000003",
  "t-d": "200000000000000004",
};
type Person = keyof typeof ids;
const run = <T>(fn: (storage: DurableObjectStorage, sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) =>
    state.storage.transactionSync(() => fn(state.storage, state.storage.sql)),
  );

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

function job(
  sql: SqlStorage,
  game: string,
  links: NumberLink[] = [
    { personId: "t-a", number: 0, goalie: false },
    { personId: "t-b", number: 8, goalie: false },
    { personId: "t-c", number: 31, goalie: true },
  ],
  id = "video",
) {
  const numbers = links.map(({ number, goalie, color }) => ({
    number,
    goalie,
    color,
  }));
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,
       starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote)
     SELECT ?4,team_id,id,id,'own',kind,'captain','running',?1,?1,
       starts_at,ends_at,team_id,?2,'Our team',opponent,'home',?5,'{}' FROM games WHERE id=?3`,
    now,
    rival,
    game,
    id,
    JSON.stringify({ assignment: { numbers } }),
  );
  for (const link of links)
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,?,?,?,?)",
      id,
      link.personId,
      link.number,
      Number(link.goalie),
      link.color ?? 0,
    );
}

function deliver(sql: SqlStorage, id = "video") {
  const clips: ReviewedClip[] = [0, 8, 8].map((number, i) => {
    const start = 10 * i;
    const read = {
      at: start + 4,
      observed: true,
      confidence: 0.99,
      sideConfidence: 0.99,
    };
    return {
      id: `clip-${i}`,
      start,
      end: start + 8,
      at: read.at,
      score: 90,
      angle: "rink",
      reads: [
        {
          ...read,
          metric: "touch",
          side: "home",
          number,
          numberConfidence: 0.99,
          ...(i === 1 && { unit: [0, 8] }),
        },
        ...(i === 2
          ? []
          : [{ ...read, metric: "scout0" as const, side: "away" as const }]),
      ],
      ...(i === 0 && {
        samples: [
          {
            start: 2,
            end: 3,
            control: "home" as const,
            number,
            visible: [number],
          },
        ],
      }),
    };
  });
  saveEvidence(
    sql,
    {
      job: id,
      maxClips: 3,
      seconds: 3600,
      skatersOnly: false,
      side: "home",
    },
    {
      clips,
      reviewed: clips.length,
      usage: emptyUsage(),
      coverage: {
        complete: false,
        mode: "clips",
        seconds: 30,
        sampledFrames: 150,
        intervals: [{ start: 0, end: 30 }],
      },
    },
    now,
  );
  sql.exec("UPDATE hone_jobs SET state='complete',active=1 WHERE id=?", id);
}

function game(
  sql: SqlStorage,
  id: string,
  at: number,
  ready: number,
  film = "video",
) {
  sql.exec(
    `UPDATE games SET starts_at=?,ends_at=?,source='league',season_ref='s',
       opponent_ref='wolves',home=1 WHERE id=?`,
    at,
    at + 3600,
    id,
  );
  job(sql, id, undefined, film);
  deliver(sql, film);
  sql.exec("UPDATE hone_jobs SET updated=? WHERE game_id=?", ready, id);
}

const look = (at: number) => {
  vi.setSystemTime(new Date(at * 1000));
  return run((storage) => tellReviews({ storage } as never, at));
};
const notices = () =>
  run((_, sql) =>
    sql
      .exec<{ id: string; message: string }>(
        "SELECT id,message FROM notices ORDER BY id",
      )
      .toArray(),
  );
const noticed = async () => (await notices()).map((n) => n.id);
const sent = () => run((_, sql) => sql.exec("DELETE FROM notices"));
const readyFor = (kind: "review" | "review-again", person: Person) =>
  run((storage, sql) => {
    const id = `${kind}:old:${ids[person]}`;
    const verdict = reviewNoticeReady({ storage } as never, id);
    const row = sql
      .exec<{ message: string }>("SELECT message FROM notices WHERE id=?", id)
      .toArray()[0];
    return { verdict, message: row?.message ?? "" };
  });
const deliver_ = () =>
  runInDurableObject(workshop(), (instance) =>
    (
      instance as unknown as { deliverNotices(): Promise<void> }
    ).deliverNotices(),
  );
const press = (who: Person, action: string) => {
  outbound.mockImplementation(async () => Response.json({ roles: [] }));
  const {
    guild_id: _g,
    member: _m,
    ...dm
  } = interaction({
    id: crypto.randomUUID(),
    type: 3,
    data: { custom_id: `tm:dm:${guild}:old:${action}` },
  });
  return workshop().handleDm({
    ...dm,
    user: { id: ids[who], username: who },
  } as never);
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date((now - 3600) * 1000));
  await run((storage, sql) => {
    storage.kv.put("guild-id", guild);
    storage.kv.put("modules", { team: { on: true, at: 0, by: "test" } });
    seedTeam(sql, "t");
    seedGame(sql, "t", "old", 1, {});
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('t',?,'test',0)",
      teamRole,
    );
    for (const [person, id] of Object.entries(ids))
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,?)",
        id,
        person,
        JSON.stringify([teamRole]),
      );
  });
  // The first look, before the game.
  await look(now - 3600);
  await run((_, sql) => game(sql, "old", now, now + 7200));
});
afterEach(() => vi.useRealTimers());

const mine = [`review:old:${ids["t-a"]}`, `review:old:${ids["t-b"]}`];

describe("the morning after", () => {
  it("tells each player in a clip once, however often the review is ready", async () => {
    await look(morning);
    await look(morning);
    expect(await noticed()).toEqual(mine);
    await sent();
    await run((_, sql) =>
      sql.exec("UPDATE hone_jobs SET updated=?", morning + 60),
    );
    await look(morning + 120);
    expect(await noticed()).toEqual([]);
  });

  it("sends nothing twice after a restart between the row and the send", async () => {
    await look(morning);
    await evictDurableObject(workshop());
    await look(morning + 60);
    expect(await noticed()).toEqual(mine);
    expect((await readyFor("review", "t-a")).verdict).toBe("send");
  });

  it("draws the clip's words and the three ways", async () => {
    await run((_, sql) =>
      sql.exec(
        "UPDATE hone_clips SET stills=json_array(json_array(at,'l',0,10))",
      ),
    );
    await look(morning);
    const { message } = await readyFor("review", "t-a");
    expect(message).toContain('"face":"clip"');
    for (const label of ["Watch it", "Reviews", "Not me"])
      expect(message).toContain(label);
    // What to do, never how the clip was judged.
    expect(message).toContain(
      "Scan inside, then show your blade away from pressure.",
    );
    expect(message).not.toContain("Wolves");
  });

  it("tells a person told for the first time of the newest game only", async () => {
    await run((_, sql) => {
      seedGame(sql, "t", "newer", 1, {});
      game(sql, "newer", now + 3600, now + 7200, "second");
    });
    await look(morning);
    expect(await noticed()).toEqual([
      `review:newer:${ids["t-a"]}`,
      `review:newer:${ids["t-b"]}`,
    ]);
    await look(morning + 60);
    expect(await noticed()).toHaveLength(2);
  });

  it("tells a person on two teams of each review once, with that team's name", async () => {
    await look(morning);
    await run((_, sql) => {
      seedTeam(sql, "u");
      seedGame(sql, "u", "other", 1, {});
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('u',1,1)",
      );
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES('u','t-a','t',0)",
      );
      game(sql, "other", now + 3600, morning + 30, "second");
    });
    await look(morning + 60);
    await look(morning + 120);
    const theirs = (await noticed()).filter((id) => id.endsWith(ids["t-a"]));
    expect(theirs).toEqual([
      `review:old:${ids["t-a"]}`,
      `review:other:${ids["t-a"]}`,
    ]);
    const said = await run((storage, sql) =>
      theirs.map((id) => {
        reviewNoticeReady({ storage } as never, id);
        return sql
          .exec<{ message: string }>(
            "SELECT message FROM notices WHERE id=?",
            id,
          )
          .one().message;
      }),
    );
    expect(said[0]).toContain("Team t:");
    expect(said[1]).toContain("Team u:");
  });

  it("waits until the quiet hours end", async () => {
    await run((storage) => {
      const settings = storage.kv.get<{ team?: object }>("settings");
      storage.kv.put("settings", {
        ...settings,
        timeZone: "America/Los_Angeles",
        team: { ...settings?.team, quietStart: "00:00", quietEnd: "23:00" },
      });
    });
    await look(morning);
    await deliver_();
    const held = await run((_, sql) =>
      sql
        .exec<{ next_attempt: number }>("SELECT next_attempt FROM notices")
        .toArray(),
    );
    expect(held.map((n) => n.next_attempt)).toEqual([
      Date.UTC(2030, 0, 17, 7),
      Date.UTC(2030, 0, 17, 7),
    ]);
    expect(outbound).not.toHaveBeenCalled();
  });

  const tiny = Uint8Array.from(
    atob(
      "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
    ),
    (c) => c.charCodeAt(0),
  );

  it("sends the still as a file with the message and keeps no picture", async () => {
    const key = await run((_, sql) => {
      sql.exec(
        "UPDATE hone_clips SET stills=json_array(json_array(at,'l',0,134))",
      );
      return sql
        .exec<{ job: string; source: string }>(
          "SELECT job,source FROM hone_clips LIMIT 3",
        )
        .toArray();
    });
    for (const { job: id, source } of key)
      await env.HONE_FILM.put(stillsPath(guild, "t", id, source), tiny);
    const bodies: unknown[] = [];
    outbound.mockImplementation(async (_, init) => {
      if (init?.body) bodies.push(init.body);
      return Response.json({ id: "400000000000000000", roles: [] });
    });
    await look(morning);
    await deliver_();
    expect(bodies.some((body) => body instanceof FormData)).toBe(true);
    expect(await noticed()).toEqual([]);
    expect(
      await run((_, sql) => sql.exec("SELECT 1 FROM pictures").toArray()),
    ).toEqual([]);
  });

  it("does not try again for somebody who blocked the bot", async () => {
    outbound.mockImplementation(async () =>
      Response.json({ code: 50007, message: "blocked" }, { status: 403 }),
    );
    await look(morning);
    await deliver_();
    expect(await noticed()).toEqual([]);
    await look(morning + 600);
    expect(await noticed()).toEqual([]);
  });

  it("sends the message for the team of the game only", async () => {
    await run((_, sql) => seedTeam(sql, "u"));
    await run((_, sql) => expect(hasReviews(sql, "t-a")).toBe(true));
    await look(morning);
    expect(await noticed()).toEqual(mine);
  });

  it("drops it when Hone+ has ended by the time it leaves", async () => {
    await look(morning);
    await run((_, sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    expect((await readyFor("review", "t-a")).verdict).toBe("drop");
  });

  it("draws it again on a later try, without a clip that is gone", async () => {
    await run((_, sql) =>
      sql.exec(
        "UPDATE hone_clips SET stills=json_array(json_array(at,'l',0,10))",
      ),
    );
    await look(morning);
    const shown = async () =>
      JSON.parse((await readyFor("review", "t-b")).message).pictures[0].data
        .still.key as string;
    const first = await shown();
    const gone = await run((_, sql) =>
      sql
        .exec<{ id: string; job: string; source: string }>(
          "SELECT id,job,source FROM hone_clips",
        )
        .toArray()
        .find((c) => stillsPath(guild, "t", c.job, c.source) === first),
    );
    await run((_, sql) =>
      sql.exec("DELETE FROM hone_clips WHERE id=?", gone?.id),
    );
    expect(await shown()).not.toBe(first);
    expect((await readyFor("review", "t-b")).message).not.toContain(first);
  });

  it("drops it when the team is archived by the time it leaves", async () => {
    await look(morning);
    await run((_, sql) => sql.exec("UPDATE teams SET archived_at=1"));
    expect((await readyFor("review", "t-a")).verdict).toBe("drop");
  });

  it("gives somebody without Hone+ neither the message nor the choice", async () => {
    await run((_, sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    await look(morning);
    expect(await noticed()).toEqual([]);
    expect(await run((_, sql) => hasReviews(sql, "t-a"))).toBe(false);
  });

  it("leaves out somebody who left, turned reviews or messages off", async () => {
    await run((_, sql) => {
      sql.exec(
        "INSERT INTO members(id,name,left_at) VALUES(?,'x',1) ON CONFLICT(id) DO UPDATE SET left_at=1",
        ids["t-a"],
      );
      setReviews(sql, "t-b", false);
    });
    await look(morning);
    expect(await noticed()).toEqual([]);
  });

  it("keeps messages off meaning off", async () => {
    await run((_, sql) => setMessages(sql, "t-a", false));
    await look(morning);
    expect(await noticed()).toEqual([mine[1]]);
  });

  it("sends nothing for a review that took more than three days", async () => {
    await run((_, sql) =>
      sql.exec("UPDATE hone_jobs SET updated=?", now + 4 * 86_400),
    );
    await look(now + 4 * 86_400 + 60);
    expect(await noticed()).toEqual([]);
  });

  it("counts every game before the first look as told", async () => {
    await run((storage) => storage.kv.delete("review-look"));
    await look(morning);
    await look(morning + 60);
    expect(await noticed()).toEqual([]);
  });

  it("does not wake the server before the first look", async () => {
    await run((storage) => storage.kv.delete("review-look"));
    expect(
      await run((storage) => reviewWakes({ storage } as never, morning)),
    ).toEqual([]);
  });

  it("asks before Not me and then puts it right in place", async () => {
    await look(morning);
    expect(JSON.stringify(await press("t-a", "review-notme"))).toContain(
      "Wrong player?",
    );
    expect(JSON.stringify(await press("t-a", "review-keep"))).toContain(
      "Watch it",
    );
    expect(JSON.stringify(await press("t-a", "review-mismatch"))).toContain(
      "Mismatch reported",
    );
    expect((await readyFor("review", "t-a")).verdict).toBe("drop");
    expect((await readyFor("review", "t-b")).verdict).toBe("send");
  });
});

describe("a review is waiting", () => {
  it("reminds once on the second evening and never again", async () => {
    await look(morning);
    await sent();
    await look(secondEvening - 60);
    expect(await noticed()).toEqual([]);
    await look(secondEvening);
    await look(secondEvening + 60);
    expect(await noticed()).toEqual([
      `review-again:old:${ids["t-a"]}`,
      `review-again:old:${ids["t-b"]}`,
    ]);
    const { verdict, message } = await readyFor("review-again", "t-a");
    expect(verdict).toBe("send");
    expect(message).toContain("waiting");
    // The same order as the first message's buttons.
    expect(message.indexOf("Watch")).toBeLessThan(message.indexOf("Reviews"));
    await sent();
    await look(secondEvening + 3600);
    expect(await noticed()).toEqual([]);
  });

  it("says nothing to somebody who has since chosen what to work on", async () => {
    await look(morning);
    await sent();
    await run((_, sql) =>
      sql.exec(
        "INSERT INTO hone_focus(team_id,owner,revision,selection,at) VALUES('t',?,1,NULL,?)",
        ids["t-a"],
        morning + 60,
      ),
    );
    await look(secondEvening);
    expect((await readyFor("review-again", "t-a")).verdict).toBe("drop");
  });

  it("says nothing after Not me", async () => {
    await look(morning);
    await sent();
    await press("t-a", "review-mismatch");
    await look(secondEvening);
    expect(await noticed()).toEqual([`review-again:old:${ids["t-b"]}`]);
  });
});

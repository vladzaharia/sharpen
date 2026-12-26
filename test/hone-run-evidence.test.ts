import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import type { Env } from "../src/env";
import { drainReplayCleanup } from "../src/team/coaching/replay-cleanup";
import { archivePrefix } from "../src/team/coaching/replays";
import { saveRun } from "../src/team/coaching/run-evidence";
import { teamModule } from "../src/team/module";
import { guildId, userId, workshop } from "./helpers";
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

const film = (env as unknown as Env).HONE_FILM;
const receipt = {
  versions: null,
  settings: "",
  commit: null,
  seconds: 1,
  evidence: "stored",
  files: 1,
  bytes: 2,
  digest: "d",
} as const;
const key = (job: string, name = "evidence/reads-0.json") =>
  `${archivePrefix(guildId, "t", job, job !== "scouted")}${name}`;
const runs = () =>
  runInDurableObject(workshop(), (_, { storage }) =>
    storage.sql
      .exec(
        "SELECT job,evidence,files,digest,expires FROM hone_runs ORDER BY job",
      )
      .toArray(),
  );
const gone = {
  evidence: "none",
  files: 0,
  digest: null,
  expires: null,
};
const stay = { evidence: "stored", files: 1, digest: "d" };

beforeEach(async () => {
  await runInDurableObject(workshop(), (_, { storage }) => {
    const { sql } = storage;
    storage.kv.put("guild-id", guildId);
    seedTeam(sql, "t");
    for (const [job, person, level] of [
      ["mine", "t-a", "own"],
      ["scouted", "t-a", "medium"],
      ["theirs", "t-b", "own"],
    ] as const) {
      seedGame(sql, "t", job, 2, {});
      sql.exec(
        `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
         VALUES(?1,'t',?1,?1,?2,'game','a','complete',1,1,1,'t','x','Us','Them','home','{}','{}',1)`,
        job,
        level,
      );
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?,85,?,0)",
        job,
        person,
      );
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES(?1,?1,'c','rink',0,9,4,86,1)",
        job,
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,confidence,jersey,at,role) VALUES(?,'home','press2',1,85,4,'forward')",
        job,
      );
      saveRun(
        sql,
        { id: job, kind: "game", team_id: "t", level },
        "film",
        receipt,
        1,
      );
    }
  });
  for (const job of ["mine", "scouted", "theirs"]) {
    await film.put(key(job), "{}");
    await film.put(key(job, "index.json"), "{}");
  }
});

it("says when a scouting review's evidence ends", async () => {
  expect(await runs()).toEqual([
    { job: "mine", ...stay, expires: null },
    { job: "scouted", ...stay, expires: 1 + 30 * 86400 },
    { job: "theirs", ...stay, expires: null },
  ]);
});

it("forgets what was kept of a person's reviews, not their film or another person's", async () => {
  expect(await workshop().platformForget("t-a", userId)).toEqual({
    forgotten: true,
  });
  expect(await runs()).toEqual([
    { job: "mine", ...gone },
    { job: "scouted", ...gone },
    { job: "theirs", ...stay, expires: null },
  ]);
  await runDurableObjectAlarm(workshop());
  await vi.waitFor(async () => {
    expect(await film.head(key("mine"))).toBeNull();
    expect(await film.head(key("scouted"))).toBeNull();
  });
  expect(await film.head(key("mine", "index.json"))).not.toBeNull();
  expect(await film.head(key("theirs"))).not.toBeNull();
});

it("forgets the reviews of every record a person was merged from", async () => {
  await runInDurableObject(workshop(), (_, { storage }) =>
    storage.sql.exec("UPDATE people SET merged_into='t-a' WHERE id='t-b'"),
  );
  await workshop().platformForget("t-a", userId);
  expect(await runs()).toEqual([
    { job: "mine", ...gone },
    { job: "scouted", ...gone },
    { job: "theirs", ...gone },
  ]);
});

it("keeps nothing of a review that was running while a person was forgotten", async () => {
  await runInDurableObject(workshop(), (_, { storage }) =>
    storage.sql.exec("DELETE FROM hone_runs WHERE job='mine'"),
  );
  await workshop().platformForget("t-a", userId);
  await runInDurableObject(workshop(), (_, { storage }) =>
    saveRun(
      storage.sql,
      { id: "mine", kind: "game", team_id: "t", level: "own" },
      "film",
      receipt,
      2,
    ),
  );
  expect((await runs())[0]).toEqual({ job: "mine", ...gone });
  await runInDurableObject(workshop(), async (_, { storage }) => {
    for (let n = 0; n < 3; n++)
      await drainReplayCleanup(storage, film, guildId);
  });
  expect(await film.head(key("mine"))).toBeNull();
  expect(await film.head(key("mine", "index.json"))).not.toBeNull();
});

it("tries a refused delete again, also when the audit fails", async () => {
  const refused = vi.fn(async () => {
    throw new Error("Refused");
  });
  await runInDurableObject(workshop(), (instance) => {
    Object.assign(instance, {
      env: {
        ...env,
        HONE_FILM: { list: film.list.bind(film), delete: refused },
        WORKSHOPS: { getByName: () => ({ recordPlatformAction: refused }) },
      },
    });
    return expect(instance.platformForget("t-a", userId)).rejects.toThrow(
      "Refused",
    );
  });
  await runDurableObjectAlarm(workshop());
  await vi.waitFor(() => expect(refused).toHaveBeenCalledTimes(3));
  expect(await film.head(key("mine"))).not.toBeNull();
  await runInDurableObject(workshop(), async (_, { storage }) => {
    const { sql } = storage;
    expect(
      sql
        .exec(
          "SELECT target FROM hone_replay_cleanup WHERE target LIKE '%/evidence' ORDER BY target",
        )
        .toArray(),
    ).toEqual([{ target: "mine/evidence" }, { target: "scouted/evidence" }]);
    sql.exec("UPDATE hone_replay_cleanup SET next_attempt=0");
    // Two at a time, with the clips that go as well.
    await drainReplayCleanup(storage, film, guildId);
    await drainReplayCleanup(storage, film, guildId);
    expect(sql.exec("SELECT 1 FROM hone_replay_cleanup").toArray()).toEqual([]);
  });
  expect(await film.head(key("mine"))).toBeNull();
  expect(await film.head(key("scouted"))).toBeNull();
});

/** One more review with evidence, and who it named. */
const review = (
  id: string,
  game: string | null,
  person?: string,
  kind = "game",
) =>
  runInDurableObject(workshop(), (_, { storage: { sql } }) => {
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
       VALUES(?1,'t',?2,?1,'own',?3,'a','complete',1,1,1,'t','x','Us','Them','home','{}','{}',1)`,
      id,
      game,
      kind,
    );
    if (person)
      sql.exec(
        "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES(?,30,?,1)",
        id,
        person,
      );
    saveRun(sql, { id, kind, team_id: "t", level: "own" }, "film", receipt, 1);
  });
const evidenceOf = async (...jobs: string[]) => {
  const all = await runs();
  return jobs.map((id) => all.find(({ job }) => job === id)?.evidence);
};

it("forgets every camera's review of the game, and nothing of another game", async () => {
  await review("net", "mine", "t-b");
  await review("alone", null, "t-b");
  await film.put(key("net"), "{}");
  await workshop().platformForget("t-a", userId);
  expect(await evidenceOf("net", "alone", "theirs")).toEqual([
    "none",
    "stored",
    "stored",
  ]);
  await runInDurableObject(workshop(), async (_, { storage }) => {
    storage.sql.exec("UPDATE hone_replay_cleanup SET next_attempt=0,leased=0");
    for (let n = 0; n < 4; n++)
      await drainReplayCleanup(storage, film, guildId);
  });
  expect(await film.head(key("net"))).toBeNull();
});

it("keeps nothing of a new review of the game after a person was forgotten", async () => {
  await workshop().platformForget("t-a", userId);
  await review("again", "mine");
  await review("other", "theirs");
  await review("alone", null);
  expect(await evidenceOf("again", "other", "alone")).toEqual([
    "none",
    "stored",
    "stored",
  ]);
});

it("keeps nothing of a game while another review of it names a left-out person", async () => {
  await runInDurableObject(workshop(), (_, { storage: { sql } }) =>
    sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',1)"),
  );
  await review("net", "mine", "t-b");
  await review("other", "theirs");
  expect(await evidenceOf("net", "other")).toEqual(["none", "stored"]);
});

it("forgets the reviews of a scrimmage a person was only tied to by its date", async () => {
  const days = ["2030-01-08", "2030-01-15"] as const;
  await runInDurableObject(workshop(), (_, { storage: { sql } }) => {
    for (const day of days) {
      const report = scrimmageFixture(day);
      seedGame(sql, "t", day, 2, {});
      sql.exec(
        "UPDATE games SET kind='scrimmage',starts_at=?,ends_at=?,local_date=? WHERE id=?",
        report.startsAt,
        report.endsAt,
        day,
        day,
      );
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        day,
        JSON.stringify(report),
      );
      sql.exec(
        "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES('t',?,8,?)",
        day,
        day === days[0] ? "t-a" : "t-b",
      );
    }
  });
  await review("skate", days[0], undefined, "scrimmage");
  await review("next", days[1], undefined, "scrimmage");
  await workshop().platformForget("t-a", userId);
  await review("skate-again", days[0], undefined, "scrimmage");
  await review("next-again", days[1], undefined, "scrimmage");
  expect(
    await evidenceOf("skate", "skate-again", "next", "next-again"),
  ).toEqual(["none", "none", "stored", "stored"]);
});

it("forgets the files of a review that has no row", async () => {
  await runInDurableObject(workshop(), (_, { storage: { sql } }) =>
    sql.exec("DELETE FROM hone_runs WHERE job='mine'"),
  );
  await workshop().platformForget("t-a", userId);
  await runInDurableObject(workshop(), async (_, { storage }) => {
    storage.sql.exec("UPDATE hone_replay_cleanup SET next_attempt=0,leased=0");
    for (let n = 0; n < 3; n++)
      await drainReplayCleanup(storage, film, guildId);
  });
  expect(await film.head(key("mine"))).toBeNull();
  expect(await film.head(key("mine", "index.json"))).not.toBeNull();
  expect(await film.head(key("theirs"))).not.toBeNull();
});

it("saves a review without its evidence when it cannot tell who was left out", async () => {
  const rename = (from: string, to: string) =>
    runInDurableObject(workshop(), (_, { storage }) =>
      storage.sql.exec(`ALTER TABLE ${from} RENAME TO ${to}`),
    );
  // Only a team with a mark has anything to look up.
  await runInDurableObject(workshop(), (_, { storage }) =>
    storage.sql.exec(
      "INSERT INTO hone_forgotten(team_id,film,number,color,at) VALUES('t','game-other',1,0,1)",
    ),
  );
  await rename("hone_scrimmages", "elsewhere");
  await review("again", "theirs");
  await rename("elsewhere", "hone_scrimmages");
  expect(await evidenceOf("again")).toEqual(["none"]);
});

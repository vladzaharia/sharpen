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

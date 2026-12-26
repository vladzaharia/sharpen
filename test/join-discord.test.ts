import { env, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env";
import { workshop } from "./helpers";
import { Bench, clock } from "./scenes/bench";
import { club, game, PEOPLE, TEAM } from "./scenes/club";
import { noTeam } from "./scenes/no-team";
import { expectLogs } from "./setup";

let bench: Bench | undefined;
afterEach(() => {
  for (const undo of bench?.undo ?? []) undo();
  bench = undefined;
  vi.useRealTimers();
});

/** The club with a game ahead, and Reed on no team of it. */
async function teamless() {
  const made = new Bench();
  bench = made;
  await made.hold();
  await club("2026-12-10T09:00", game(), noTeam)(made);
  await made.alarm();
  return made;
}
type Request = { id: string; state: string };
const requests = (made: Bench) =>
  made.inServer((_, sql) =>
    sql
      .exec<Request>("SELECT id, state FROM join_requests ORDER BY rowid")
      .toArray(),
  );
const answers = (made: Bench) =>
  made.out.filter(
    (one) =>
      one.reader === "Reed" &&
      !one.private &&
      /welcome|not accepted/.test(JSON.stringify(one.message)),
  );
const last = (made: Bench) => JSON.stringify(made.out.at(-1)?.message);
const ask = (made: Bench, team = "-") =>
  made.pressDirect(`tm:join:${team}:ask`, "Reed");
async function asked() {
  const made = await teamless();
  await ask(made);
  await made.alarm();
  const [row] = await requests(made);
  if (!row) throw new Error("Nothing was asked");
  return { made, id: row.id };
}
const press = (
  made: Bench,
  id: string,
  action: string,
  who: "Hollander" | "Dolo",
) => made.pressDirect(`tm:join:${id}:${action}`, who);
const block = (made: Bench) =>
  made.inServer((_, sql) => {
    sql.exec(
      "INSERT INTO person_blocks(id,owner,target,source,blocked_at) VALUES('b',?,?,'player',0)",
      PEOPLE.Hollander.id,
      PEOPLE.Reed.id,
    );
  });

describe("asking to join from Discord", () => {
  it("stands under the empty calendar, asks once and is taken back", async () => {
    const made = await teamless();
    await made.command("calendar", [], "Reed");
    await made.press("Ask to join", "Reed");
    const said = last(made);
    expect(said).toContain("Ice Owls: Dolo and Hollander are asked");
    await made.alarm();
    const rings = made.out.length;
    await ask(made);
    expect(last(made)).toBe(said);
    await made.alarm();
    expect(await requests(made)).toHaveLength(1);
    // The second answer is the only new thing: the Captains are rung once.
    expect(made.out.length).toBe(rings + 1);
    await made.command("next", [], "Reed");
    expect(last(made)).toContain("Take it back");
    await made.press("Take it back", "Reed");
    expect(last(made)).toContain("Your request is taken back");
    expect((await requests(made)).map((row) => row.state)).toEqual([
      "taken-back",
    ]);
  });

  it("says welcome once when two Captains answer at once", async () => {
    const { made, id } = await asked();
    await Promise.all([
      press(made, id, "accept", "Hollander"),
      press(made, id, "decline", "Dolo"),
    ]);
    await made.alarm(3);
    expect((await requests(made))[0]?.state).not.toBe("asked");
    expect(answers(made)).toHaveLength(1);
    const sent = JSON.stringify(answers(made)[0]?.message);
    expect(sent).not.toMatch(/Hollander|Dolo/);
  });

  it("tells the same whether the pages or Discord accept", async () => {
    const first = await asked();
    await press(first.made, first.id, "accept", "Hollander");
    await first.made.alarm(3);
    const fromDiscord = answers(first.made)[0]?.message?.components;
    expect(JSON.stringify(fromDiscord)).toContain("Ice Owls: welcome, Reed");
    await first.made.inServer((_, sql) => {
      sql.exec("DELETE FROM team_players WHERE person_id = 'Reed'");
      sql.exec("DELETE FROM join_requests");
    });
    first.made.out.length = 0;
    await ask(first.made);
    const [row] = await requests(first.made);
    await workshop().joinAnswer(
      {
        id: PEOPLE.Hollander.id,
        name: "Hollander",
        roles: PEOPLE.Hollander.roles,
        permissions: "0",
      },
      { id: row?.id, accept: true },
    );
    await first.made.alarm(3);
    expect(answers(first.made)[0]?.message?.components).toEqual(fromDiscord);
  });

  it("reads the same when a block holds it, and shows no button in a pause", async () => {
    const made = await teamless();
    await block(made);
    await ask(made);
    const held = last(made);
    await made.inServer((_, sql) => {
      sql.exec("DELETE FROM join_requests");
      sql.exec("DELETE FROM person_blocks");
    });
    await ask(made);
    expect(last(made).replace(/tm:join:[^:]+:/, "")).toBe(
      held.replace(/tm:join:[^:]+:/, ""),
    );
    await made.inServer((_, sql) => {
      sql.exec(
        "UPDATE join_requests SET state = 'not-accepted', answered_at = ?",
        clock("2026-12-10T09:00"),
      );
    });
    await made.command("calendar", [], "Reed");
    expect(last(made)).toContain("No team here yet");
    expect(last(made)).not.toContain("tm:join:");
    await ask(made);
    expect(await requests(made)).toHaveLength(1);
  });

  it("takes back nobody else's request, and asks nothing of a paused server or a deleted team", async () => {
    const { made, id } = await asked();
    await made.pressDirect(`tm:join:${id}:takeback`, "Gaffney");
    expect((await requests(made))[0]?.state).toBe("asked");
    await made.inServer((core, sql) => {
      sql.exec("DELETE FROM join_requests");
      core.storage.kv.put("suspended", 1);
    });
    await ask(made);
    expect(await requests(made)).toHaveLength(0);
    await made.inServer((core, sql) => {
      core.storage.kv.delete("suspended");
      sql.exec("UPDATE teams SET archived_at = 1 WHERE id = ?", TEAM);
    });
    await ask(made, TEAM);
    expect(await requests(made)).toHaveLength(0);
  });

  it("drops an answer nobody may hear any more", async () => {
    const { made, id } = await asked();
    await press(made, id, "decline", "Hollander");
    await block(made);
    await made.alarm(3);
    expect(answers(made)).toHaveLength(0);
    await made.inServer((_, sql) => {
      sql.exec("DELETE FROM person_blocks");
      sql.exec("DELETE FROM join_requests");
    });
    await ask(made);
    const [row] = await requests(made);
    await press(made, row?.id ?? "", "accept", "Hollander");
    await (env as unknown as Env).ACCOUNTS.prepare(
      "INSERT INTO account_deletions (account_id, discord_id, receipt, requested_at) VALUES ('a', ?, 'r', 0)",
    )
      .bind(PEOPLE.Reed.id)
      .run();
    await made.alarm(3);
    expect(answers(made)).toHaveLength(0);
  });

  it("keeps an answer until the accounts can be read, and the team's work goes on", async () => {
    const { made, id } = await asked();
    await press(made, id, "accept", "Hollander");
    const accounts = (value: unknown) =>
      runInDurableObject(workshop(), (server) => {
        const own = server as unknown as { env: object };
        own.env = { ...own.env, ACCOUNTS: value };
      });
    const real = (env as unknown as Env).ACCOUNTS;
    await accounts({
      prepare: () => {
        throw new Error("Not to be read");
      },
    });
    expectLogs("join_answers_unread");
    await made.alarm(2);
    expect(answers(made)).toHaveLength(0);
    expect(
      await made.inServer((core) =>
        core.storage.kv.get("module-backoff:team:sweeps"),
      ),
    ).toBeUndefined();
    await accounts(real);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    await made.alarm();
    expect(answers(made)).toHaveLength(1);
  });

  it("offers it under an In that was refused", async () => {
    const made = await teamless();
    await made.pressDirect("tm:game:northshore:in", "Reed");
    expect(last(made)).toContain("You are not on the Ice Owls yet");
    await made.press("Ask to join", "Reed");
    expect(await requests(made)).toHaveLength(1);
  });
});

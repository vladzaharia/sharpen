import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pickTeam } from "../account-controls.mjs";

const teams = [
  { id: "t1", name: "Ice Owls", logo: null },
  { id: "t2", name: "Barn Owls", logo: null },
];
const multi = (h) => (server) => {
  server.viewer.personId = "p2";
  server.teams = teams;
  server.games = [
    h.lineupGame(),
    h.game("g2", { team: teams[1], teamId: "t2" }),
  ];
  server.bench = h.benchSeed();
};
const offline = async (t) => {
  await t.context.setOffline(true);
  await t.page.waitForFunction(() => !navigator.onLine);
};
const reopen = async (t, url) => {
  await t.page.goto("about:blank");
  await t.context.setOffline(false);
  await t.page.goto(url);
};

// Read only committed records. Wait for the expected state, including any replacement review.
async function stored(page, count, review = 0) {
  const handle = await page.waitForFunction(
    ({ count, review }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("sharpen-queue");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const check = () => {
            const read = db.transaction("ops").objectStore("ops").getAll();
            read.onerror = () => reject(read.error);
            read.onsuccess = () => {
              const rows = read.result;
              if (
                rows.length !== count ||
                rows.filter((row) => row.opId.startsWith("review:")).length !==
                  review
              )
                return requestAnimationFrame(check);
              db.close();
              resolve(rows);
            };
          };
          check();
        };
      }),
    { count, review },
  );
  return handle.jsonValue();
}

// Seed exactly what an earlier install left behind, including sent operations with a lost answer.
async function restore(page, rows) {
  await page.evaluate(
    (records) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("sharpen-queue");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("ops", "readwrite");
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
          for (const row of records)
            tx.objectStore("ops").add({ ...row, at: Date.now() });
        };
      }),
    rows,
  );
}

async function subs(h, size) {
  const t = await h.open(size, multi(h));
  const { page, server } = t;
  const lists = {
    t1: ["Gaffney", "Belchior", "Bergmann"],
    t2: ["Gaffney", "Hoort"],
  };
  const versions = { t1: 4, t2: 4 };
  const posts = [];
  const read = (team) => ({
    list: lists[team].map((name, i) => ({
      name,
      personId: name.toLowerCase(),
      numeral: String(i + 1),
      position: "G",
      place: i + 1,
    })),
    version: versions[team],
  });
  await page.route(`${h.origin}/api/gameday/bench/subs**`, (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      const team = new URL(request.url()).searchParams.get("team");
      return route.fulfill({
        json: {
          ...read(team),
          addable: [],
          asks: [],
          candidates: { skater: [], goalie: [] },
        },
      });
    }
    const body = request.postDataJSON();
    posts.push(body);
    const { team, personId, expectedVersion } = body;
    if (versions[team] !== expectedVersion)
      return route.fulfill({ json: { conflict: { current: read(team) } } });
    lists[team] = lists[team].filter((name) => name.toLowerCase() !== personId);
    versions[team]++;
    return route.fulfill({ json: { saved: true, current: read(team) } });
  });
  const sub = (name) =>
    page.locator("[data-sub] .list-row__name", { hasText: name });
  // Below the desktop width the list is a sheet over the header: shut it, switch, come back.
  const switchTo = async (name, player) => {
    const shut = size[1] < 1100;
    if (shut)
      await page.getByRole("button", { name: "Close", exact: true }).click();
    await pickTeam(page, name);
    if (shut) await h.toPlace(page, "Subs");
    await sub(player).waitFor();
  };
  // The row opens the person, where Remove asks once more.
  const remove = async (name) => {
    await page
      .locator("[data-sub]", {
        has: page.locator(".list-row__name", { hasText: name }),
      })
      .getByRole("button", { name, exact: true })
      .click();
    await page.getByRole("button", { name: `Remove ${name}` }).click();
    await page
      .getByRole("alertdialog")
      .or(page.getByRole("dialog", { name: `Remove ${name}?` }))
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    await sub(name).waitFor({ state: "detached" });
  };
  await page.goto(`${h.url("/team/subs")}&team=t1`);
  await sub("Belchior").waitFor();
  await switchTo("Barn Owls", "Hoort");
  await switchTo("Ice Owls", "Belchior");
  await offline(t);
  await remove("Gaffney");
  await switchTo("Barn Owls", "Hoort");
  await sub("Gaffney").waitFor();
  assert.equal(await page.getByText("Not saved").count(), 0);
  await h.shot(t, "replay-other-subs");
  await remove("Hoort");
  await switchTo("Ice Owls", "Belchior");
  await remove("Bergmann");
  const pending = await stored(page, 3);
  assert.deepEqual(posts, []);
  assert.deepEqual(
    pending.map(({ payload, sent }) => [
      payload.team,
      payload.personId,
      payload.expectedVersion,
      Boolean(sent),
    ]),
    [
      ["t1", "gaffney", 4, false],
      ["t2", "hoort", 4, false],
      ["t1", "bergmann", 5, false],
    ],
  );
  // A competing edit on Blue must only rebase Blue's next operation.
  lists.t1.shift();
  versions.t1 = 7;
  await switchTo("Barn Owls", "Gaffney");
  await t.context.setOffline(false);
  await stored(page, 0);
  assert.deepEqual(
    posts,
    pending.map(({ payload, opId }, i) => ({
      ...payload,
      requestId: opId,
      expectedVersion: [4, 4, 7][i],
    })),
  );
  assert.deepEqual(lists, { t1: ["Belchior"], t2: ["Gaffney"] });
  await sub("Gaffney").waitFor();

  // A manager with no roster person has a Discord account. Old anonymous changes
  // and another account's changes are neither sent nor projected into that list.
  server.viewer.personId = null;
  const prefix = `sharpen-queue:gameday-subs:${h.guildId}:`;
  const change = {
    action: "remove",
    personId: "belchior",
    expectedVersion: 8,
    team: "t1",
  };
  const saved = (suffix, payload) => ({
    name: prefix + suffix,
    payload,
    opId: randomUUID(),
  });
  const mine = {
    ...saved(`discord:${server.viewer.discordId}`, change),
    sent: true,
  };
  const others = ["", "p2", "discord:other"].map((suffix) =>
    saved(suffix, { ...change, personId: "gaffney", team: "t2" }),
  );
  await offline(t);
  await restore(page, [...others, mine]);
  await reopen(t, `${h.url("/team/subs")}&team=t2`);
  await page.getByText(/earlier changes/i).waitFor();
  await sub("Gaffney").waitFor();
  // Other people’s changes are never sent. A read leaves them on the device:
  // only the confirmed profile removes them, and this page confirms nobody.
  assert.deepEqual(
    (await stored(page, 3)).map((row) => row.opId).sort(),
    others.map((row) => row.opId).sort(),
  );
  assert.deepEqual(posts.slice(3), [{ ...change, requestId: mine.opId }]);
  await h.shot(t, "replay-unclaimed-subs");
  await t.context.close();
}

export async function run(h, size) {
  await subs(h, size);
  await suspensions(h, size);
}

async function suspensions(h, size) {
  const t = await h.open(size, multi(h));
  const { page, server } = t;
  const discipline = `${h.url("/team/discipline")}&team=t2`;
  await page.route(`${h.origin}/api/gameday/discipline**`, (route) =>
    route.fulfill({
      json: {
        teamId: "t2",
        open: [],
        viewer: server.viewer,
        csrf: server.csrf,
      },
    }),
  );
  const openWaitlist = async (heading = /^Skaters/) => {
    await page.goto(`${h.url("/g1")}&tab=lineup`);
    await page.getByRole("button", { name: /^Waitlist/ }).click();
    await page.getByRole("heading", { name: heading }).waitFor();
  };
  await openWaitlist();
  await offline(t);
  await page.getByRole("button", { name: "Move up: Dunlop" }).click();
  const [move] = await stored(page, 1);
  assert.equal(move.payload.team, "t1");
  assert.equal(move.payload.gameId, "g1");
  assert.equal(move.payload.expectedVersion, 1);
  assert.equal(move.payload.personId, "p3");
  const scope = `sharpen-queue:gameday:${h.guildId}:${server.viewer.discordId}`;
  assert.equal(move.name, scope);
  // Old-style marks have no team field. Their game and actor must be preserved.
  const mark = {
    opId: randomUUID(),
    name: scope,
    sent: true,
    payload: {
      action: "attendance-mark",
      personId: "p1",
      status: "here",
      gameId: "g1",
      deviceAt: Date.now(),
      expectedVersion: null,
    },
  };
  const confirm = {
    opId: randomUUID(),
    name: scope,
    payload: { ...move.payload, action: "move-in", expectedVersion: 2 },
  };
  await restore(page, [mark, confirm]);
  h.samMarkedKim(server);
  await reopen(t, discipline);
  await page.getByRole("heading", { name: "No open suspensions" }).waitFor();
  const reviews = await stored(page, 2, 2);
  assert.deepEqual(
    reviews.map((r) => r.opId),
    [`review:${mark.opId}`, `review:${confirm.opId}`],
  );
  assert.deepEqual(t.writes, [{ ...mark.payload, opId: mark.opId }]);
  assert.deepEqual(
    t.benchWrites,
    [move, confirm].map(({ payload, opId }) => ({
      ...payload,
      game: "g1",
      requestId: opId,
    })),
  );
  assert.deepEqual(server.bench.waiting, ["p3", "p2"]);
  assert.equal(await page.getByRole("dialog").count(), 0);

  // A new tab loading the stored review must block a later mark of the same row
  // before replay begins, and still send an unrelated row behind it.
  const held = {
    name: scope,
    opId: randomUUID(),
    payload: { ...mark.payload, status: "excused" },
  };
  const next = {
    name: scope,
    opId: randomUUID(),
    payload: { ...mark.payload, personId: "p4" },
  };
  await offline(t);
  await restore(page, [held, next]);
  await reopen(t, discipline);
  await stored(page, 3, 2);
  assert.deepEqual(t.writes.slice(1), [{ ...next.payload, opId: next.opId }]);
  // The kept question stands over the list.
  await openWaitlist("Move Dunlop in anyway?");
  const ask = page.getByRole("dialog");
  await ask.getByText("That makes 2 skaters for 1 place").waitFor();
  await h.shot(t, "replay-waitlist");
  await ask.getByRole("button", { name: "Cancel" }).click();
  await stored(page, 2, 1);
  // Closing a dialog is a step back, which would cancel a goto begun before it lands.
  await page.waitForFunction(() => !history.state?.layers?.ids.length);
  await page.goto(`${h.url("/g1")}&tab=roll`);
  await page.getByText(/Dolo: \S+ is late\./).waitFor();
  await page.getByRole("button", { name: "Keep late" }).waitFor();
  await h.shot(t, "replay-review");
  const replaced = await t.written(() =>
    page.getByRole("button", { name: "Use excused" }).click(),
  );
  assert.equal(replaced.status, "excused");
  assert.equal(replaced.expectedVersion, 4);
  assert.notEqual(replaced.opId, mark.opId);
  await stored(page, 0);
  assert.equal(t.writes.length, 3);
  assert.equal(t.benchWrites.length, 2);
  await t.context.close();
}

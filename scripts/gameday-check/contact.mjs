import assert from "node:assert/strict";
import { asSaid } from "../said.mjs";

/** Opens a player's page from the rail: how to reach them stands under their sweater. */
const reach = async (t, name) => {
  await t.page.getByRole("link", { name: new RegExp(name) }).click();
  return t.page.locator(".rally-roster__reach");
};

const player = (id, name, number, positions) => ({
  personId: id,
  name,
  number,
  known: { discord: name, league: null, missing: null },
  rank: "player",
  positions,
  hasContact: true,
  suspended: false,
});
const roster = [
  player("a1", "Kim", "8", ["C"]),
  player("a5", "Alex", "12", ["W"]),
  player("b2", "Ned", "", []),
];
const read = () => ({
  team: { id: "t1", name: "Blue Team", logo: null },
  teams: [],
  count: roster.length,
  groups: [
    { kind: "skater", position: "C", players: [roster[0]] },
    { kind: "skater", position: "W", players: [roster[1]] },
    { kind: null, position: null, players: [roster[2]] },
  ],
  viewer: { discordId: "200000000000000001", personId: null },
});
const NUMBER = "+12065550117";
const FULL = {
  phone: NUMBER,
  discordId: "200000000000000009",
  discordName: "alex",
};

/** Contact reads and writes of a mocked server; every request is kept for the checks. */
function serve(
  t,
  origin,
  contact,
  people = () => ({ saved: true, changed: true, current: {} }),
) {
  const seen = { phone: 0, writes: [] };
  t.page.route(`${origin}/api/gameday/players**`, (route) =>
    route.fulfill({
      json: { timeZone: "America/Los_Angeles", csrf: "csrf", ...read() },
    }),
  );
  t.page.route(`${origin}/api/gameday/bench/phone**`, (route) => {
    seen.phone += 1;
    return route.fulfill({ json: contact.current });
  });
  t.page.route(`${origin}/api/gameday/bench/people**`, (route) => {
    const body = route.request().postDataJSON();
    seen.writes.push(body);
    const answer = people(body, contact);
    return route.fulfill(
      "error" in answer ? { status: 400, json: answer } : { json: answer },
    );
  });
  return seen;
}

const box = async (locator) =>
  locator.evaluate((n) => n.getBoundingClientRect().height);

/** What the sheet's three buttons look like: labels, equal heights, which are enabled. */
async function buttons(sheet) {
  const found = {};
  for (const label of ["Call", "Text", "Discord"]) {
    const control = sheet.locator(".rally-contact__action", { hasText: label });
    assert.equal(await control.count(), 1, `${label} is one button`);
    found[label] = {
      enabled: (await control.getAttribute("href")) !== null,
      href: await control.getAttribute("href"),
      height: await box(control),
      cursor: await control.evaluate((n) => getComputedStyle(n).cursor),
      opacity: await control.evaluate((n) =>
        Number(getComputedStyle(n).opacity),
      ),
    };
  }
  const heights = Object.values(found).map((item) => item.height);
  assert.equal(new Set(heights.map(Math.round)).size, 1, "equal heights");
  return found;
}

/** Contact in the Players sheet and the in-game sheet, the number's own form, and Add player. */
export async function run(h, size) {
  const { open, shot, noOverflow, url, origin, lineupGame, layer } = h;

  // Three buttons and the dim line; the read happens only when the sheet opens.
  {
    const contact = { current: FULL };
    const t = await open(size);
    const seen = serve(t, origin, contact);
    await t.page.goto(url("/team/players"));
    await t.page.getByRole("link", { name: /Alex/ }).waitFor();
    assert.equal(seen.phone, 0, "no contact read before a sheet opens");
    const sheet = await reach(t, "Alex");
    await sheet.getByText("(206) 555-0117", { exact: true }).waitFor();
    await sheet.getByText("@alex", { exact: true }).waitFor();
    assert.equal(seen.phone, 1);
    const found = await buttons(sheet);
    assert.equal(found.Call.href, `tel:${NUMBER}`);
    assert.equal(found.Text.href, `sms:${NUMBER}`);
    assert.equal(
      found.Discord.href,
      "https://discord.com/users/200000000000000009",
    );
    for (const item of Object.values(found)) {
      assert.equal(item.cursor, "pointer");
      assert.equal(item.opacity, 1);
    }
    await noOverflow(t, "contact");
    await shot(t, "contact-sheet");
    // The number is only in the page; nothing on the device keeps it.
    const kept = await t.page.evaluate(async () => {
      const dump = [
        JSON.stringify({ ...localStorage }),
        JSON.stringify({ ...sessionStorage }),
      ];
      for (const db of (await indexedDB.databases?.()) ?? []) {
        const open = indexedDB.open(db.name);
        await new Promise((done) => {
          open.onsuccess = () => done();
          open.onerror = () => done();
        });
        const base = open.result;
        if (!base) continue;
        for (const name of base.objectStoreNames) {
          const rows = await new Promise((done) => {
            const request = base.transaction(name).objectStore(name).getAll();
            request.onsuccess = () => done(request.result);
            request.onerror = () => done([]);
          });
          dump.push(JSON.stringify(rows));
        }
        base.close();
      }
      return dump.join("\n");
    });
    assert.ok(
      !/555.?0117|alex/i.test(kept.replace(/Alex/g, "")),
      "number on the device",
    );
    await t.context.close();
  }

  // Every player's page shows that player's own number and name, and never the last one's while it loads.
  {
    const own = {
      a1: { phone: "+12065550101", discordId: null, discordName: "kimmy" },
      a5: { phone: NUMBER, discordId: null, discordName: "alex" },
      b2: { phone: null, discordId: null, discordName: null },
    };
    const t = await open(size);
    serve(t, origin, { current: FULL });
    let release;
    let gate = null;
    await t.page.route(`${origin}/api/gameday/bench/phone**`, async (route) => {
      const person = new URL(route.request().url()).searchParams.get("person");
      if (person === "a5") await gate;
      return route.fulfill({ json: own[person] });
    });
    await t.page.goto(url("/team/players"));
    let sheet = await reach(t, "Kim");
    await sheet.getByText("@kimmy", { exact: true }).waitFor();
    gate = new Promise((done) => {
      release = done;
    });
    await t.page.goBack();
    sheet = await reach(t, "Alex");
    await sheet.getByRole("button", { name: "Call" }).waitFor();
    assert.equal(await sheet.getByText("@kimmy").count(), 0);
    assert.equal((await buttons(sheet)).Call.enabled, false);
    release();
    await sheet.getByText("@alex", { exact: true }).waitFor();
    assert.equal((await buttons(sheet)).Call.href, `tel:${NUMBER}`);
    await shot(t, "contact-own");
    await t.page.goBack();
    sheet = await reach(t, "Ned");
    await sheet.getByText("No number").waitFor();
    assert.equal(await sheet.getByText(/@(kimmy|alex)/).count(), 0);
    await t.context.close();
  }

  // No number: Call and Text keep their labels and look disabled; the mention still shows.
  {
    const contact = {
      current: {
        phone: null,
        discordId: "200000000000000009",
        discordName: "alex",
      },
    };
    const t = await open(size);
    serve(t, origin, contact);
    await t.page.goto(url("/team/players"));
    const sheet = await reach(t, "Alex");
    await sheet.getByText("@alex", { exact: true }).waitFor();
    await sheet.getByText("No number").waitFor();
    const found = await buttons(sheet);
    assert.equal(found.Call.enabled, false);
    assert.equal(found.Text.enabled, false);
    assert.equal(found.Discord.enabled, true);
    assert.ok(
      found.Call.opacity < 1 && found.Text.opacity < 1,
      "looks disabled",
    );
    assert.equal(
      await sheet.getByRole("button", { name: "Call" }).isDisabled(),
      true,
    );
    await noOverflow(t, "contact no number");
    await shot(t, "contact-no-number");
    await t.context.close();
  }

  // No Discord account: the Discord button is disabled; the number still shows.
  {
    const contact = {
      current: { phone: NUMBER, discordId: null, discordName: null },
    };
    const t = await open(size);
    serve(t, origin, contact);
    await t.page.goto(url("/team/players"));
    const sheet = await reach(t, "Kim");
    await sheet.getByText("(206) 555-0117", { exact: true }).waitFor();
    const found = await buttons(sheet);
    assert.equal(found.Discord.enabled, false);
    assert.equal(found.Call.enabled, true);
    await shot(t, "contact-no-discord");
    await t.context.close();
  }

  // A Captain fills in or corrects the number.
  {
    const contact = {
      current: { phone: null, discordId: null, discordName: null },
    };
    const t = await open(size);
    const seen = serve(t, origin, contact, (body) => {
      if (!/\d{10}/.test(body.phone.replace(/\D/g, "")))
        return {
          error: "Enter a valid phone number.",
          code: "bad-input",
          field: "phone",
        };
      contact.current = {
        ...contact.current,
        phone: `+1${body.phone.replace(/\D/g, "")}`,
      };
      return {
        saved: true,
        changed: true,
        current: { personId: body.personId },
      };
    });
    await t.page.goto(url("/team/players"));
    const sheet = await reach(t, "Ned");
    await sheet.getByRole("button", { name: "Edit" }).click();
    await sheet
      .getByText(asSaid("Their Captains, Alternates and managers see it."))
      .waitFor();
    await sheet.getByLabel("Phone").fill("12345");
    await sheet.getByRole("button", { name: "Save" }).click();
    await sheet.getByText(asSaid("Enter a valid phone number.")).waitFor();
    await noOverflow(t, "contact edit");
    await shot(t, "contact-edit-error");
    await sheet.getByLabel("Phone").fill("(206) 555-0142");
    await sheet.getByRole("button", { name: "Save" }).click();
    await sheet.getByText("(206) 555-0142").waitFor();
    assert.equal(seen.writes.length, 2);
    assert.equal(seen.writes.at(-1).action, "phone-set");
    assert.equal(seen.writes.at(-1).personId, "b2");
    assert.equal(seen.writes.at(-1).team, "t1");
    assert.match(seen.writes.at(-1).requestId, /^[a-f\d-]{36}$/);
    assert.equal((await buttons(sheet)).Call.href, "tel:+12065550142");
    await sheet.getByRole("button", { name: "Edit" }).waitFor();
    await t.context.close();
  }

  // The in-game player sheet has the same block.
  {
    const contact = { current: FULL };
    const t = await open(size, (s) => {
      s.games = [lineupGame()];
    });
    serve(t, origin, contact);
    await t.page.goto(`${url("/g1")}&tab=lineup`);
    await (await h.openList(t))
      .getByRole("button", { name: /Alex Wu/ })
      .click();
    const sheet = layer(t, "Alex Wu");
    await sheet.getByText("@alex").waitFor();
    const found = await buttons(sheet);
    assert.equal(found.Discord.enabled, true);
    await noOverflow(t, "contact in game");
    await shot(t, "contact-in-game");
    await t.context.close();
  }

  // Add player: errors on the field, Add anyway, then added.
  {
    const contact = { current: FULL };
    const t = await open(size);
    let taken = true;
    const seen = serve(t, origin, contact, (body) => {
      if (!body.name.trim())
        return { error: "Enter a name.", code: "bad-input", field: "name" };
      if (body.jersey === "12")
        return {
          error: "Alex has number 12.",
          code: "bad-input",
          field: "jersey",
        };
      if (body.phone === "x")
        return {
          error: "Enter a valid phone number.",
          code: "bad-input",
          field: "phone",
        };
      if (body.name === "Kim" && taken)
        return {
          error: "Kim is already on the team.",
          code: "bad-input",
          field: "force",
        };
      return {
        saved: true,
        changed: true,
        current: { personId: "n1", name: body.name },
      };
    });
    await t.page.goto(url("/team/players"));
    await t.page.getByRole("button", { name: "Add player" }).click();
    const sheet = layer(t, "Add player");
    await sheet.waitFor();
    const form = new URL(t.page.url());
    assert.equal(form.searchParams.get("detail"), "add");
    assert.equal(form.searchParams.get("team"), "t1");
    await sheet.getByLabel("Name").fill("Unsent");
    await sheet.getByLabel("Phone").fill("(206) 555-0199");
    assert.equal(t.page.url(), form.href);
    await t.page.goBack();
    await sheet.waitFor({ state: "detached" });
    assert.equal(new URL(t.page.url()).searchParams.has("detail"), false);
    await t.page.goForward();
    await sheet.waitFor();
    assert.equal(await sheet.getByLabel("Name").inputValue(), "");
    assert.equal(await sheet.getByLabel("Phone").inputValue(), "");
    // Older direct links land on the same form, with no prior roster entry.
    await t.page.goto(`${url("/team/add-player")}&team=t1`);
    await sheet.waitFor();
    assert.equal(t.page.url(), form.href);
    assert.equal(seen.writes.length, 0);
    await sheet
      .getByText(asSaid("Their Captains, Alternates and managers see it."))
      .waitFor();
    for (const label of ["Name", "Jersey number", "Phone"])
      await sheet.getByLabel(label).waitFor();
    for (const word of ["Skater", "Goalie", "Center", "Wing", "Defense"])
      await sheet.getByRole("radio", { name: word, exact: true }).waitFor();
    // A Skater needs a position before anything is sent.
    await sheet.getByRole("button", { name: "Add player" }).click();
    await sheet.getByText("Choose a position").waitFor();
    assert.equal(seen.writes.length, 0);
    await sheet.getByRole("radio", { name: "Wing", exact: true }).check();
    await sheet.getByRole("button", { name: "Add player" }).click();
    await sheet.getByText(asSaid("Enter a name.")).waitFor();
    await noOverflow(t, "add player");
    await shot(t, "add-player-errors");
    await sheet.getByLabel("Name").fill("Cole");
    await sheet.getByLabel("Jersey number").fill("12");
    await sheet.getByRole("button", { name: "Add player" }).click();
    await sheet.getByText(asSaid("Alex has number 12.")).waitFor();
    await sheet.getByLabel("Jersey number").fill("18");
    await sheet.getByLabel("Phone").fill("x");
    await sheet.getByRole("button", { name: "Add player" }).click();
    await sheet.getByText(asSaid("Enter a valid phone number.")).waitFor();
    // Goalie: no position row.
    await sheet.getByRole("radio", { name: "Goalie", exact: true }).check();
    assert.equal(
      await sheet.getByRole("radio", { name: "Wing", exact: true }).count(),
      0,
    );
    await sheet.getByRole("radio", { name: "Skater", exact: true }).check();
    await sheet.getByLabel("Name").fill("Kim");
    await sheet.getByLabel("Phone").fill("(206) 555-0199");
    await sheet.getByRole("radio", { name: "Wing", exact: true }).check();
    await sheet.getByRole("button", { name: "Add player" }).click();
    await sheet.getByRole("button", { name: "Add anyway" }).waitFor();
    await shot(t, "add-player-anyway");
    taken = false;
    await sheet.getByRole("button", { name: "Add anyway" }).click();
    await sheet.waitFor({ state: "detached" });
    assert.equal(new URL(t.page.url()).searchParams.has("detail"), false);
    const last = seen.writes.at(-1);
    assert.deepEqual(
      [
        last.action,
        last.team,
        last.name,
        last.jersey,
        last.kind,
        last.position,
        last.confirm,
      ],
      ["player-add", "t1", "Kim", "18", "skater", "W", true],
    );
    assert.equal(last.phone, "(206) 555-0199");
    // The same request id carries a replay of the same form, a new one a corrected form.
    assert.match(last.requestId, /^[a-f\d-]{36}$/);
    await t.page.getByText("Kim added").waitFor();
    await t.context.close();
  }
}

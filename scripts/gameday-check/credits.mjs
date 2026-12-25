import assert from "node:assert/strict";
import { checkUsage } from "../credit-checks.mjs";
export async function run(h, size) {
  const t = await h.open(size);
  try {
    t.server.teams[0].hone = "plus";
    const url = `${h.url("/team/settings")}&team=t1&tab=extra-usage`;
    await t.page.goto(url);
    // The page beside the settings is titled Credits, so its band names the team.
    const named = t.server.teams[0].name;
    const path = `${h.output}/team-credits-${size[0]}`;
    await checkUsage(t.page, false, path, named);
    await h.noOverflow(t, "Team credits");
    t.server.teams[0].coaching = false;
    await t.page.reload();
    // Without the grant the address opens the list of settings, with no way into Credits.
    const rows = t.page.locator(".stride-settings");
    await rows.getByRole("link", { name: "Account", exact: true }).waitFor();
    assert.equal(await rows.getByRole("link", { name: /^Credits/ }).count(), 0);
    assert.equal(await t.page.locator(".hone-credits").count(), 0);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.context.close();
  }
}

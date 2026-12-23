import assert from "node:assert/strict";
import { checkUsage } from "../credit-checks.mjs";
export async function run(h, size) {
  const t = await h.open(size);
  try {
    t.server.teams[0].hone = "plus";
    const url = `${h.url("/team/settings")}&team=t1&tab=extra-usage`;
    await t.page.goto(url);
    await checkUsage(t.page, false, `${h.output}/team-credits-${size[0]}`);
    await h.noOverflow(t, "Team credits");
    t.server.teams[0].coaching = false;
    await t.page.reload();
    await t.page
      .getByRole("heading", { name: "Account", exact: true })
      .waitFor();
    assert.equal(await t.page.locator(".hone-credits").count(), 0);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.context.close();
  }
}

import assert from "node:assert/strict";

export async function check({ page }) {
  const post = page.getByRole("switch", { name: "Weekly post" });
  await post.press("Space");
  assert(await post.isChecked());
  const blocked = page.getByRole("switch", { name: "Blocked" });
  await blocked.press("Space");
  assert(!(await blocked.isChecked()));
  const group = page.getByRole("group", { name: "Blocked" });
  await group.getByRole("radio", { name: "Center" }).press("ArrowDown");
  assert(await group.getByRole("radio", { name: "Center" }).isChecked());
}

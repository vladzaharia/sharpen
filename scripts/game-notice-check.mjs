import assert from "node:assert/strict";
import { asSaid } from "./said.mjs";

export function gameNotice(page) {
  const region = page.getByRole("region", {
    name: "Game announcement",
    exact: true,
  });
  const dismiss = region.getByRole("button", { name: "Dismiss", exact: true });
  return {
    region,
    dismiss,
    async shows(text) {
      await region.getByText(asSaid(text, true), { exact: true }).waitFor();
      await dismiss.waitFor();
      // A closed sheet or menu goes away over the page: the line is under it.
      await page
        .locator("body:not(:has(.layer-leaving))")
        .waitFor({ state: "attached" });
      // A Playwright click would auto-scroll a misplaced action. The line and
      // Dismiss are in sight, in the page's flow and over nothing.
      const visible = await region.evaluate((card) => {
        const hit = (node, { x, y, width, height }) =>
          node.contains(
            document.elementFromPoint(x + width / 2, y + height / 2),
          );
        const button = [...card.querySelectorAll("button")].find(
          (node) => node.textContent.trim() === "Dismiss",
        );
        const box = button.getBoundingClientRect();
        return {
          message: hit(card, card.querySelector("p").getBoundingClientRect()),
          dismiss: hit(button, box) && box.left >= 0 && box.right <= innerWidth,
          flow: !["fixed", "sticky", "absolute"].includes(
            getComputedStyle(card).position,
          ),
        };
      });
      assert.deepEqual(visible, { message: true, dismiss: true, flow: true });
    },
  };
}

export async function dismissals(page, origin, { guildId, csrf }, reply) {
  const requests = [];
  await page.route(`${origin}/api/announcements/dismiss*`, (route) => {
    const request = route.request();
    assert.equal(request.method(), "POST");
    assert.equal(new URL(request.url()).searchParams.get("guild"), guildId);
    assert.equal(request.headers()["x-sharpen-guild"], guildId);
    assert.equal(request.headers()["x-csrf-token"], csrf);
    requests.push(request.postDataJSON());
    return reply ? reply(route) : route.fulfill({ json: { dismissed: true } });
  });
  return requests;
}

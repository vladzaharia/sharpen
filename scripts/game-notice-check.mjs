import assert from "node:assert/strict";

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
      await region.getByText(text, { exact: true }).waitFor();
      await dismiss.waitFor();
      // A Playwright click would auto-scroll a misplaced action. The first
      // line and Dismiss must already be visible above navigation and toasts.
      const visible = await region.evaluate((card) => {
        const hit = (node, { x, y, width, height }) =>
          node.contains(
            document.elementFromPoint(x + width / 2, y + height / 2),
          );
        const text = card.querySelector("p");
        const range = document.createRange();
        range.selectNodeContents(text);
        const button = card.querySelector("button");
        const box = button.getBoundingClientRect();
        // The bar of a phone. Wider it is not drawn and takes no room.
        const nav = document
          .querySelector('nav[aria-label="Places"]')
          .getBoundingClientRect();
        return {
          message: hit(text, range.getClientRects()[0]),
          dismiss: hit(button, box) && box.left >= 0 && box.right <= innerWidth,
          bottom:
            box.bottom > innerHeight / 2 &&
            box.bottom <= (nav.top > innerHeight / 2 ? nav.top : innerHeight),
        };
      });
      assert.deepEqual(visible, { message: true, dismiss: true, bottom: true });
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

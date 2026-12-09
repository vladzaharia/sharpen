import { fileURLToPath } from "node:url";

export const avatarHash = "f".repeat(32);
export const serverIcon = `/guild-icons/100000000000000009/${avatarHash}.png`;
export const teamImage = fileURLToPath(
  new URL("../test/fixtures/media/team.png", import.meta.url),
);

export async function fixtureMedia(page) {
  for (const [pattern, file] of [
    ["**/avatars/**", "player.webp"],
    ["**/guild-icons/**", "server.webp"],
    ["**/team-logos/**", "team.png"],
    ["**/__test-media/camera.webp", "camera.webp"],
  ]) {
    await page.route(pattern, (route) =>
      route.fulfill({
        path: fileURLToPath(
          new URL(`../test/fixtures/media/${file}`, import.meta.url),
        ),
      }),
    );
  }
}

/** A toast must not sit on top of a control: no control's visible area lies under it. */
export async function assertToastClear(page, label) {
  // At the top, mid-page and the bottom: a fixed toast sits over different controls at each.
  for (const at of [0, 0.5, 1]) {
    await page.evaluate((fraction) => {
      const max = document.documentElement.scrollHeight - innerHeight;
      scrollTo(0, max * fraction);
    }, at);
    await assertToastClearHere(page, `${label} at ${at * 100}% scroll`);
  }
}

async function assertToastClearHere(page, label) {
  const covered = await page.evaluate(() => {
    const toast = document.querySelector(".toast");
    if (!toast) return ["no toast is showing"];
    const box = toast.getBoundingClientRect();
    const controls = document.querySelectorAll(
      "a[href], button, input, select, textarea, [role=button], [role=combobox], [role=switch], [role=checkbox]",
    );
    return [...controls].flatMap((control) => {
      if (toast.contains(control)) return [];
      const rect = control.getBoundingClientRect();
      const left = Math.max(rect.left, box.left);
      const right = Math.min(rect.right, box.right);
      const top = Math.max(rect.top, box.top);
      const bottom = Math.min(rect.bottom, box.bottom);
      if (right <= left || bottom <= top) return [];
      const hit = document.elementFromPoint(
        (left + right) / 2,
        (top + bottom) / 2,
      );
      return hit && toast.contains(hit)
        ? [
            control.textContent?.trim() ||
              control.getAttribute("name") ||
              control.tagName,
          ]
        : [];
    });
  });
  if (covered.length)
    throw new Error(`${label}: the toast covers ${covered.join(", ")}`);
}

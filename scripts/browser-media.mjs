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

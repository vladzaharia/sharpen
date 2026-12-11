import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      config: "./cloudflare.config.ts",
      miniflare: {
        serviceBindings: {
          ASSETS: () =>
            new Response("<!doctype html><title>Sharpen</title>", {
              headers: { "Content-Type": "text/html; charset=utf-8" },
            }),
        },
        bindings: {
          DISCORD_APPLICATION_ID: "100000000000000001",
          DISCORD_PUBLIC_KEY:
            "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
          DISCORD_BOT_TOKEN: "test-only",
          PLATFORM_OPERATORS: "100000000000000900",
          LEAGUE_LINK_KEY: "test-only-league-link-key-32-characters-long",
          LEAGUE_URL_SERVERS: "100000000000000001 100000000000000002",
          LEAGUE_URL_DENY: "",
          RINK_FETCH: "off",
          SESSION_SECRET: "test-session-secret-at-least-32-characters",
        },
      },
    }),
  ],
  test: {
    exclude: [...configDefaults.exclude, "**/.claude/**", "**/.delta/**"],
    reporters: ["default", "./test/message-reporter.ts"],
    setupFiles: ["./test/setup.ts"],
    deps: {
      optimizer: { ssr: { enabled: true, include: ["@discordjs/builders"] } },
    },
  },
});

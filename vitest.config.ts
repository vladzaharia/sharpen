import { readFile } from "node:fs/promises";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { configDefaults, defineConfig } from "vitest/config";
import { EvenShares } from "./scripts/ci/test-sequence.ts";

// Replay fault-sensitive flows with Teams and Stick and Puck both failing.
const brokenTests = [
  "test/{isolation,*-isolation}.test.ts",
  // These assert different outcomes when a module is broken.
  "test/{settings-read,setup-onboarding,tours}.test.ts",
  // Shared app and Discord entry points, booking and completion, and post retries.
  "test/{apps,completion,http,module-tick,operator-flows,profile-http,slots,workshop}.test.ts",
  // Each keeps its own module working while the other one fails.
  "test/{post-example,stick-puck-posts,team-module}.test.ts",
];

const accountsMigrations = await readD1Migrations("./migrations/accounts");

export default defineConfig(({ mode }) => ({
  plugins: [
    cloudflareTest({
      config: "./cloudflare.config.ts",
      // A test never reaches the account: Workers AI is faked where one needs it.
      remoteBindings: false,
      miniflare: {
        serviceBindings: {
          // The private film store is another Worker. Tests that need it bring their own.
          HONE_STORE: () => new Response(null, { status: 503 }),
          ASSETS: async (request) => {
            const path = new URL(request.url).pathname;
            // Exercise the Guide's real files without a network request.
            if (/^\/assets\/sharpen-ui-[a-f0-9]{8}\.css$/.test(path))
              return new Response(
                new Uint8Array(await readFile(`public${path}`)),
                { headers: { "Content-Type": "text/css" } },
              );
            if (
              path === "/assets/stride-tags.pdf" ||
              /^\/assets\/sharpen-ui-[a-f0-9]{8}\.(tgz|zip)$/.test(path) ||
              /^\/assets\/rule-vectors-[a-f0-9]{8}\.json$/.test(path)
            )
              return new Response(
                new Uint8Array(await readFile(`public${path}`)),
              );
            if (/^\/sw-[a-z]+\.js$/.test(path))
              return new Response("", {
                headers: { "Content-Type": "text/javascript" },
              });
            return new Response(
              '<!doctype html><html lang="en"><title>Sharpen</title>',
              {
                headers: { "Content-Type": "text/html; charset=utf-8" },
              },
            );
          },
        },
        bindings: {
          DISCORD_APPLICATION_ID: "100000000000000001",
          DISCORD_PUBLIC_KEY:
            "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
          DISCORD_BOT_TOKEN: "test-only",
          DISCORD_CLIENT_SECRET: "test-only-discord-client-secret",
          ACCOUNTS_MIGRATIONS: accountsMigrations,
          PLATFORM_OPERATORS: "100000000000000900",
          LEAGUE_LINK_KEY: "test-only-league-link-key-32-characters-long",
          APPLE_CLIENT_ID: "",
          APPLE_TEAM_ID: "",
          APPLE_KEY_ID: "",
          APPLE_PRIVATE_KEY: "",
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          STRIDE_ACTIVITY_KEY: "",
          HONE_OPENAI_API_KEY: "",
          HONE_LIVEBARN_EMAIL: "",
          HONE_LIVEBARN_PASSWORD: "",
          HONE_OWN_KEY_HASH: "",
          HONE_PACKAGE: "a".repeat(64),
          RALLY_ACTIVITY_KEY: "",
          LEAGUE_LINK_KEYS: "",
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
    include: mode === "broken" ? brokenTests : configDefaults.include,
    // setup.ts checks every message in both modes. Suite-wide message shares
    // use the complete healthy suite.
    reporters:
      mode === "broken"
        ? ["default"]
        : ["default", "./test/message-reporter.ts"],
    // The Workers pool inlines every cached module into one WebSocket message to each fresh worker, and that message passes workerd's 32 MiB limit once the accounts library is loaded.
    fsModuleCache: false,
    // `--shard` deals the files by the time they take.
    sequence: { sequencer: EvenShares },
    // Vitest empties style files unless asked, also those a test reads as text
    // and the address a page links one by.
    css: { include: [/\.css\?(raw|url)$/] },
    setupFiles: ["./test/setup.ts"],
    deps: {
      optimizer: {
        ssr: { enabled: true, include: ["@discordjs/builders", "postcss"] },
      },
    },
  },
}));

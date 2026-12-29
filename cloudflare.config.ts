import {
  bindings,
  defineConfig,
  defineContainer,
  exports,
  triggers,
} from "cf/config";

const video = defineContainer({
  name: "sharpen-hone-video",
  image: { dockerfile: "./video/Dockerfile", buildContext: "." },
  maxInstances: 2,
  instanceType: { vcpu: 8, memoryMib: 24576, diskMb: 40000 },
  // A deploy replaces running containers. Leave one alone for longer than the
  // longest job, or every merge would end the game being reviewed.
  rollout: { activeGracePeriod: 7 * 3600 },
  ssh: { enabled: false },
  // The program prints only fixed words and numbers.
  observability: { enabled: true },
});
// Tests and local previews use an isolated R2 and DO without starting a paid container.
const buildVideo = Boolean(process.env.SHARPEN_COMMIT);
export default defineConfig({
  containers: buildVideo ? [video] : [],
  worker: {
    name: "sharpen",
    domains: [
      "sharpen.here",
      "go.sharpen.here",
      "auth.sharpen.here",
      "home.sharpen.here",
      "frontoffice.sharpen.here",
      "rally.sharpen.here",
      "stride.sharpen.here",
      "grind.sharpen.here",
      "guides.sharpen.here",
      "rinks.sharpen.here",
      "admin.sharpen.here",
      "gameday.sharpen.here",
      "player.sharpen.here",
      "sharpening.sharpen.here",
      "docs.sharpen.here",
      "guide.sharpen.here",
    ],
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-07",
    // Discord and calendar DNS requests must reject redirects before sending
    // credentials or accepting a response from a different origin.
    compatibilityFlags: ["fetch_redirect_error"],
    assets: {
      htmlHandling: "none",
      runWorkerFirst: [
        "/",
        "/index.html",
        "/manifest.webmanifest",
        "/favicon.ico",
        "/apple-touch-icon.png",
        "/apple-touch-icon-precomposed.png",
        "/robots.txt",
        "/sitemap.xml",
        "/sw-*.js",
        "/hone/*.mp4",
      ],
    },
    exports: {
      HoneCoordinator: exports.durableObject({ storage: "sqlite" }),
      HoneRunner: exports.durableObject({
        storage: "sqlite",
        ...(buildVideo ? { container: video } : {}),
      }),
      HoneSaver: exports.durableObject({ storage: "sqlite" }),
      Workshop: exports.durableObject({ storage: "sqlite" }),
      ReviewWorkshop: exports.durableObject({ storage: "sqlite" }),
      EquipmentPool: exports.durableObject({ storage: "sqlite" }),
      LeagueFeed: exports.durableObject({ storage: "sqlite" }),
      RinkFeed: exports.durableObject({ storage: "sqlite" }),
      AskLedger: exports.durableObject({ storage: "sqlite" }),
    },
    // Looks for film to save. Not on the hour, when every clock rings.
    triggers: [triggers.scheduled({ schedule: "7 * * * *" })],
    env: {
      ASSETS: bindings.assets(),
      AI: bindings.ai(),
      HONE_FILM: bindings.r2({ name: "sharpen-hone-film" }),
      // Hone+'s trained models. No public address: only the runner reads them.
      HONE_WEIGHTS: bindings.r2({ name: "sharpen-hone-weights" }),
      HONE_COORDINATOR: bindings.durableObject({
        worker: "sharpen",
        exportName: "HoneCoordinator",
      }),
      HONE_RUNNERS: bindings.durableObject({
        worker: "sharpen",
        exportName: "HoneRunner",
      }),
      // The SHA-256 of the key `own` asks for work with. Empty: it gets none.
      HONE_OWN_KEY_HASH: bindings.secret(),
      // The SHA-256 of the film package of this release. Empty: `own` gets no job.
      HONE_PACKAGE: bindings.text<string>(process.env.HONE_PACKAGE || ""),
      HONE_SAVER: bindings.durableObject({
        worker: "sharpen",
        exportName: "HoneSaver",
      }),
      // The private store of the saved film. It has no public address for the app.
      HONE_STORE: bindings.worker({
        worker: "sharpen-hone-lab",
        exportName: "Saving",
      }),
      // What the learning store takes, thumbs up and down and the numbers dressed, and what it says of its nights.
      // A deploy alone has them.
      ...(buildVideo
        ? {
            HONE_RATINGS: bindings.worker({
              worker: "sharpen-hone-lab",
              exportName: "Ratings",
            }),
            HONE_SHEETS: bindings.worker({
              worker: "sharpen-hone-lab",
              exportName: "Sheets",
            }),
            HONE_LEARNING: bindings.worker({
              worker: "sharpen-hone-lab",
              exportName: "Learning",
            }),
          }
        : {}),
      HONE_PROCESSING: bindings.text<string>(buildVideo ? "on" : "off"),
      HONE_OPENAI_API_KEY: bindings.secret(),
      HONE_LIVEBARN_EMAIL: bindings.secret(),
      HONE_LIVEBARN_PASSWORD: bindings.secret(),

      WORKSHOPS: bindings.durableObject({
        worker: "sharpen",
        exportName: "Workshop",
      }),
      REVIEW_WORKSHOPS: bindings.durableObject({
        worker: "sharpen",
        exportName: "ReviewWorkshop",
      }),
      EQUIPMENT_POOLS: bindings.durableObject({
        worker: "sharpen",
        exportName: "EquipmentPool",
      }),
      LEAGUE_FEEDS: bindings.durableObject({
        worker: "sharpen",
        exportName: "LeagueFeed",
      }),
      RINK_FEEDS: bindings.durableObject({
        worker: "sharpen",
        exportName: "RinkFeed",
      }),
      ASK_LEDGERS: bindings.durableObject({
        worker: "sharpen",
        exportName: "AskLedger",
      }),
      DISCORD_APPLICATION_ID: bindings.secret(),
      DISCORD_PUBLIC_KEY: bindings.secret(),
      DISCORD_BOT_TOKEN: bindings.secret(),
      // The web sign-in callback exchanges the code with this. The Activity exchange needs no secret.
      DISCORD_CLIENT_SECRET: bindings.secret(),
      // Sign-in and verification mail, from signin@ only.
      EMAIL: bindings.sendEmail({
        allowedSenderAddresses: ["signin@sharpen.here"],
      }),
      // Accounts, sessions and sign-in rate limits.
      ACCOUNTS: bindings.d1({ name: "sharpen-accounts" }),
      SESSION_SECRET: bindings.secret(),
      // Production, topic-specific ActivityKit signing keys. Keep both out of builds.
      STRIDE_ACTIVITY_KEY: bindings.secret(),
      RALLY_ACTIVITY_KEY: bindings.secret(),
      // Discord user ids who may open /platform, comma separated. Empty or unset means nobody.
      PLATFORM_OPERATORS: bindings.secret(),
      // Sign in with Apple. All four set turns it on; any missing turns it off. The Services ID.
      APPLE_CLIENT_ID: bindings.secret(),
      // Apple Developer team ID, the issuer of Apple's client secret.
      APPLE_TEAM_ID: bindings.secret(),
      // ID of the Sign in with Apple key.
      APPLE_KEY_ID: bindings.secret(),
      // The key's whole .p8 file (PKCS#8 PEM, P-256). The client secret is signed from it at run time.
      APPLE_PRIVATE_KEY: bindings.secret(),
      // Sign in with Google. Both set turns it on; either missing turns it off. The OAuth client ID.
      GOOGLE_CLIENT_ID: bindings.secret(),
      // The OAuth client's secret.
      GOOGLE_CLIENT_SECRET: bindings.secret(),
      // Seals a team's calendar link at rest (32 or more random characters). Empty or short: no calendar link can be saved.
      LEAGUE_LINK_KEY: bindings.secret(),
      // Ordered [id, key] pairs for rotation. Old keys can read ciphertext until it is re-sealed.
      LEAGUE_LINK_KEYS: bindings.secret(),
      // Server ids a platform operator has allowed to use calendar links, comma separated. Empty or unset means none.
      LEAGUE_URL_SERVERS: bindings.secret(),
      // Hosts (and their subdomains) no calendar link may name, comma or space separated: names that lead back into the product.
      LEAGUE_URL_DENY: bindings.secret(),
      // The deployed commit, reported by /health. scripts/deploy.mjs sets SHARPEN_COMMIT; "dev" everywhere else.
      COMMIT: bindings.text<string>(process.env.SHARPEN_COMMIT || "dev"),
      LEAGUE_FETCH: bindings.text<string>("full"),
      LEAGUE_DAILY_BUDGET: bindings.text<string>("150"),
      LEAGUE_GLOBAL_BUDGET: bindings.text<string>("2000"),
      LEAGUE_SOURCES_OFF: bindings.text<string>(""),
      RINK_FETCH: bindings.text<string>("on"),
      RINK_DAILY_BUDGET: bindings.text<string>("480"),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      // Fetch spans record URL paths, which can contain Discord and private calendar credentials.
      traces: { enabled: false },
    },
  },
});

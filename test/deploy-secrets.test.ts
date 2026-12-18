import { describe, expect, it } from "vitest";
import config from "../cloudflare.config.ts";
import { deploymentSecrets } from "../scripts/deploy-secrets.ts";

const discord = {
  DISCORD_APPLICATION_ID: "12345678901234567",
  DISCORD_PUBLIC_KEY: "0".repeat(64),
  DISCORD_BOT_TOKEN: "fixture",
  DISCORD_CLIENT_SECRET: "fixture",
};
const firstInstall = { ...discord, SESSION_SECRET: "x".repeat(32) };
const declared = Object.entries(config.worker.env)
  .filter(([, binding]) => binding.type === "secret")
  .map(([name]) => ({ name }));

describe("deployment secrets", () => {
  it("supplies every declared secret on the first deployment", () => {
    const secrets = deploymentSecrets(firstInstall, []);
    expect(Object.keys(secrets).sort()).toEqual(
      declared.map(({ name }) => name).sort(),
    );
    expect(secrets).toEqual({
      ...firstInstall,
      STRIDE_ACTIVITY_KEY: "",
      HONE_VIDEO_POLICY: "",
      HONE_OPENAI_API_KEY: "",
      HONE_ANTHROPIC_API_KEY: "",
      HONE_LIVEBARN_EMAIL: "",
      HONE_LIVEBARN_PASSWORD: "",
      HONE_LIVEBARN_TOKEN: "",
      RALLY_ACTIVITY_KEY: "",
      PLATFORM_OPERATORS: "",
      LEAGUE_LINK_KEY: "",
      LEAGUE_LINK_KEYS: "",
      LEAGUE_URL_SERVERS: "",
      LEAGUE_URL_DENY: "",
      APPLE_CLIENT_ID: "",
      APPLE_TEAM_ID: "",
      APPLE_KEY_ID: "",
      APPLE_PRIVATE_KEY: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    });
  });

  it("requires the Discord client secret on every deploy", () => {
    expect(() =>
      deploymentSecrets(
        { ...firstInstall, DISCORD_CLIENT_SECRET: undefined },
        declared,
      ),
    ).toThrow();
  });

  it("requires a strong session secret only when creating its binding", () => {
    expect(() =>
      deploymentSecrets({ ...discord, SESSION_SECRET: "short" }, []),
    ).toThrow("Set SESSION_SECRET");
    expect(deploymentSecrets(discord, declared)).toEqual(discord);
    expect(deploymentSecrets(firstInstall, declared)).toEqual(discord);
  });

  it("initializes a new optional binding and preserves existing settings", () => {
    const existing = declared.filter(({ name }) => name !== "LEAGUE_URL_DENY");
    expect(deploymentSecrets(discord, existing)).toEqual({
      ...discord,
      LEAGUE_URL_DENY: "",
    });
  });

  it("forwards explicitly supplied settings, including a deliberate clear", () => {
    const updated = {
      ...discord,
      APPLE_CLIENT_ID: "here.sharpen.signin",
      GOOGLE_CLIENT_SECRET: "",
      LEAGUE_URL_SERVERS: "100000000000000001",
      LEAGUE_URL_DENY: "fixture.invalid",
      PLATFORM_OPERATORS: "",
    };
    expect(deploymentSecrets(updated, declared)).toEqual(updated);
  });
});

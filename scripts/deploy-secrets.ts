export const discordSecrets = [
  "DISCORD_APPLICATION_ID",
  "DISCORD_PUBLIC_KEY",
  "DISCORD_BOT_TOKEN",
  "DISCORD_CLIENT_SECRET",
] as const;

export function deploymentSecrets(
  env: Readonly<Record<string, string | undefined>>,
  existing: readonly { name: string }[],
) {
  const missing = discordSecrets.filter((name) => !env[name]);
  if (missing.length)
    throw new Error(`Missing deployment values: ${missing.join(", ")}.`);
  const deployed = new Set(existing.map(({ name }) => name));
  const secrets = Object.fromEntries(
    discordSecrets.map((name) => [name, env[name]]),
  );
  if (!deployed.has("SESSION_SECRET")) {
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32)
      throw new Error("Set SESSION_SECRET before the first deployment.");
    secrets.SESSION_SECRET = env.SESSION_SECRET;
  }
  // Omission preserves a remote setting. A new optional binding starts empty.
  for (const name of [
    "STRIDE_ACTIVITY_KEY",
    "HONE_VIDEO_POLICY",
    "HONE_OPENAI_API_KEY",
    "HONE_ANTHROPIC_API_KEY",
    "HONE_LIVEBARN_EMAIL",
    "HONE_LIVEBARN_PASSWORD",
    "HONE_LIVEBARN_TOKEN",
    "RALLY_ACTIVITY_KEY",
    "PLATFORM_OPERATORS",
    "LEAGUE_LINK_KEY",
    "LEAGUE_LINK_KEYS",
    "LEAGUE_URL_SERVERS",
    "LEAGUE_URL_DENY",
    "APPLE_CLIENT_ID",
    "APPLE_TEAM_ID",
    "APPLE_KEY_ID",
    "APPLE_PRIVATE_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
  ]) {
    if (env[name] !== undefined || !deployed.has(name))
      secrets[name] = env[name] ?? "";
  }
  return secrets;
}
